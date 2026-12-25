import { type Bytes, join } from './bytes.ts';
import type { Channel } from './channel.ts';
import { type Begun, begin } from './exchange.ts';
import { MAX_SEALED, VERSION } from './limits.ts';
import type { Link } from './link.ts';
import { type Details, type End, type Fields, readNews, sessionNews } from './news.ts';
import { Refused } from './refused.ts';

const JOIN = 1;
const PASS = 3;
const HERE = 4;
const AWAY = 5;

/** Why the service ends a connection. The others are tried again. */
const NO_ROOM = 4001;
const FULL = 4002;
const OVER = 4004;
const PROTOCOL = 4005;

/** The way to the service. */
export type Wire = { send(bytes: Bytes): void; close(): void };
export type Ear = { open(): void; message(bytes: Bytes): void; closed(code: number): void };

export type Heard =
  /** To be shown until the person has typed it in the game. */
  | { readonly kind: 'code'; readonly code: string }
  /** The session is open, for the first time or again. */
  | { readonly kind: 'open'; readonly plugin: string; readonly can: readonly string[] }
  /** The connection is lost; it is being tried again. Answers to open questions will not come. */
  | { readonly kind: 'lost' }
  /** `version`: site and plugin do not fit together. */
  | { readonly kind: 'end'; readonly reason: End | 'version' }
  | { readonly kind: 'answer'; readonly number: number; readonly body: Bytes }
  | { readonly kind: 'news'; readonly news: Fields & { readonly news: string } }
  /** For the browser's console: something did not fit, and the connection begins anew. */
  | { readonly kind: 'refused'; readonly error: Refused };

export type Setup = {
  readonly link: Link;
  readonly key: CryptoKeyPair;
  readonly details: Details;
  readonly connect: (ear: Ear) => Wire;
  readonly hear: (heard: Heard) => void;
  /** Calls back after some time. Given by tests, which do not wait. */
  readonly later?: (call: () => void, ms: number) => void;
};

/** A connection to the service at this address, such as `wss://panel.example.org/ws`. */
export function webSocket(address: string): (ear: Ear) => Wire {
  return (ear) => {
    const socket = new WebSocket(address);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => ear.open();
    socket.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) ear.message(new Uint8Array(data));
      else socket.close();
    };
    socket.onclose = ({ code }) => ear.closed(code);
    return socket;
  };
}

/** One connection. What belongs to an older one is recognised by it and thrown away. */
type Line = { wire: Wire; begun: Begun | null; channel: Channel | null; open: boolean };

/**
 * The browser's side of a session: joins the room, exchanges keys, and after a lost connection comes
 * back with new ones. What is asked and answered is left to whoever uses it.
 */
export class Client {
  readonly #setup: Setup;
  #line: Line | null = null;
  /** Messages are read one after the other, although the browser opens them side by side. */
  #reading: Promise<void> = Promise.resolve();
  #tries = 0;
  /** Whether this session was open once, so that a missing room may come back. */
  #wasOpen = false;
  #ended = false;

  constructor(setup: Setup) {
    this.#setup = setup;
    this.#connect();
  }

  /** Asks. Fails if the session is not open just now: nothing waits here to be sent later. */
  async ask(number: number, body: Bytes): Promise<void> {
    const line = this.#line;
    if (!line?.open || !line.channel) throw new Refused('closed');
    const sealed = await line.channel.seal('question', number, body);
    if (line !== this.#line) throw new Refused('closed');
    for (const piece of sealed) line.wire.send(join([PASS], piece));
  }

  /** Ends the connection for good. */
  close(): void {
    this.#ended = true;
    this.#drop();
  }

  #connect(): void {
    if (this.#ended) return;
    const wire = this.#setup.connect({
      open: () => wire.send(join([JOIN, VERSION], this.#setup.link.room)),
      message: (bytes) => {
        this.#reading = this.#reading
          .then(() => (line === this.#line ? this.#read(line, bytes) : undefined))
          .catch((error: unknown) => this.#fail(line, error));
      },
      // In its turn as well: the reason may stand in the message before.
      closed: (code) => {
        this.#reading = this.#reading.then(() => this.#closed(line, code));
      },
    });
    const line: Line = { wire, begun: null, channel: null, open: false };
    this.#line = line;
  }

  #drop(): void {
    const line = this.#line;
    this.#line = null;
    line?.wire.close();
  }

  #again(): void {
    this.#drop();
    if (this.#ended) return;
    this.#setup.hear({ kind: 'lost' });
    const later = this.#setup.later ?? setTimeout;
    later(() => this.#connect(), Math.min(1000 * 2 ** this.#tries++, 30_000));
  }

  #fail(line: Line, error: unknown): void {
    if (line !== this.#line) return;
    const refused = error instanceof Refused ? error : new Refused('closed');
    this.#setup.hear({ kind: 'refused', error: refused });
    this.#again();
  }

  #end(reason: End | 'version'): void {
    this.#ended = true;
    this.#drop();
    this.#setup.hear({ kind: 'end', reason });
  }

  #closed(line: Line, code: number): void {
    if (line !== this.#line) return;
    if (code === OVER) this.#end('over');
    else if (code === PROTOCOL) this.#end('version');
    else if (code === FULL && !this.#wasOpen) this.#end('full');
    else if (code === NO_ROOM && !this.#wasOpen) this.#end('expired');
    else this.#again();
  }

  async #read(line: Line, bytes: Bytes): Promise<void> {
    const [word] = bytes;
    const rest = bytes.subarray(1);
    if (word === HERE || word === AWAY) {
      if (rest.length > 0) throw new Refused('length');
      if (line.open) this.#setup.hear({ kind: 'lost' });
      line.channel = null;
      line.open = false;
      line.begun = word === HERE ? await begin(this.#setup.link) : null;
      if (line.begun && line === this.#line) line.wire.send(join([PASS], line.begun.hello));
      return;
    }
    if (word !== PASS) throw new Refused('order');
    if (rest.length > MAX_SEALED) throw new Refused('too-large');
    if (line.begun) {
      const { key, details } = this.#setup;
      const { channel, greeting } = await line.begun.greet(rest.slice(), key, details);
      line.begun = null;
      line.channel = channel;
      if (line === this.#line) line.wire.send(join([PASS], greeting));
      return;
    }
    if (!line.channel) throw new Refused('order');
    const message = await line.channel.open(rest);
    if (!message || line !== this.#line) return;
    const { kind, number, body } = message;
    if (kind === 'answer') this.#setup.hear({ kind, number, body });
    else this.#news(line, readNews(body));
  }

  #news(line: Line, fields: Fields & { readonly news: string }): void {
    const news = sessionNews(fields);
    if (!news) {
      this.#setup.hear({ kind: 'news', news: fields });
      return;
    }
    this.#tries = 0;
    if (news.news === 'end') this.#end(news.reason);
    else if (news.news === 'code') this.#setup.hear({ kind: 'code', code: news.code });
    else {
      line.open = true;
      this.#wasOpen = true;
      this.#setup.hear({ kind: 'open', plugin: news.plugin, can: news.can });
    }
  }
}
