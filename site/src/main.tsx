import './style/site.css';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { details } from './browser.ts';
import { dropLink, nowOpened, takeLink, wasOpened, watchLinks } from './link.ts';
import { Panel } from './panel.ts';
import { Session } from './session.ts';
import { browserKey } from './wire/browser-key.ts';
import { webSocket } from './wire/client.ts';

// The page lies in the folder of its main version, the service beside it.
const service = new URL('../ws', location.href);
service.protocol = service.protocol === 'http:' ? 'ws:' : 'wss:';
service.hash = '';
service.search = '';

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

const root = document.getElementById('root');
if (root) createRoot(root).render(<App panel={new Panel(session)} />);
