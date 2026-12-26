// The connection begins before anything can be drawn: the code comes from the game server, and
// React is on its way meanwhile.
import './style/door.css';
import type { ComponentType } from 'react';
import { details } from './browser.ts';
import { dropLink, isBack, nowOpened, takeLink, wasOpened, watchLinks } from './link.ts';
import { Session } from './session.ts';
import { browserKey } from './wire/browser-key.ts';
import { webSocket } from './wire/client.ts';

// The page lies in the folder of its main version, the service beside it.
const service = new URL('../ws', location.href);
service.protocol = service.protocol === 'http:' ? 'ws:' : 'wss:';
service.hash = '';
service.search = '';

const known = import('./language.tsx').then(({ learn }) => learn());
const wasHere = isBack();
const session = new Session({
  link: takeLink(),
  key: browserKey,
  details: details(),
  connect: webSocket(service.href),
  over: dropLink,
  opened: nowOpened,
  wasOpen: wasOpened(),
});
watchLinks();

/** Tries until it is there: the network may be gone for a moment. */
async function fetched<T>(load: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await load();
    } catch {
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
}

/** The styles of what is behind the door. `build.mjs` names their file. */
function dress(): Promise<void> {
  return new Promise((done, failed) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = document.documentElement.dataset.inside ?? '';
    link.onload = () => done();
    link.onerror = () => {
      link.remove();
      failed(new Error(link.href));
    };
    document.head.append(link);
  });
}

let coming: Promise<ComponentType> | undefined;
const inside = () =>
  (coming ??= Promise.all([fetched(() => import('./inside.tsx')), fetched(dress)]).then(
    ([{ makeInside }]) => makeInside(session),
  ));
if (wasHere) void inside();

const [{ draw }] = await Promise.all([fetched(() => import('./draw.tsx')), known]);
draw(session, inside);
