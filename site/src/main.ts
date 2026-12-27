// The connection begins before anything can be drawn: the code comes from the game server, and
// React is on its way meanwhile.
import './style/door.css';
import type { ComponentType } from 'react';
import { details } from './browser.ts';
import { dress, fetched } from './fetched.ts';
import { fontIsNear } from './font.ts';
import { dropLink, isBack, nowOpened, takeLink, wasOpened, watchLinks } from './link.ts';
import { Session } from './session.ts';
import { wished } from './wished.ts';
import { browserIsIn, browserKey, dropKey } from './wire/browser-key.ts';
import { webSocket } from './wire/client.ts';

// The page lies in the folder of its main version, the service beside it.
const service = new URL('../ws', location.href);
service.protocol = service.protocol === 'http:' ? 'ws:' : 'wss:';
service.hash = '';
service.search = '';

const known = import('./language.tsx').then(({ learn }) => learn());
const wasHere = isBack();
const link = takeLink();
const own = link === null || link === 'damaged' ? undefined : link;
const session = new Session({
  link,
  key: browserKey,
  details: details(),
  wished,
  connect: webSocket(service.href),
  over: (reason) => {
    dropLink();
    // `elsewhere`: another tab goes on with the same key.
    if (own && reason !== 'elsewhere') void dropKey(own);
  },
  opened: () => {
    nowOpened();
    if (own) void browserIsIn(own);
  },
  wasOpen: wasOpened(),
});
watchLinks();

let coming: Promise<ComponentType> | undefined;
const inside = () =>
  (coming ??= Promise.all([
    fetched(() => import('./inside.tsx')),
    dress('inside'),
    fontIsNear(),
  ]).then(([{ makeInside }]) => makeInside(session)));
if (wasHere) void inside();

const [{ draw }] = await Promise.all([fetched(() => import('./draw.tsx')), known]);
draw(session, inside);
