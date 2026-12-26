// A browser that keeps to no rule, as whoever changes the page or finds a link could write one, for
// scripts/safety.py. usage: node stranger.ts <link>
// Prints one line of JSON for each thing it hears: {word} of the service, {kind, number, body} of the
// game server, {closed} at the end. A line of stdin is a question, numbered from 1 in their order,
// or {"greeting": body} for a message of that kind, or {"raw": hex} for bytes nobody has sealed.
// {"bytes": base64} in a question stands for these bytes. {"again": true} loses the connection and
// comes back with the same key.
import { createInterface } from 'node:readline';
import type { Bytes } from '../site/src/wire/bytes.ts';
import { type Cbor, decode, encode } from '../site/src/wire/cbor.ts';
import type { Channel } from '../site/src/wire/channel.ts';
import { joinRoom, passOn, readEnvelope } from '../site/src/wire/envelope.ts';
import { type Begun, begin, makeBrowserKey } from '../site/src/wire/exchange.ts';
import { parseLink } from '../site/src/wire/link.ts';

const address = new URL(process.argv[2] ?? '');
const link = parseLink(address.hash.slice(1));
const key = await makeBrowserKey();
const details = { browser: 'Stranger', language: 'en', site: '0', can: (process.env['CAN'] ?? '').split(' ').filter(Boolean) };
const say = (what: object) =>
  console.log(
    JSON.stringify(what, (_, value: unknown) =>
      value instanceof Uint8Array ? Buffer.from(value).toString('hex') : typeof value === 'bigint' ? String(value) : value,
    ),
  );

// Node takes headers here, which no browser does: the service lets in only who comes from its page.
const options = { headers: { origin: address.origin } } as unknown as string[];
let socket: WebSocket;
let begun: Begun | undefined;
let channel: Channel | undefined;
let asked = 0;
let isIn = () => {};
let turn: Promise<unknown> = Promise.resolve();

async function hear(bytes: Bytes): Promise<void> {
  const said = readEnvelope(bytes);
  if (said?.word === 'here') {
    begun = await begin(link);
    socket.send(passOn(begun.hello));
  } else if (said?.word === 'pass' && !channel) {
    const greeted = await begun?.greet(said.bytes.slice(), key, details);
    channel = greeted?.channel;
    if (greeted) socket.send(passOn(greeted.greeting));
    if (greeted) isIn();
  } else if (said?.word === 'pass') {
    const message = await channel?.open(said.bytes.slice());
    if (message) say({ ...message, body: decode(message.body) });
    return;
  }
  if (said) say({ word: said.word });
}

function connect(): void {
  const own = new WebSocket(`${address.origin.replace('http', 'ws')}/ws`, options);
  own.binaryType = 'arraybuffer';
  own.onopen = () => own.send(joinRoom(link.room));
  own.onmessage = ({ data }) => {
    turn = turn.then(() => (own === socket ? hear(new Uint8Array(data as ArrayBuffer)) : undefined));
  };
  own.onclose = ({ code }) => {
    void turn.finally(() => {
      if (own !== socket) return;
      say({ closed: code });
      process.exit(0);
    });
  };
  socket = own;
}
connect();

for await (const line of createInterface({ input: process.stdin })) {
  const order = JSON.parse(line, (_, value: unknown) => {
    const bytes = (value as { bytes?: unknown } | null)?.bytes;
    return typeof bytes === 'string' ? new Uint8Array(Buffer.from(bytes, 'base64')) : value;
  }) as { [name: string]: Cbor };
  if (typeof order['raw'] === 'string') {
    socket.send(passOn(new Uint8Array(Buffer.from(order['raw'], 'hex'))));
    continue;
  }
  if (order['again'] === true) {
    const back = new Promise<void>((resolve) => (isIn = resolve));
    const before = socket!;
    [begun, channel] = [undefined, undefined];
    connect();
    before.close();
    await back;
    continue;
  }
  const isGreeting = order['greeting'] !== undefined;
  const body = encode(order['greeting'] ?? order);
  for (const piece of (await channel?.seal(isGreeting ? 'greeting' : 'question', ++asked, body)) ??
    [])
    socket.send(passOn(piece));
}
process.exit(0);
