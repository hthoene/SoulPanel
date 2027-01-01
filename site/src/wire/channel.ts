import { type Bytes, join } from './bytes.ts';
import { type Kind, readFrame, writeFrame } from './frame.ts';
import { FRAME_HEAD, LEAST, MAX_MESSAGES, type Most, TAG, frameIn } from './limits.ts';
import { Refused } from './refused.ts';

/** A whole message from the game server: put together, opened and unpacked. */
export type Message = { readonly kind: Kind; readonly number: number; readonly body: Bytes };

/** The number of a message is its nonce and never on the way: both sides count. */
function nonce(number: number): { name: string; iv: Bytes } {
  if (number >= MAX_MESSAGES) throw new Refused('spent');
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, number);
  return { name: 'AES-GCM', iv };
}

/** Packed bytes are unpacked in pieces of this size, so that little is unpacked beyond a limit. */
const STEP = 16 * 1024;

/** Gives the bytes piece by piece, each when it is asked for. Not the stream of a `Blob`: WebKit
 * loads that like a file, and breaks it off with an error when the page is left. */
function inSteps(bytes: Bytes): ReadableStream<Bytes> {
  let from = 0;
  return new ReadableStream({
    pull(to) {
      if (from < bytes.length) to.enqueue(bytes.subarray(from, (from += STEP)));
      else to.close();
    },
  });
}

/** Unpacks raw deflate and stops as soon as it gets too large. */
async function unpack(packed: Bytes, most: number): Promise<Bytes> {
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    const reader = inSteps(packed).pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      parts.push(next.value);
      length += next.value.length;
      if (length > most) {
        void reader.cancel().catch(() => undefined);
        break;
      }
    }
  } catch {
    throw new Refused('body');
  }
  if (length > most) throw new Refused('too-large');
  return join(...parts);
}

/** The browser's end of a connection with its keys. After the first refusal it is over. */
export class Channel {
  readonly #out: CryptoKey;
  readonly #into: CryptoKey;
  #sent = 0;
  #received = 0;
  /** Results come in the order of the calls, although the browser seals side by side. */
  #sealing: Promise<unknown> = Promise.resolve();
  #opening: Promise<unknown> = Promise.resolve();
  /** The beginning of a body whose rest has not come yet. */
  #begun: { kind: Kind; number: number; packed: boolean; parts: Bytes[]; length: number } | null =
    null;
  #closed = false;
  #takes = LEAST;
  #gives = LEAST;

  private constructor(out: CryptoKey, into: CryptoKey) {
    this.#out = out;
    this.#into = into;
  }

  /** `keys`: 32 bytes the browser seals with, then 32 the game server seals with. */
  static async from(keys: Bytes): Promise<Channel> {
    const load = (from: number, use: 'encrypt' | 'decrypt') =>
      crypto.subtle.importKey('raw', keys.subarray(from, from + 32), 'AES-GCM', false, [use]);
    return new Channel(await load(0, 'encrypt'), await load(32, 'decrypt'));
  }

  /** Other sizes than the least: what we have said that we take, and what the game server and the
   * service between us have said. */
  allow(takes: Most, gives: Most): void {
    this.#takes = takes;
    this.#gives = gives;
  }

  /** Seals a message, in several pieces if it is large: to be sent in this order. */
  async seal(kind: 'question' | 'greeting', number: number, body: Bytes): Promise<Bytes[]> {
    if (this.#closed) throw new Refused('closed');
    const { message, body: most } = this.#gives;
    if (body.length > most) throw new Refused('too-large');
    const whole = frameIn(message) - FRAME_HEAD;
    const sealed: Promise<ArrayBuffer>[] = [];
    let from = 0;
    do {
      const piece = body.subarray(from, from + whole);
      from += whole;
      const more = from < body.length;
      const frame = writeFrame({ kind, number, packed: false, more, body: piece }, message);
      sealed.push(crypto.subtle.encrypt(nonce(this.#sent++), this.#out, frame));
    } while (from < body.length);
    const all = Promise.all([this.#sealing, ...sealed]);
    this.#sealing = all.catch(() => undefined);
    return (await all).slice(1).map((bytes) => new Uint8Array(bytes as ArrayBuffer));
  }

  /** Opens what the game server sent. `null`: a piece of a message whose rest is still to come, or
   * something newer that may be passed over. */
  open(sealed: Bytes): Promise<Message | null> {
    const plain = this.#decrypt(sealed);
    // Looked at in its turn; until then a failure is not unhandled.
    plain.catch(() => undefined);
    const message = this.#opening.then(async () => {
      if (this.#closed) throw new Refused('closed');
      try {
        return await this.#take(await plain);
      } catch (error) {
        this.#closed = true;
        this.#begun = null;
        throw error;
      }
    });
    this.#opening = message.catch(() => undefined);
    return message;
  }

  async #decrypt(sealed: Bytes): Promise<Bytes> {
    if (sealed.length > this.#takes.message) throw new Refused('too-large');
    if (sealed.length < TAG + FRAME_HEAD) throw new Refused('length');
    const algorithm = nonce(this.#received++);
    try {
      return new Uint8Array(await crypto.subtle.decrypt(algorithm, this.#into, sealed));
    } catch {
      throw new Refused('seal');
    }
  }

  async #take(plain: Bytes): Promise<Message | null> {
    const frame = readFrame(plain);
    if (!frame) return null;
    const { kind, number, packed, more, body } = frame;
    if (kind === 'question' || kind === 'greeting') throw new Refused('frame');
    const begun = this.#begun ?? { kind, number, packed, parts: [], length: 0 };
    if (begun.kind !== kind || begun.number !== number || begun.packed !== packed) {
      throw new Refused('frame');
    }
    begun.parts.push(body);
    begun.length += body.length;
    if (begun.length > this.#takes.body) throw new Refused('too-large');
    this.#begun = more ? begun : null;
    if (more) return null;
    const whole = join(...begun.parts);
    return { kind, number, body: packed ? await unpack(whole, this.#takes.body) : whole };
  }
}
