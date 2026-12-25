// Writes crates/soulpanel-wire/vectors.json, which both sides are held to. It is written from
// docs/protocol.md with Node's own cryptography and uses nothing of either side, so a mistake would
// have to be made three times. Run it only when the protocol changes: node tests/make-vectors.ts
import {
  type KeyObject,
  createCipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  sign,
} from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const sha256 = (...parts: Uint8Array[]) =>
  createHash('sha256').update(Buffer.concat(parts)).digest();
const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const bytes = (length: number, start: number) =>
  Buffer.from(Array.from({ length }, (_, at) => (start + at * 7) & 255));
const flip = (all: Buffer, at: number) => {
  const other = Buffer.from(all);
  other[at] = (other[at] ?? 0) ^ 1;
  return other;
};

type Key = { privateKey: KeyObject; point: Buffer; pkcs8: string };
function key(): Key {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = createPublicKey(privateKey).export({ format: 'jwk' });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x ?? '', 'base64url'),
    Buffer.from(y ?? '', 'base64url'),
  ]);
  return { privateKey, point, pkcs8: hex(privateKey.export({ format: 'der', type: 'pkcs8' })) };
}

const token = bytes(32, 3);
const room = sha256(Buffer.from('soulpanel 1 room'), token).subarray(0, 16);
const secret = bytes(16, 100);
const [server, ownServer, ownBrowser, browser] = [key(), key(), key(), key()];
const checksum = sha256(server.point).subarray(0, 16);
const link = `1${Buffer.concat([room, secret, checksum]).toString('base64url')}`;

const hello = Buffer.concat([Buffer.from([1]), ownBrowser.point]);
const transcript = sha256(
  Buffer.from('soulpanel 1 exchange'),
  room,
  hello,
  ownServer.point,
  server.point,
);
const signature = sign('sha256', Buffer.concat([Buffer.from('soulpanel 1 server'), transcript]), {
  key: server.privateKey,
  dsaEncoding: 'ieee-p1363',
});
const answer = Buffer.concat([Buffer.from([1]), ownServer.point, server.point, signature]);
const shared = diffieHellman({
  privateKey: ownBrowser.privateKey,
  publicKey: createPublicKey(ownServer.privateKey),
});
const info = Buffer.concat([Buffer.from('soulpanel 1 keys'), transcript]);
const keys = Buffer.from(hkdfSync('sha256', shared, secret, info, 64));

const KINDS = { question: 1, answer: 2, news: 3, greeting: 4, later: 200 };
type Kind = keyof typeof KINDS;
function frame(kind: Kind, number: number, body: Buffer, flags = 0, padTo = 1): Buffer {
  const whole = Math.ceil((10 + body.length) / padTo) * padTo;
  const padding = Buffer.alloc(whole - 10 - body.length);
  const head = Buffer.concat([Buffer.from([KINDS[kind], flags]), u32(number), u32(body.length)]);
  return Buffer.concat([head, body, padding]);
}
function seal(side: 'browser' | 'server', number: number, plain: Buffer): Buffer {
  const from = side === 'browser' ? 0 : 32;
  const iv = Buffer.concat([Buffer.alloc(8), u32(number)]);
  const cipher = createCipheriv('aes-256-gcm', keys.subarray(from, from + 32), iv);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

const one = Buffer.from([1]);
const text = (value: string) =>
  Buffer.concat([Buffer.from([0x60 + value.length]), Buffer.from(value)]);
const map = (...entries: [string, Buffer][]) =>
  Buffer.concat([
    Buffer.from([0xa0 + entries.length]),
    ...entries.flatMap(([k, v]) => [text(k), v]),
  ]);
const details = map(
  ['browser', text('Firefox on Linux')],
  ['language', text('en')],
  ['site', text('0.1.0')],
  ['can', Buffer.concat([Buffer.from([0x81]), text('file-1')])],
);
const proof = (by: Key, word = 'soulpanel 1 browser') =>
  sign('sha256', Buffer.concat([Buffer.from(word), transcript]), {
    key: by.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
const greeting = (...parts: Buffer[]) =>
  hex(seal('browser', 0, frame('greeting', 0, Buffer.concat(parts), 0, 256)));

// What a side receives, one message after the other, and what becomes of it.
const code = map(['news', text('code')], ['code', text('482913')]);
const rows = Buffer.concat(Array.from({ length: 200 }, (_, at) => Buffer.from(`row ${at % 7};`)));
const packed = deflateRawSync(rows);
const s = (number: number, plain: Buffer) => seal('server', number, plain);
const b = (number: number, plain: Buffer) => seal('browser', number, plain);
const news = frame('news', 0, code);
const reply = frame('answer', 7, Buffer.from('f6', 'hex'));
const question = frame('question', 7, Buffer.from('f6', 'hex'), 0, 256);
const message = (kind: Kind, number: number, body: Buffer) => ({ kind, number, body: hex(body) });
const stream = (name: string, to: 'browser' | 'server', sealed: Buffer[], results: unknown[]) => ({
  name,
  to,
  sealed: sealed.map(hex),
  results,
});
const longer = (length: number) => {
  const plain = Buffer.from(reply);
  plain.writeUInt32BE(length, 6);
  return plain;
};
const [first, second] = [message('news', 0, code), message('answer', 7, Buffer.from('f6', 'hex'))];
const asked = message('question', 7, Buffer.from('f6', 'hex'));
const streams = [
  stream('in order', 'browser', [s(0, news), s(1, reply)], [first, second]),
  stream('packed', 'browser', [s(0, frame('answer', 9, packed, 1))], [message('answer', 9, rows)]),
  stream(
    'unknown length of padding',
    'browser',
    [s(0, Buffer.concat([reply, Buffer.alloc(77)]))],
    [second],
  ),
  stream('repeated', 'browser', [s(0, news), s(0, news), s(1, reply)], [first, 'seal', 'closed']),
  stream('swapped', 'browser', [s(1, reply), s(0, news)], ['seal', 'closed']),
  stream('one left out', 'browser', [s(0, news), s(2, reply)], [first, 'seal']),
  stream('own message sent back', 'browser', [b(0, question)], ['seal']),
  stream('first byte changed', 'browser', [flip(s(0, news), 0)], ['seal']),
  stream('tag changed', 'browser', [flip(s(0, news), news.length + 15)], ['seal']),
  stream('end cut off', 'browser', [s(0, news).subarray(0, -1)], ['seal']),
  stream('shorter than any message', 'browser', [s(0, news).subarray(0, 25)], ['length']),
  stream('empty', 'browser', [Buffer.alloc(0)], ['length']),
  stream(
    'unknown kind',
    'browser',
    [s(0, Buffer.concat([Buffer.from([5]), reply.subarray(1)]))],
    ['frame'],
  ),
  stream(
    'kind 0',
    'browser',
    [s(0, Buffer.concat([Buffer.from([0]), reply.subarray(1)]))],
    ['frame'],
  ),
  stream('unknown flag', 'browser', [s(0, frame('answer', 7, code, 4))], ['frame']),
  stream(
    'from a later version, to be passed over',
    'browser',
    [
      s(0, frame('later', 5, code, 0xff)),
      s(1, news),
      s(2, Buffer.concat([Buffer.from([128]), reply.subarray(1)])),
      s(3, frame('answer', 7, Buffer.from('f6', 'hex'), 0xf0)),
    ],
    [null, first, null, second],
  ),
  stream('news with a number', 'browser', [s(0, frame('news', 1, code))], ['frame']),
  stream('longer than it is', 'browser', [s(0, longer(2))], ['frame']),
  stream('longer than anything', 'browser', [s(0, longer(0xffffffff))], ['frame']),
  stream('padding that is none', 'browser', [s(0, longer(0))], ['frame']),
  stream(
    'short piece with more to come',
    'browser',
    [s(0, frame('answer', 7, code, 2))],
    ['frame'],
  ),
  stream(
    'packed badly',
    'browser',
    [s(0, frame('answer', 7, Buffer.from('ffffff', 'hex'), 1))],
    ['body'],
  ),
  stream(
    'packed and cut',
    'browser',
    [s(0, frame('answer', 7, packed.subarray(0, -4), 1))],
    ['body'],
  ),
  stream(
    'packed with something behind',
    'browser',
    [s(0, frame('answer', 7, Buffer.concat([packed, code]), 1))],
    ['body'],
  ),
  stream(
    'packed far too large',
    'browser',
    [s(0, frame('answer', 7, deflateRawSync(Buffer.alloc(3 << 20)), 1))],
    ['too-large'],
  ),
  stream('question to the browser', 'browser', [s(0, frame('question', 7, code))], ['frame']),
  stream('in order', 'server', [b(0, question), b(1, question)], [asked, asked]),
  stream(
    'from a later version, to be passed over',
    'server',
    [b(0, frame('later', 5, code)), b(1, question)],
    [null, asked],
  ),
  stream('unknown kind', 'server', [b(0, Buffer.concat([one, question]))], ['frame']),
  stream('repeated', 'server', [b(0, question), b(0, question)], [asked, 'seal']),
  stream('swapped', 'server', [b(1, question), b(0, question)], ['seal', 'closed']),
  stream('own message sent back', 'server', [s(0, reply)], ['seal']),
  stream('changed', 'server', [flip(b(0, question), 9)], ['seal']),
  stream('packed by a browser', 'server', [b(0, frame('question', 7, packed, 1))], ['frame']),
  stream('answer to the server', 'server', [b(0, frame('answer', 7, code))], ['frame']),
];

const relay = (to: string, says: string, message: Buffer) => ({ to, says, bytes: hex(message) });
const word = (value: number, ...parts: Buffer[]) => Buffer.concat([Buffer.from([value]), ...parts]);
const some = Buffer.from('abcdef', 'hex');
const at = u32(258);
const field = (kind: number, value: Buffer) =>
  Buffer.concat([Buffer.from([kind, value.length >> 8, value.length & 255]), value]);
const usual = '[] 262144 8';
const more = [
  field(128, Buffer.from('pieces-1 b')),
  field(129, u32(1 << 20)),
  field(130, Buffer.from([1, 0])),
];
const said = '[pieces-1 b] 1048576 256';
// Below 128 a field has to be understood.
const optional = field(200, some);
const needed = field(1, some);

const vectors = {
  about: 'Made by site/tests/make-vectors.ts from docs/protocol.md. Bytes are hexadecimal.',
  link: {
    token: hex(token),
    room: hex(room),
    secret: hex(secret),
    server: hex(checksum),
    text: link,
    refused: [
      { text: '', why: 'link' },
      { text: link.slice(0, -1), why: 'link' },
      { text: `${link}A`, why: 'link' },
      { text: `${link.slice(0, -1)}=`, why: 'link' },
      { text: `${link.slice(0, -1)}+`, why: 'link' },
      { text: `x${link.slice(1)}`, why: 'link' },
      { text: `${link.slice(0, -2)}é`, why: 'link' },
      { text: `2${link.slice(1)}`, why: 'version' },
    ],
  },
  exchange: {
    serverKey: server.pkcs8,
    serverPoint: hex(server.point),
    ownBrowserKey: ownBrowser.pkcs8,
    ownBrowserPoint: hex(ownBrowser.point),
    ownServerPoint: hex(ownServer.point),
    hello: hex(hello),
    transcript: hex(transcript),
    answer: hex(answer),
    shared: hex(shared),
    keys: hex(keys),
    // For the server.
    hellos: [
      { name: 'empty', bytes: '', why: 'length' },
      { name: 'cut', bytes: hex(hello.subarray(0, -1)), why: 'length' },
      { name: 'longer', bytes: hex(Buffer.concat([hello, one])), why: 'length' },
      {
        name: 'other version',
        bytes: hex(Buffer.concat([Buffer.from([2]), hello.subarray(1)])),
        why: 'version',
      },
      { name: 'not on the curve', bytes: hex(flip(hello, 65)), why: 'key' },
      { name: 'zeros', bytes: hex(Buffer.concat([one, Buffer.alloc(65)])), why: 'key' },
      {
        name: 'compressed point',
        bytes: hex(Buffer.concat([one, Buffer.from([2]), hello.subarray(2)])),
        why: 'key',
      },
    ],
    // For the browser.
    answers: [
      { name: 'empty', bytes: '', why: 'length' },
      { name: 'cut', bytes: hex(answer.subarray(0, -1)), why: 'length' },
      {
        name: 'other version',
        bytes: hex(Buffer.concat([Buffer.from([2]), answer.subarray(1)])),
        why: 'version',
      },
      {
        name: 'another server',
        bytes: hex(Buffer.concat([answer.subarray(0, 66), browser.point, answer.subarray(131)])),
        why: 'key',
      },
      { name: 'signature changed', bytes: hex(flip(answer, 194)), why: 'proof' },
      {
        name: 'other key for the connection',
        bytes: hex(Buffer.concat([one, browser.point, answer.subarray(66)])),
        why: 'proof',
      },
      {
        name: "signed as the browser's",
        bytes: hex(Buffer.concat([answer.subarray(0, 131), proof(server)])),
        why: 'proof',
      },
    ],
  },
  // For the server, which has the keys above and this checksum of the exchange.
  greeting: {
    key: hex(browser.point),
    details: hex(details),
    sealed: greeting(browser.point, proof(browser), details),
    refused: [
      {
        name: "somebody else's signature",
        bytes: greeting(browser.point, proof(server), details),
        why: 'proof',
      },
      {
        name: "signed as the server's",
        bytes: greeting(browser.point, proof(browser, 'soulpanel 1 server'), details),
        why: 'proof',
      },
      { name: 'without details', bytes: greeting(browser.point, proof(browser)), why: 'body' },
      {
        name: 'something behind the details',
        bytes: greeting(browser.point, proof(browser), details, one),
        why: 'body',
      },
      {
        name: 'a line break in the name',
        bytes: greeting(
          browser.point,
          proof(browser),
          map(
            ['browser', text('Fire\nfox')],
            ['language', text('en')],
            ['site', text('1')],
            ['can', Buffer.from([0x80])],
          ),
        ),
        why: 'body',
      },
      { name: 'cut', bytes: greeting(browser.point.subarray(0, 40)), why: 'body' },
      { name: 'a question first', bytes: hex(b(0, question)), why: 'order' },
      {
        name: 'too large',
        bytes: hex(b(0, frame('greeting', 0, Buffer.alloc(5000)))),
        why: 'too-large',
      },
    ],
  },
  streams,
  relay: {
    messages: [
      relay('service-from-browser', `join ${usual}`, word(1, one, room)),
      relay('service-from-browser', `join ${said}`, word(1, one, room, ...more)),
      relay('service-from-browser', 'pass', word(3, some)),
      relay('browser', `here ${usual}`, word(4)),
      relay('browser', `here ${said}`, word(4, ...more)),
      relay('browser', 'away', word(5)),
      relay('browser', 'pass', word(3, some)),
      relay('service-from-host', `open ${usual}`, word(2, one, token)),
      relay('service-from-host', `open ${said}`, word(2, one, token, ...more)),
      relay('service-from-host', 'pass 258', word(3, at, some)),
      relay('service-from-host', 'dismiss 258', word(8, at)),
      relay('service-from-host', 'end', word(9)),
      relay('host', `here ${usual}`, word(4)),
      relay('host', `here ${said}`, word(4, ...more)),
      relay('host', 'came 258', word(6, at)),
      relay('host', 'left 258', word(7, at)),
      relay('host', 'pass 258', word(3, at, some)),
    ],
    later: [
      relay('service-from-browser', `join ${said}`, word(1, one, room, optional, ...more)),
      relay('service-from-browser', 'nothing', word(128)),
      relay('service-from-host', `open ${usual}`, word(2, one, token, optional)),
      relay('service-from-host', 'dismiss 258', word(8, at, optional)),
      relay('service-from-host', 'end', word(9, optional, optional)),
      relay('service-from-host', 'nothing', word(255, some)),
      relay('browser', `here ${said}`, word(4, ...more, optional)),
      relay('browser', 'away', word(5, optional)),
      relay('browser', 'nothing', word(128, some)),
      // Less than every side takes counts as that.
      relay('browser', `here ${usual}`, word(4, field(129, u32(1)), field(130, Buffer.alloc(2)))),
      relay('host', `here ${usual}`, word(4, optional)),
      relay('host', 'came 258', word(6, at, optional)),
      relay('host', 'left 258', word(7, at, optional)),
      relay('host', 'nothing', word(128)),
    ],
    refused: [
      relay('service-from-browser', 'order', word(1, one, room, needed)),
      relay('service-from-browser', 'too-large', word(1, one, room, field(200, bytes(1024, 0)))),
      relay('service-from-browser', 'length', word(1, one, room, optional.subarray(0, -1))),
      relay('service-from-browser', 'length', word(1, one, room, field(129, some))),
      relay('service-from-browser', 'body', word(1, one, room, field(128, Buffer.from([255])))),
      relay('service-from-host', 'order', word(2, one, token, optional, needed)),
      relay('service-from-host', 'order', word(9, needed)),
      relay('browser', 'order', word(4, needed)),
      relay('browser', 'order', word(5, needed)),
      relay('browser', 'order', word(127)),
      relay('browser', 'length', word(5, field(200, some).subarray(0, 4))),
      relay('host', 'order', word(6, at, needed)),
      relay('service-from-browser', 'length', Buffer.alloc(0)),
      relay('service-from-browser', 'length', word(1)),
      relay('service-from-browser', 'length', word(1, one, room.subarray(1))),
      relay('service-from-browser', 'version', word(1, Buffer.from([2]), room)),
      relay('service-from-browser', 'length', word(3)),
      relay('service-from-browser', 'order', word(2, one, token)),
      relay('service-from-host', 'length', word(2, one, room)),
      relay('service-from-host', 'length', word(3, at)),
      relay('service-from-host', 'length', word(8, one)),
      relay('service-from-host', 'length', word(9, one)),
      relay('service-from-host', 'order', word(1, one, room)),
      relay('browser', 'length', word(4, one)),
      relay('browser', 'order', word(6, at)),
      relay('host', 'length', word(6)),
      relay('host', 'length', word(6, at, one)),
      relay('host', 'order', word(77)),
    ],
  },
};

const path = new URL('../../crates/soulpanel-wire/vectors.json', import.meta.url);
writeFileSync(path, `${JSON.stringify(vectors, null, 1)}\n`);
