// A page without looks for service.ts: everything the site needs of the connection, and nothing more.
import { browserKey } from '../../src/wire/browser-key.ts';
import { Client, type Heard, webSocket } from '../../src/wire/client.ts';
import { sha256 } from '../../src/wire/bytes.ts';
import { parseLink } from '../../src/wire/link.ts';

const heard: Heard[] = [];
const link = location.hash.slice(1) || (sessionStorage.getItem('link') ?? '');
// As the site does it: the secret does not stay in the address.
sessionStorage.setItem('link', link);
history.replaceState(null, '', location.pathname);

const session = parseLink(link);
const client = new Client({
  link: session,
  key: await browserKey(session),
  details: { browser: 'Trial', language: 'en', site: '0.1.0', can: [] },
  connect: webSocket(new URL('/ws', location.href.replace(/^http/, 'ws')).href),
  hear: (said) => heard.push(said),
});

let asked = 0;
const panel = {
  /** What was heard since the last call, in short. */
  heard: () =>
    heard.splice(0).map((said) => {
      if (said.kind === 'code') return `code ${said.code}`;
      return said.kind === 'end' ? `end ${said.reason}` : said.kind;
    }),
  /** Asks with this many random bytes and gives whether the same came back, and in how many ms. */
  async ask(length: number): Promise<number> {
    const body = new Uint8Array(length);
    for (let at = 0; at < length; at += 65536)
      crypto.getRandomValues(body.subarray(at, at + 65536));
    const number = ++asked;
    const start = performance.now();
    await client.ask(number, body);
    for (;;) {
      const place = heard.findIndex((said) => said.kind === 'answer' && said.number === number);
      const [answer] = place < 0 ? [] : heard.splice(place, 1);
      if (answer?.kind === 'answer') {
        const [one, two] = await Promise.all([sha256(body), sha256(answer.body)]);
        if (one.join() !== two.join()) throw new Error('something else came back');
        return Math.round(performance.now() - start);
      }
      if (performance.now() - start > 20_000) throw new Error('no answer');
      await new Promise((done) => setTimeout(done, 2));
    }
  },
};
Object.assign(globalThis, { panel });
