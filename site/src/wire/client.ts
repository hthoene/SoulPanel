import type { Bytes } from './bytes.ts';
import type { Channel } from './channel.ts';
import { joinRoom, passOn, readEnvelope } from './envelope.ts';
import { type Begun, begin } from './exchange.ts';
import { LEAST, MAX_SEALED } from './limits.ts';
import type { Link } from './link.ts';
import { type Details, type End, type Fields, readNews, sessionNews } from './news.ts';
import { Refused } from './refused.ts';

/** Why the service ends a connection. After the others the site tries again, except after those it
 * does not know from 4100 to 4199. */
const NO_ROOM = 4001;
const FULL = 4002;
const OVER = 4004;
const PROTOCOL = 4005;
const DISMISSED = 4008;
const RESTART = 4009;
const VERSION_OFF = 4010;
const isFinal = (code: number) => code >= 4100 && code < 4200;

/** How often a browser that was never in asks for a room that may be back soon. */
const TRIES = 5;
/** So long one that was in does: the game server may be starting. */
const MISSING_MS = 10 * 60_000;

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
  /** Making or finding it takes a moment, and connecting need not wait for it. */
  readonly key: CryptoKeyPair | Promise<CryptoKeyPair>;
  readonly details: Details;
  readonly connect: (ear: Ear) => Wire;
  readonly hear: (heard: Heard) => void;
  /** The session was open before the page was loaded again. If the service has restarted just now,
   * the room is there in a moment. */
  readonly wasOpen?: boolean;
  /** Calls back after some time. Given by tests, which do not wait. */
  readonly later?: (call: () => void, ms: number) => void;
  /** Between 0 and 1. Given by tests. */
  readonly random?: () => number;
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
    return {
      // While it closes, whoever asks hears so from `closed`.
      send: (bytes) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(bytes);
      },
      close: () => socket.close(),
    };
  };
}

/** One connection. What belongs to an older one is recognised by it and thrown away. */
type Line = {
  wire: Wire;
  begun: Begun | null;
  channel: Channel | null;
  open: boolean;
  /** The largest message the service passes on. */
  passes: number;
};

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
  /** How long it has waited for a room that is not there. */
  #missing = 0;
  /** After a restart of the service the game server may need longer than we do. */
  #restarted: boolean;
  #ended = false;

  constructor(setup: Setup) {
    this.#setup = setup;
    this.#restarted = setup.wasOpen ?? false;
    this.#connect();
  }

  /** Asks. Fails if the session is not open just now: nothing waits here to be sent later. */
  async ask(number: number, body: Bytes): Promise<void> {
    const line = this.#line;
    if (!line?.open || !line.channel) throw new Refused('closed');
    const sealed = await line.channel.seal('question', number, body);
    if (line !== this.#line) throw new Refused('closed');
    for (const piece of sealed) line.wire.send(passOn(piece));
  }

  /** Ends the connection for good. */
  close(): void {
    this.#ended = true;
    this.#drop();
  }

  #connect(): void {
    if (this.#ended) return;
    const wire = this.#setup.connect({
      open: () => wire.send(joinRoom(this.#setup.link.room)),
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
    const line: Line = {
      wire,
      begun: null,
      channel: null,
      open: false,
      passes: MAX_SEALED,
    };
    this.#line = line;
  }

  #drop(): void {
    const line = this.#line;
    this.#line = null;
    line?.wire.close();
  }

  /** Never at once and never all browsers at the same moment: a service that comes back would have
   * them all in its first second. */
  #again(least = 0): number {
    this.#drop();
    if (this.#ended) return 0;
    this.#setup.hear({ kind: 'lost' });
    const { later = setTimeout, random = Math.random } = this.#setup;
    const most = Math.max(least, Math.min(1000 * 2 ** this.#tries++, 30_000));
    const ms = most * (0.5 + random() / 2);
    later(() => this.#connect(), ms);
    return ms;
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
    const patient = this.#wasOpen || this.#tries < TRIES;
    if (code === OVER || isFinal(code)) this.#end('over');
    else if (code === PROTOCOL || code === VERSION_OFF) this.#end('version');
    else if (code === FULL && !this.#wasOpen) this.#end('full');
    else if (code === NO_ROOM) {
      const mayBeBack = (this.#wasOpen || this.#restarted) && this.#missing < MISSING_MS;
      if (mayBeBack) this.#missing += this.#again();
      else this.#end('expired');
    } else if (code === DISMISSED && !patient) this.#end('over');
    else if (code === RESTART) {
      this.#restarted = true;
      this.#again(10_000);
    } else this.#again();
  }

  async #read(line: Line, bytes: Bytes): Promise<void> {
    const said = readEnvelope(bytes);
    if (!said) return;
    if (said.word !== 'pass') {
      if (line.open) this.#setup.hear({ kind: 'lost' });
      line.channel = null;
      line.open = false;
      if (said.word === 'here') line.passes = said.about.message;
      line.begun = said.word === 'here' ? await begin(this.#setup.link) : null;
      if (line.begun && line === this.#line) line.wire.send(passOn(line.begun.hello));
      return;
    }
    if (line.begun) {
      const { key, details } = this.#setup;
      const { channel, greeting } = await line.begun.greet(said.bytes.slice(), await key, details);
      line.begun = null;
      line.channel = channel;
      if (line === this.#line) line.wire.send(passOn(greeting));
      return;
    }
    if (!line.channel) throw new Refused('order');
    const message = await line.channel.open(said.bytes);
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
    this.#missing = 0;
    if (news.news === 'end') this.#end(news.reason);
    else if (news.news === 'code') this.#setup.hear({ kind: 'code', code: news.code });
    else {
      line.open = true;
      const { message, body } = news.most;
      const gives = { message: Math.min(message, line.passes), body };
      line.channel?.allow(this.#setup.details.most ?? LEAST, gives);
      this.#wasOpen = true;
      this.#setup.hear({ kind: 'open', plugin: news.plugin, can: news.can });
    }
  }
}
