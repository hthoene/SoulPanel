import { type Bytes, join, same, sha256, utf8 } from '../wire/bytes.ts';
import { type Cbor, decode, encode } from '../wire/cbor.ts';
import type { Ear, Wire } from '../wire/client.ts';
import { readFrame, writeFrame } from '../wire/frame.ts';
import { FRAME_HEAD, PIECE, VERSION } from '../wire/limits.ts';
import type { Fields } from '../wire/news.ts';
import { isFields, text } from '../read/parts.ts';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const PASS = 3;
const HERE = 4;
const AWAY = 5;
const OVER = 4004;
const GONE = 1006;
/** From this size on answers are packed. */
const PACKED_FROM = 512;

const raw = async (key: CryptoKey): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.exportKey('raw', key));

const base64 = (bytes: Bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

async function pack(body: Bytes): Promise<Bytes> {
  const stream = new Blob([body]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** What a session needs to go on after a restart, as JSON. */
export type Kept = {
  readonly room: number[];
  readonly secret: number[];
  readonly keys: JsonWebKey;
  readonly inside: number[] | null;
};

type Line = {
  readonly ear: Ear;
  into?: CryptoKey;
  out?: CryptoKey;
  received: number;
  sent: number;
  transcript?: Bytes;
  browser?: Bytes;
  code?: string;
  open: boolean;
  /** Messages are read and sealed one after the other. */
  turn: Promise<unknown>;
};

export type HostSetup = {
  readonly plugin: string;
  readonly can: readonly string[];
  /** Answers a question of the browser that is in. `null`: nothing is answered. */
  readonly answer: (question: Fields) => Promise<Fields | null>;
  /** The code a browser shows, or `null` once one is in. */
  readonly onCode: (code: string | null) => void;
  /** Bytes on the way, for measurements. */
  readonly onSent?: (what: string, bytes: number) => void;
};

/**
 * Plays the game server and the service between, for trying out and for tests: the real protocol
 * with everything sealed, so that the site cannot tell the difference. It holds none of the limits
 * and defences of the real ones and must never be used in their place.
 */
export class Host {
  readonly #setup: HostSetup;
  readonly #room: Bytes;
  readonly #secret: Bytes;
  readonly #keys: CryptoKeyPair;
  readonly #jwk: JsonWebKey;
  readonly #lines = new Set<Line>();
  #inside: Bytes | null;
  /** Whether the way to the server is cut. */
  #cut = false;
  #ended = false;

  private constructor(setup: HostSetup, kept: Kept, keys: CryptoKeyPair) {
    this.#setup = setup;
    this.#room = Uint8Array.from(kept.room);
    this.#secret = Uint8Array.from(kept.secret);
    this.#inside = kept.inside && Uint8Array.from(kept.inside);
    this.#jwk = kept.keys;
    this.#keys = keys;
  }

  static async start(setup: HostSetup, kept?: Kept): Promise<Host> {
    if (kept) {
      const { d: _, ...open } = kept.keys;
      const load = (key: JsonWebKey, use: KeyUsage) =>
        crypto.subtle.importKey('jwk', { ...key, key_ops: [use] }, ECDSA, true, [use]);
      return new Host(setup, kept, {
        privateKey: await load(kept.keys, 'sign'),
        publicKey: await load(open, 'verify'),
      });
    }
    const keys = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
    const random = () => [...crypto.getRandomValues(new Uint8Array(16))];
    const jwk = await crypto.subtle.exportKey('jwk', keys.privateKey);
    return new Host(setup, { room: random(), secret: random(), keys: jwk, inside: null }, keys);
  }

  get kept(): Kept {
    return {
      room: [...this.#room],
      secret: [...this.#secret],
      keys: this.#jwk,
      inside: this.#inside && [...this.#inside],
    };
  }

  /** What stands behind the `#` of the link. */
  async link(): Promise<string> {
    const server = (await sha256(await raw(this.#keys.publicKey))).subarray(0, 16);
    return `1${base64(join(this.#room, this.#secret, server))}`;
  }

  // ---- The service

  connect = (ear: Ear): Wire => {
    const line: Line = { ear, received: 0, sent: 0, open: false, turn: Promise.resolve() };
    queueMicrotask(() => {
      if (this.#ended) ear.closed(OVER);
      else if (this.#cut) ear.closed(GONE);
      else {
        this.#lines.add(line);
        ear.open();
      }
    });
    return {
      send: (bytes) => {
        if (!this.#lines.has(line)) return;
        if (bytes[0] !== PASS) ear.message(new Uint8Array([HERE]));
        else {
          line.turn = line.turn
            .then(() => this.#read(line, bytes.slice(1)))
            .catch(() => this.#drop(line, GONE));
        }
      },
      close: () => this.#lines.delete(line),
    };
  };

  #drop(line: Line, code: number): void {
    if (this.#lines.delete(line)) line.ear.closed(code);
  }

  /** Cuts the way to the server, or joins it again. */
  cut(isCut: boolean): void {
    this.#cut = isCut;
    if (isCut) for (const line of this.#lines) this.#drop(line, GONE);
  }

  /** The game server restarts, while browsers stay at the service. */
  restart(): void {
    for (const line of this.#lines) {
      line.ear.message(new Uint8Array([AWAY]));
      line.open = false;
      delete line.out;
      delete line.browser;
      line.ear.message(new Uint8Array([HERE]));
    }
  }

  // ---- The game server

  async #read(line: Line, bytes: Bytes): Promise<void> {
    if (!line.into) {
      await this.#exchange(line, bytes);
      return;
    }
    // After a restart the browser begins anew on the same way.
    if (!line.out) {
      delete line.into;
      await this.#exchange(line, bytes);
      return;
    }
    const plain = await crypto.subtle.decrypt(nonce(line.received++), line.into, bytes);
    const frame = readFrame(new Uint8Array(plain));
    if (!frame) return;
    if (!line.browser) {
      await this.#greeted(line, frame.body);
      return;
    }
    if (!line.open || frame.kind !== 'question' || frame.more) throw new Error('out of order');
    const question = decode(frame.body);
    if (!isFields(question)) throw new Error('no question');
    // Others are answered meanwhile.
    void this.#setup.answer(question).then((answer) => {
      if (!answer) return;
      line.turn = line.turn.then(() =>
        this.#send(line, 'answer', frame.number, answer, text(question, 'ask')),
      );
    });
  }

  async #exchange(line: Line, hello: Bytes): Promise<void> {
    const pair = await crypto.subtle.generateKey(ECDH, false, ['deriveBits']);
    const [fresh, server] = [await raw(pair.publicKey), await raw(this.#keys.publicKey)];
    const transcript = await sha256(utf8('soulpanel 1 exchange'), this.#room, hello, fresh, server);
    const theirs = await crypto.subtle.importKey('raw', hello.slice(1), ECDH, false, []);
    const shared = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: theirs },
      pair.privateKey,
      256,
    );
    const keys = await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: this.#secret,
        info: join(utf8('soulpanel 1 keys'), transcript),
      },
      await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']),
      512,
    );
    const load = (from: number, use: KeyUsage) =>
      crypto.subtle.importKey('raw', keys.slice(from, from + 32), 'AES-GCM', false, [use]);
    line.into = await load(0, 'decrypt');
    line.out = await load(32, 'encrypt');
    line.received = 0;
    line.sent = 0;
    line.transcript = transcript;
    const signature = await crypto.subtle.sign(
      SIGN,
      this.#keys.privateKey,
      join(utf8('soulpanel 1 server'), transcript),
    );
    const answer = join([VERSION], fresh, server, new Uint8Array(signature));
    line.ear.message(join([PASS], answer));
  }

  async #greeted(line: Line, body: Bytes): Promise<void> {
    const browser = body.slice(0, 65);
    const key = await crypto.subtle.importKey('raw', browser, ECDSA, false, ['verify']);
    const signed = join(utf8('soulpanel 1 browser'), line.transcript ?? []);
    if (!(await crypto.subtle.verify(SIGN, key, body.slice(65, 129), signed))) {
      throw new Error('proof');
    }
    line.browser = browser;
    if (this.#inside) {
      if (same(this.#inside, browser)) await this.#open(line);
      else await this.#end(line, 'used');
      return;
    }
    const number = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
    line.code = String(number % 1_000_000).padStart(6, '0');
    await this.#send(line, 'news', 0, { news: 'code', code: line.code });
    this.#setup.onCode(line.code);
  }

  async #open(line: Line): Promise<void> {
    for (const other of this.#lines) {
      if (other !== line && other.open) await this.#end(other, 'elsewhere');
    }
    line.open = true;
    const { plugin, can } = this.#setup;
    await this.#send(line, 'news', 0, { news: 'open', plugin, can });
  }

  async #end(line: Line, reason: string): Promise<void> {
    await this.#send(line, 'news', 0, { news: 'end', reason });
    this.#drop(line, OVER);
  }

  /** The person types a code in the game. */
  async type(code: string): Promise<void> {
    const line = [...this.#lines].find((one) => one.code === code);
    if (!line?.browser) return;
    this.#inside = line.browser;
    this.#setup.onCode(null);
    await this.#open(line);
  }

  /** The session is over for everybody. */
  async end(reason: string): Promise<void> {
    this.#ended = true;
    this.#setup.onCode(null);
    for (const line of this.#lines) if (line.browser) await this.#end(line, reason);
  }

  /** Tells the browser that is in something it has not asked for. */
  tell(news: Fields): void {
    for (const line of this.#lines) {
      if (!line.open) continue;
      line.turn = line.turn.then(() =>
        this.#send(line, 'news', 0, news, `news ${text(news, 'news') ?? ''}`),
      );
    }
  }

  async #send(
    line: Line,
    kind: 'answer' | 'news',
    number: number,
    content: Cbor,
    what?: string,
  ): Promise<void> {
    if (!line.out) return;
    const plain = encode(content);
    const packed = plain.length >= PACKED_FROM;
    const body = packed ? await pack(plain) : plain;
    let from = 0;
    let bytes = 0;
    do {
      const piece = body.subarray(from, from + PIECE);
      from += PIECE;
      const more = from < body.length;
      const frame = writeFrame({ kind, number, packed, more, body: piece });
      // Only what the browser sends is filled up.
      const bare = frame.slice(0, FRAME_HEAD + piece.length);
      const sealed = await crypto.subtle.encrypt(nonce(line.sent++), line.out, bare);
      bytes += sealed.byteLength;
      if (this.#lines.has(line)) line.ear.message(join([PASS], new Uint8Array(sealed)));
    } while (from < body.length);
    if (what) this.#setup.onSent?.(what, bytes);
  }
}

function nonce(number: number): { name: string; iv: Bytes } {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, number);
  return { name: 'AES-GCM', iv };
}
