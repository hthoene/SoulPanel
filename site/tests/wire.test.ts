// Holds the site's side of the protocol to vectors.json, as the Rust side is held to it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Bytes, sha256, utf8 } from '../src/wire/bytes.ts';
import { type Cbor, decode, encode } from '../src/wire/cbor.ts';
import { Channel } from '../src/wire/channel.ts';
import { Client, type Ear, type Heard } from '../src/wire/client.ts';
import { readEnvelope } from '../src/wire/envelope.ts';
import { begin, makeBrowserKey } from '../src/wire/exchange.ts';
import { LEAST, MAX_BODY, MAX_SEALED } from '../src/wire/limits.ts';
import { parseLink } from '../src/wire/link.ts';
import { readNews, sessionNews } from '../src/wire/news.ts';
import { Refused } from '../src/wire/refused.ts';

type Case = { name: string; bytes: string; why: string };
type Opened = { kind: string; number: number; body: string };
type Vectors = {
  link: {
    room: string;
    secret: string;
    server: string;
    text: string;
    refused: { text: string; why: string }[];
  };
  exchange: {
    ownBrowserKey: string;
    ownBrowserPoint: string;
    hello: string;
    answer: string;
    keys: string;
    answers: Case[];
  };
  greeting: { details: string };
  streams: { name: string; to: string; sealed: string[]; results: (string | Opened | null)[] }[];
  relay: Record<'messages' | 'later' | 'refused', { to: string; says: string; bytes: string }[]>;
};
const vectors = JSON.parse(
  readFileSync(new URL('../../crates/soulpanel-wire/vectors.json', import.meta.url), 'utf8'),
) as Vectors;

const unhex = (text: string): Bytes => new Uint8Array(Buffer.from(text, 'hex'));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const refused = (why: string) => (error: unknown) => error instanceof Refused && error.why === why;
const details = { browser: 'Firefox on Linux', language: 'en', site: '0.1.0', can: ['file-1'] };

/** The exchange of the vectors, with the key the browser had made for it. */
async function exchange() {
  const { ownBrowserKey, ownBrowserPoint } = vectors.exchange;
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
  const { subtle } = crypto;
  return begin(parseLink(vectors.link.text), {
    privateKey: await subtle.importKey('pkcs8', unhex(ownBrowserKey), algorithm, false, [
      'deriveBits',
    ]),
    publicKey: await subtle.importKey('raw', unhex(ownBrowserPoint), algorithm, true, []),
  });
}

test('links_are_read_alike', () => {
  const { room, secret, server, text, refused: bad } = vectors.link;
  const link = parseLink(text);
  assert.deepEqual([link.room, link.secret, link.server].map(hex), [room, secret, server]);
  for (const { text, why } of bad) assert.throws(() => parseLink(text), refused(why), text);
});

test('the_exchange_gives_the_same_keys', async () => {
  const begun = await exchange();
  assert.equal(hex(begun.hello), vectors.exchange.hello);
  const browser = await makeBrowserKey();
  const { channel } = await begun.greet(unhex(vectors.exchange.answer), browser, details);
  const [stream] = vectors.streams;
  assert.ok(stream);
  // Opens only with the same key; the greeting before was sealed with the other one.
  const message = await channel.open(unhex(stream.sealed[0] ?? ''));
  assert.equal(message?.kind, 'news');
  for (const { name, bytes, why } of vectors.exchange.answers) {
    await assert.rejects(begun.greet(unhex(bytes), browser, details), refused(why), name);
  }
});

test('sealed_messages_open_or_are_refused_alike', async () => {
  const keys = unhex(vectors.exchange.keys);
  for (const { name, to, sealed, results } of vectors.streams) {
    if (to !== 'browser') continue;
    const channel = await Channel.from(keys);
    // All at once, as they may come from the network.
    const opened = await Promise.allSettled(sealed.map((bytes) => channel.open(unhex(bytes))));
    const seen = opened.map((result): unknown => {
      if (result.status === 'rejected') return (result.reason as Refused).why;
      const { value } = result;
      return value && { ...value, body: hex(value.body) };
    });
    assert.deepEqual(seen, results, name);
  }
});

test('what_we_seal_is_what_the_vectors_have', async () => {
  const stream = vectors.streams.find(({ name, to }) => name === 'in order' && to === 'server');
  assert.ok(stream);
  const channel = await Channel.from(unhex(vectors.exchange.keys));
  const all = await Promise.all(
    stream.results.map((result) => {
      assert.ok(typeof result === 'object' && result);
      return channel.seal('question', result.number, unhex(result.body));
    }),
  );
  assert.deepEqual(
    all.map((pieces) => pieces.map(hex).join()),
    stream.sealed,
  );
  assert.equal(hex(encode(details)), vectors.greeting.details);
});

test('lengths_are_bounded_before_anything_is_opened', async () => {
  const channel = await Channel.from(new Uint8Array(64));
  await assert.rejects(
    channel.seal('question', 1, new Uint8Array(MAX_BODY + 1)),
    refused('too-large'),
  );
  const pieces = await channel.seal('question', 1, new Uint8Array(MAX_BODY));
  assert.equal(pieces.length, 5);
  assert.ok(pieces.every(({ length }) => length <= MAX_SEALED));
  await assert.rejects(channel.open(new Uint8Array(MAX_SEALED + 1)), refused('too-large'));
  await assert.rejects(channel.open(new Uint8Array(100)), refused('closed'));
  await assert.rejects(channel.seal('question', 1, new Uint8Array(1)), refused('closed'));
});

test('bodies_are_read_as_the_standard_has_them', () => {
  const read: [string, Cbor][] = [
    ['00', 0],
    ['1818', 24],
    ['1a000f4240', 1000000],
    ['1b001fffffffffffff', Number.MAX_SAFE_INTEGER],
    ['1b0020000000000000', 2n ** 53n],
    ['1bffffffffffffffff', 2n ** 64n - 1n],
    ['3bffffffffffffffff', -(2n ** 64n)],
    ['3903e7', -1000],
    ['f97bff', 65504],
    ['f90001', 2 ** -24],
    ['f9fc00', -Infinity],
    ['f97e00', NaN],
    ['fa47c35000', 100000],
    ['fb3ff199999999999a', 1.1],
    ['f98000', -0],
    ['4401020304', new Uint8Array([1, 2, 3, 4])],
    ['62c3bc', 'ü'],
    ['7f657374726561646d696e67ff', 'streaming'],
    ['9f018202039f0405ffff', [1, [2, 3], [4, 5]]],
    ['bf61610161629f0203ffff', { a: 1, b: [2, 3] }],
    ['a26161f56162f6', { a: true, b: null }],
  ];
  for (const [bytes, value] of read) {
    assert.deepEqual(decode(unhex(bytes)), value, bytes);
    assert.deepEqual(decode(encode(value)), value, bytes);
  }
  const own = decode(unhex('a1695f5f70726f746f5f5f01'));
  assert.deepEqual(Object.keys(own as object), ['__proto__']);
});

test('bodies_that_are_none_are_refused', () => {
  const bad = [
    ['nothing', ''],
    ['two values', '0000'],
    ['cut', '1a000f'],
    ['a text longer than the rest', '7bffffffffffffffff61'],
    ['a list longer than the rest', '9affffffff01'],
    ['undefined', 'f7'],
    ['a tag', 'c100'],
    ['reserved', '1c'],
    ['an end without a beginning', 'ff'],
    ['a list without an end', '9f01'],
    ['a number as a name', 'a10102'],
    ['the same name twice', 'a2616101616102'],
    ['letters that are none', '61ff'],
    ['the same in pieces', '7f61ffff'],
    ['pieces in pieces', '7f7f6161ffff'],
    ['too deep', `${'81'.repeat(40)}00`],
    ['endlessly deep', '9f'.repeat(100_000)],
  ];
  for (const [name, bytes] of bad) {
    assert.throws(() => decode(unhex(bytes ?? '')), refused('body'), name);
  }
});

test('random_bodies_never_do_more_than_be_refused', async () => {
  let bytes = utf8('seed');
  for (let round = 0; round < 3000; round++) {
    bytes = await sha256(bytes);
    try {
      decode(bytes.subarray(0, round % 32));
    } catch (error) {
      assert.ok(error instanceof Refused, `round ${round}`);
    }
  }
});

test('unknown_news_and_reasons_are_no_mistake', () => {
  const news = (value: Cbor) => sessionNews(readNews(encode(value)));
  assert.equal(news({ news: 'weather', sun: true }), null);
  assert.deepEqual(news({ news: 'end', reason: 'moon' }), { news: 'end', reason: 'over' });
  assert.deepEqual(news({ news: 'open', plugin: '1.0.0', can: ['a', 1], more: {} }), {
    news: 'open',
    plugin: '1.0.0',
    can: ['a'],
    most: LEAST,
  });
  const none: Cbor[] = [[], 'code', { other: 1 }, { news: 1 }, { news: 'code', code: '12' }];
  for (const bad of none) {
    assert.throws(() => news(bad), refused('body'));
  }
});

test('the_envelope_is_read_alike', () => {
  const says = (bytes: string) => {
    const said = readEnvelope(unhex(bytes));
    if (!said) return 'nothing';
    if (said.word !== 'here') return said.word;
    const { can, message, browsers } = said.about;
    return `here [${can.join(' ')}] ${String(message)} ${String(browsers)}`;
  };
  const { messages, later, refused: bad } = vectors.relay;
  const ours = ({ to }: { to: string }) => to === 'browser';
  for (const { says: said, bytes } of [...messages, ...later].filter(ours)) {
    assert.equal(says(bytes), said);
  }
  for (const { says: why, bytes } of bad.filter(ours)) {
    assert.throws(() => says(bytes), refused(why), bytes);
  }
});

test('larger_messages_are_used_only_where_every_side_takes_them', async () => {
  const more = { message: 4 * MAX_SEALED, body: 2 * MAX_BODY };
  const pieces = async (gives: typeof more) => {
    const channel = await Channel.from(new Uint8Array(64));
    channel.allow(LEAST, gives);
    return channel.seal('question', 1, new Uint8Array(MAX_BODY));
  };
  assert.equal((await pieces(LEAST)).length, 5);
  assert.equal((await pieces(more)).length, 2);
  assert.equal((await pieces({ ...more, message: MAX_SEALED })).length, 5);
  const news = sessionNews(
    readNews(encode({ news: 'open', plugin: '2', can: [], most: { message: 1, body: 3e6 } })),
  );
  assert.deepEqual(news?.news === 'open' && news.most, { message: MAX_SEALED, body: 3e6 });
});

/** What a browser does when the service ends its connections with these codes, one after another. */
const after = (...codes: number[]) => closed(false, codes);

async function closed(wasOpen: boolean, codes: number[]) {
  const [heard, waits]: [string[], number[]] = [[], []];
  const client = new Client({
    link: parseLink(vectors.link.text),
    key: await makeBrowserKey(),
    details,
    wasOpen,
    connect: (ear: Ear) => {
      const code = codes.shift();
      if (code !== undefined) queueMicrotask(() => ear.closed(code));
      return { send: () => undefined, close: () => undefined };
    },
    hear: (said: Heard) => heard.push(said.kind === 'end' ? said.reason : said.kind),
    later: (call, ms) => {
      waits.push(ms);
      queueMicrotask(call);
    },
    random: () => 0,
  });
  await new Promise((done) => setTimeout(done, 5));
  client.close();
  return { heard: heard.filter((word) => word !== 'lost'), waits };
}

test('a_browser_comes_back_only_where_that_can_help', async () => {
  for (const [code, end] of [
    [4001, 'expired'],
    [4002, 'full'],
    [4004, 'over'],
    [4005, 'version'],
    [4010, 'version'],
    // Not known yet: final from 4100 on, everything else is tried again.
    [4100, 'over'],
  ] as const) {
    assert.deepEqual(await after(code), { heard: [end], waits: [] });
  }
  assert.deepEqual(await after(1006, 4003, 4099, 4200), {
    heard: [],
    waits: [500, 1000, 2000, 4000],
  });
  // The service was gone: its game servers may need longer to come back than we do.
  assert.deepEqual(await after(4009, 4001, 4004), { heard: ['over'], waits: [5000, 1000] });
  // The same if the page was loaded again just then, but not for ever.
  assert.deepEqual(await closed(true, [4001, 4004]), { heard: ['over'], waits: [500] });
  const missing = await closed(
    true,
    Array.from({ length: 60 }, () => 4001),
  );
  const waited = missing.waits.reduce((sum, ms) => sum + ms, 0) / 60_000;
  assert.deepEqual([missing.heard, Math.round(waited)], [['expired'], 10]);
  assert.deepEqual((await after(4008, 4008, 4008, 4008, 4008, 4008)).heard, ['over']);
});
