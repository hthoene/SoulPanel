// A browser that keeps to no rule, as whoever changes the page or finds a link could write one, for
// scripts/safety.py. usage: node stranger.ts <link>
// Prints one line of JSON for each thing it hears: {word} of the service, {kind, number, body} of the
// game server, {closed} at the end. A line of stdin is a question, numbered from 1 in their order,
// or {"greeting": body} for a message of that kind, or {"raw": hex} for bytes nobody has sealed.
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
      value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value,
    ),
  );

// Node takes headers here, which no browser does: the service lets in only who comes from its page.
const options = { headers: { origin: address.origin } } as unknown as string[];
const socket = new WebSocket(`${address.origin.replace('http', 'ws')}/ws`, options);
socket.binaryType = 'arraybuffer';
let begun: Begun | undefined;
let channel: Channel | undefined;
let asked = 0;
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
  } else if (said?.word === 'pass') {
    const message = await channel?.open(said.bytes.slice());
    if (message) say({ ...message, body: decode(message.body) });
    return;
  }
  if (said) say({ word: said.word });
}

socket.onopen = () => socket.send(joinRoom(link.room));
socket.onmessage = ({ data }) => {
  turn = turn.then(() => hear(new Uint8Array(data as ArrayBuffer)));
};
socket.onclose = ({ code }) => {
  void turn.finally(() => {
    say({ closed: code });
    process.exit(0);
  });
};

for await (const line of createInterface({ input: process.stdin })) {
  const order = JSON.parse(line) as { [name: string]: Cbor };
  if (typeof order['raw'] === 'string') {
    socket.send(passOn(new Uint8Array(Buffer.from(order['raw'], 'hex'))));
    continue;
  }
  const isGreeting = order['greeting'] !== undefined;
  const body = encode(order['greeting'] ?? order);
  for (const piece of (await channel?.seal(isGreeting ? 'greeting' : 'question', ++asked, body)) ??
    [])
    socket.send(passOn(piece));
}
process.exit(0);
