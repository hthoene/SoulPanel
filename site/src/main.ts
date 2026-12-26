// The connection begins before anything can be drawn: the code comes from the game server, and
// React is on its way meanwhile.
import './style/door.css';
import type { ComponentType } from 'react';
import { details } from './browser.ts';
import { dress, fetched } from './fetched.ts';
import { dropLink, isBack, nowOpened, takeLink, wasOpened, watchLinks } from './link.ts';
import { Session } from './session.ts';
import { wished } from './wished.ts';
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
  wished,
  connect: webSocket(service.href),
  over: dropLink,
  opened: nowOpened,
  wasOpen: wasOpened(),
});
watchLinks();

let coming: Promise<ComponentType> | undefined;
const inside = () =>
  (coming ??= Promise.all([fetched(() => import('./inside.tsx')), dress('inside')]).then(
    ([{ makeInside }]) => makeInside(session),
  ));
if (wasHere) void inside();

const [{ draw }] = await Promise.all([fetched(() => import('./draw.tsx')), known]);
draw(session, inside);
