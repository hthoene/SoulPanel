// The whole site without its screens, talking to the made-up game server with the real protocol.
import { MadeUpServer } from '../src/demo/server.ts';
import { Panel, type State } from '../src/panel.ts';
import type { Field, Place, Value } from '../src/protocol.ts';
import { fieldsOf } from '../src/panel.ts';
import { Session } from '../src/session.ts';
import { keyOf } from '../src/values.ts';
import { makeBrowserKey } from '../src/wire/exchange.ts';
import { parseLink } from '../src/wire/link.ts';

/** Waits until something holds, and says what if it never does. */
export async function until(what: string, holds: () => boolean): Promise<void> {
  for (let left = 1000; !holds(); left--) {
    if (!left) throw new Error(`never: ${what}`);
    await new Promise((done) => setTimeout(done, 5));
  }
}

export async function talking(before?: (server: MadeUpServer) => void) {
  let kept: string | null = null;
  const server = await MadeUpServer.start({ read: () => kept, write: (text) => (kept = text) });
  server.delay = 0;
  before?.(server);
  const key = await makeBrowserKey();
  let wished = 'en';
  const session = new Session({
    link: parseLink(await server.host.link()),
    key: () => Promise.resolve(key),
    details: { browser: 'Test', language: 'en', site: '0.0.0' },
    connect: server.host.connect,
    wished: () => wished,
  });
  const panel = new Panel(session);
  await until('a code', () => server.code !== null);
  await server.typeCode();
  await until('the start page', () => panel.state.start !== undefined);

  const field = (place: Place, path: string): Field => {
    const page = panel.state.pages[keyOf(place)];
    const found = page?.state === 'ready' && fieldsOf(page.answer, place).get(path);
    if (!found) throw new Error(`no field ${path}`);
    return found;
  };
  return {
    server,
    session,
    panel,
    wish: (language: string) => (wished = language),
    state: (): State => panel.state,
    type: (place: Place, path: string, value: Value) => {
      panel.change({ place, home: place, where: 'here', field: field(place, path), value });
    },
  };
}
