import './style/site.css';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { Panel } from './panel.ts';

const root = document.getElementById('root');
if (root) {
  // The draft has only a made-up server. The real connection takes its place here.
  const [{ MadeUpServer }, { DemoFrame }] = await Promise.all([
    import('./demo/server.ts'),
    import('./demo/frame.tsx'),
  ]);
  const server = new MadeUpServer();
  const panel = new Panel(server);
  createRoot(root).render(
    <DemoFrame server={server} panel={panel}>
      <App panel={panel} />
    </DemoFrame>,
  );
}
