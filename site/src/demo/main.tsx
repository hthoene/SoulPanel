import '../style/door.css';
import '../style/site.css';
import '../style/more.css';
import './demo.css';
import { createRoot } from 'react-dom/client';
import { App } from '../app.tsx';
import { details } from '../browser.ts';
import { Inside } from '../inside.tsx';
import { learn, Spoken } from '../language.tsx';
import { dropLink, takeLink, watchLinks } from '../link.ts';
import { Panel } from '../panel.ts';
import { Session } from '../session.ts';
import { browserKey } from '../wire/browser-key.ts';
import { DemoFrame } from './frame.tsx';
import { MadeUpServer } from './server.ts';

// The whole site with the real protocol; only the game server and the service are made up, and live
// in this page. A reload finds them again.
const STORE = 'soulpanel.demo';
const server = await MadeUpServer.start({
  read: () => sessionStorage.getItem(STORE),
  write: (text) => sessionStorage.setItem(STORE, text),
});

let link = takeLink();
if (link === null && !server.isOver) {
  // Whoever comes without a link would have clicked one in the game.
  const { hash } = location;
  location.replace(`#${await server.host.link()}`);
  link = takeLink();
  if (hash) location.replace(hash);
}
const session = new Session({
  link,
  key: browserKey,
  details: details(),
  connect: server.host.connect,
  over: dropLink,
});
watchLinks();

await learn();
const root = document.getElementById('root');
if (root) {
  const panel = new Panel(session);
  const inside = Promise.resolve(() => <Inside panel={panel} />);
  createRoot(root).render(
    <DemoFrame server={server} panel={panel}>
      <Spoken>
        <App connection={session} inside={() => inside} />
      </Spoken>
    </DemoFrame>,
  );
}
