import type { Bytes } from '../../src/wire/bytes.ts';
import { browserIsIn, browserKey, forgetBrowser } from '../../src/wire/browser-key.ts';
import { Client, type Ear, type Heard } from '../../src/wire/client.ts';
import { makeBrowserKey } from '../../src/wire/exchange.ts';
import { type Link, parseLink } from '../../src/wire/link.ts';

/** The lines of `crates/soulpanel-wire/examples/host.rs`. */
export type Lines = { send(line: string): void; hear(call: (line: string) => void): void };

const JOIN = 1;
const PASS = 3;
const HERE = 4;
const AWAY = 5;
const DISMISSED = 4008;

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const unhex = (text: string): Bytes =>
  Uint8Array.from(text.match(/../g) ?? [], (two) => parseInt(two, 16));

function check(right: boolean, what: string): asserts right {
  if (!right) throw new Error(`not as it should be: ${what}`);
}

/** Waits for things that come one by one, and says what is missing if they do not. */
class Inbox<T> {
  readonly #kept: T[] = [];
  #wake: (() => void) | undefined;

  put(item: T): void {
    this.#kept.push(item);
    this.#wake?.();
  }

  async next(what: string): Promise<T> {
    while (this.#kept.length === 0) {
      await new Promise<void>((done, failed) => {
        const late = setTimeout(() => failed(new Error(`nothing came: ${what}`)), 10_000);
        this.#wake = () => {
          clearTimeout(late);
          done();
        };
      });
    }
    return this.#kept.shift() as T;
  }
}

/** The service: gives browsers numbers and passes on, or does harm if a test asks for it. */
class Service {
  readonly said = new Inbox<string>();
  readonly #lines: Lines;
  readonly #browsers = new Map<number, Ear>();
  #next = 1;
  /** What to pass on instead of what a browser has sent. */
  harm: ((bytes: Bytes) => Bytes[]) | undefined;

  constructor(lines: Lines) {
    this.#lines = lines;
    lines.hear((line) => {
      const [word, at, bytes] = line.split(' ');
      const ear = this.#browsers.get(Number(at));
      if (word === 'to') ear?.message(unhex(`03${bytes ?? ''}`));
      else if (word === 'dismiss') {
        this.#browsers.delete(Number(at));
        ear?.closed(DISMISSED);
        if (bytes) this.said.put(line);
      } else this.said.put(line);
    });
  }

  readonly connect = (ear: Ear) => {
    const at = this.#next++;
    this.#browsers.set(at, ear);
    queueMicrotask(() => ear.open());
    return {
      send: (bytes: Bytes) => {
        if (bytes[0] === JOIN) {
          this.#lines.send(`came ${at}`);
          ear.message(new Uint8Array([HERE]));
        } else {
          check(bytes[0] === PASS, 'browsers only join and pass on');
          const all = this.harm?.(bytes.slice(1)) ?? [bytes.slice(1)];
          for (const one of all) this.#lines.send(`from ${at} ${hex(one)}`);
        }
      },
      close: () => {
        if (this.#browsers.delete(at)) this.#lines.send(`left ${at}`);
      },
    };
  };

  person(line: string): void {
    this.#lines.send(line);
  }

  /** The game server restarts, while the browsers stay. */
  restart(): void {
    for (const [, ear] of this.#browsers) ear.message(new Uint8Array([AWAY]));
    this.#lines.send('restart');
    for (const [at, ear] of this.#browsers) {
      this.#lines.send(`came ${at}`);
      ear.message(new Uint8Array([HERE]));
    }
  }
}

class Person {
  readonly heard = new Inbox<Heard>();
  readonly client: Client;

  constructor(service: Service, link: string, key: CryptoKeyPair, browser: string) {
    this.client = new Client({
      link: parseLink(link),
      key,
      details: { browser, language: 'en', site: '0.1.0', can: [] },
      connect: service.connect,
      hear: (heard) => this.heard.put(heard),
      later: (call) => setTimeout(call, 0),
    });
  }

  async next<K extends Heard['kind']>(kind: K): Promise<Heard & { kind: K }> {
    const heard = await this.heard.next(kind);
    if (heard.kind !== kind) throw new Error(`${kind} expected: ${JSON.stringify(heard)}`);
    return heard as Heard & { kind: K };
  }
}

/** How the browser keeps its keys: one for each session, and not without end. */
async function keys(one: Link, other: Link): Promise<string[]> {
  const point = async (link: Link) =>
    hex(new Uint8Array(await crypto.subtle.exportKey('raw', (await browserKey(link)).publicKey)));
  const wait = () => new Promise((done) => setTimeout(done, 2));
  // Two tabs that open the same link at the same moment.
  const [first, same] = await Promise.all([point(one), point(one)]);
  check(first === same && first === (await point(one)), 'one session has one key');
  check(first !== (await point(other)), 'another server gets another key');
  check(
    first !== (await point({ ...other, server: one.server })),
    'also with the key of the first',
  );
  check(first !== (await point({ ...one, server: other.server })), 'also in the room of the first');

  await browserIsIn(one);
  await wait();
  const many = Array.from({ length: 40 }, (_, at) => ({
    ...other,
    room: new Uint8Array(16).fill(at),
  }));
  const [oldest] = many;
  if (!oldest) throw new Error('none');
  const early = await point(oldest);
  for (const link of many) {
    await point(link);
    await wait();
  }
  check(first === (await point(one)), 'links nobody has confirmed push out no open session');
  check(early !== (await point(oldest)), 'the oldest key goes');
  const database = await new Promise<IDBDatabase>((done, failed) => {
    const request = indexedDB.open('soulpanel');
    request.onsuccess = () => done(request.result);
    request.onerror = () => failed(new Error('IndexedDB'));
  });
  const count = await new Promise<number>((done) => {
    const request = database.transaction('sessions').objectStore('sessions').count();
    request.onsuccess = () => done(request.result);
  });
  database.close();
  check(count === 32, `at most 32 keys: ${count}`);
  await forgetBrowser();
  check(first !== (await point(one)), 'all keys are forgotten');
  return ['each session has a key of its own, and the browser keeps 32 at most'];
}

/** Everything the browser's cryptography and `ring` have to agree on, with the real game server's
 * side at the other end. Fails with the first thing that is wrong; gives what was tried. */
export async function talk(lines: Lines): Promise<string[]> {
  const done: string[] = [];
  const service = new Service(lines);
  const said = async (start: string) => {
    const line = await service.said.next(start);
    check(line.startsWith(start), `"${start}" expected: ${line}`);
    return line;
  };
  const link = async () => (await said('link ')).slice('link '.length);
  const address = await link();

  const kept = 'indexedDB' in globalThis;
  const key = kept ? await browserKey(parseLink(address)) : await makeBrowserKey();
  const first = new Person(service, address, key, 'Firefox on Linux');
  const { code } = await first.next('code');
  await said('waits Firefox on Linux');
  const second = new Person(service, address, await makeBrowserKey(), 'Safari on iPhone');
  await second.next('code');
  await said('waits Safari on iPhone');
  service.person(`type ${code === '000000' ? '000001' : '000000'}`);
  // The second browser may show just that code, but then the answer names it.
  await said('typed Wrong { left: 2 }');
  service.person(`type ${code}`);
  await said('typed In');
  await said('opened Firefox on Linux');
  check((await first.next('open')).plugin === '0.1.0', 'the version of the plugin');
  check((await second.next('end')).reason === 'used', 'the other browser is sent away');
  done.push('the typed code lets in one browser and sends the other away');

  let state = 1;
  const noise = Uint8Array.from({ length: 1024 * 1024 }, () => {
    state = (state * 48271) % 2147483647;
    return state & 255;
  });
  const bodies = [new Uint8Array(1), new Uint8Array(1024 * 1024), noise, noise.slice(0, 700)];
  await Promise.all(bodies.map((body, number) => first.client.ask(number, body)));
  for (const [number, body] of bodies.entries()) {
    const answer = await first.next('answer');
    check(answer.number === number, 'answers in order');
    check(hex(answer.body) === hex(body), `body ${number}`);
  }
  done.push('small, packed and divided bodies arrive as they were');

  const harms: [string, (bytes: Bytes) => Bytes[]][] = [
    ['changed', (bytes) => [bytes.map((byte, at) => (at === 20 ? byte ^ 1 : byte))]],
    ['repeated', (bytes) => [bytes, bytes]],
    ['cut', (bytes) => [bytes.slice(0, -1)]],
  ];
  for (const [name, harm] of harms) {
    service.harm = harm;
    await first.client.ask(9, new Uint8Array(3));
    service.harm = undefined;
    if (name === 'repeated') await first.next('answer');
    check((await said('dismiss')).endsWith(' seal'), name);
    await first.next('lost');
    await first.next('open');
    await said('opened Firefox on Linux');
  }
  done.push('changed, repeated and cut messages end the connection, which begins anew');

  service.restart();
  await first.next('lost');
  await first.next('open');
  await said('opened Firefox on Linux');
  await first.client.ask(1, noise.slice(0, 50));
  check((await first.next('answer')).body.length === 50, 'an answer after the restart');
  const third = new Person(service, address, await makeBrowserKey(), 'Third');
  check((await third.next('end')).reason === 'used', 'the link is used up');
  done.push('a restart needs no new code, and the link stays used up');

  if (kept) {
    const again = new Person(
      service,
      address,
      await browserKey(parseLink(address)),
      'Chrome on Linux',
    );
    await again.next('open');
    await said('opened Chrome on Linux');
    check((await first.next('end')).reason === 'elsewhere', 'the older tab is told');
    await forgetBrowser();
    const other = new Person(service, address, await browserKey(parseLink(address)), 'Forgotten');
    check((await other.next('end')).reason === 'used', 'a forgotten browser is a stranger');
    again.client.close();
    done.push('the browser keeps its key over a reload and can forget it');
  } else {
    first.client.close();
  }

  service.person('new');
  const wrong = await link();
  // Letters 0 to 22 name the room, up to 42 the secret, the rest the server's key.
  // The room of the new session with the rest of the old link, and the other way round.
  const mixed = [
    ['key', wrong.slice(0, 43) + address.slice(43)],
    ['seal', wrong.slice(0, 23) + address.slice(23, 43) + wrong.slice(43)],
  ];
  for (const [why, text] of mixed) {
    const stranger = new Person(service, text ?? '', await makeBrowserKey(), 'Stranger');
    if (why === 'key') check((await stranger.next('refused')).error.why === 'key', 'wrong server');
    else check((await said('dismiss')).endsWith(' seal'), 'wrong secret');
    stranger.client.close();
  }
  done.push('a wrong server and a wrong secret are noticed before anything is said');
  if (kept) done.push(...(await keys(parseLink(address), parseLink(wrong))));
  return done;
}
