import { Button } from '@slop2gether/react/button';
import { Dialog } from '@slop2gether/react/dialog';
import { Switch } from '@slop2gether/react/switch';
import { SettingRow } from '@slop2gether/react/setting-row';
import { type ReactNode, useRef, useSyncExternalStore } from 'react';
import { fieldsOf, type Panel } from '../panel.ts';
import type { Place, Value } from '../protocol.ts';
import { addressOf, go } from '../route.ts';
import { keyOf } from '../values.ts';
import type { MadeUpServer, NextSave, Situation } from './server.ts';

/**
 * The strip above the page belongs to the draft, not to SoulPanel. It plays the game, and brings
 * about what otherwise only happens on a real server.
 */
export function DemoFrame({
  server,
  panel,
  children,
}: {
  readonly server: MadeUpServer;
  readonly panel: Panel;
  readonly children: ReactNode;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  useSyncExternalStore(server.watch, server.revision);
  const { asked, code } = server;
  const phase = useSyncExternalStore(panel.subscribe, () => panel.state.phase.phase);
  const active = server.on.size + (server.nextSave ? 1 : 0);

  return (
    <div className="demo">
      <aside className="demo-strip" aria-label="Demo">
        <div className="demo-row">
          <p>
            <strong>Demo</strong>
            <span> with made-up data</span> <a href="./catalog.html">All building blocks</a>
          </p>
          {phase === 'open' && (
            <Button aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
              {active ? `Try situations (${active})` : 'Try situations'}
            </Button>
          )}
          {(phase === 'ended' || phase === 'no-link') && (
            <Button onClick={() => void openNew(server, false)}>Open a new link</Button>
          )}
        </div>
        {phase === 'code' && code !== null && (
          <div className="demo-game">
            <p>
              <span>In the game you would type now</span> <code>/soulpanel yes {code}</code>
            </p>
            <div>
              <Button onClick={() => void server.typeCode()}>Type it for me</Button>
              <Button onClick={() => void server.end('refused')}>Refuse</Button>
              <Button onClick={() => void server.end('expired')}>Wait 10 minutes</Button>
            </div>
          </div>
        )}
        {asked && (
          <div className="demo-game" role="alert">
            <div className="demo-chat">
              <p>
                <b>SoulPanel »</b> Your browser wants to change something that gives power:
              </p>
              {asked.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
            <div>
              <Button onClick={() => server.answer(true)}>Allow</Button>
              <Button onClick={() => server.answer(false)}>Refuse</Button>
            </div>
          </div>
        )}
      </aside>
      {children}
      <Situations server={server} panel={panel} drawer={drawer} />
    </div>
  );
}

/** Opens the link in this tab, as a click in the game would. */
async function openNew(server: MadeUpServer, all: boolean) {
  location.hash = await server.renew(all);
}

/** What Steve types. It differs each time, or the second try would change nothing. */
const greetings = ['Good to see you, %player%!', 'Hello %player%!', 'Hi there, %player%!'];

const toggles: readonly { id: Situation; title: string; help: string }[] = [
  {
    id: 'look',
    title: 'I may only look',
    help: 'The right to change things is taken away. Works at once.',
  },
  {
    id: 'propose',
    title: 'I may only propose',
    help: 'What you change waits until somebody else agrees.',
  },
  { id: 'offline', title: 'No connection', help: 'Typing goes on, saving waits.' },
  {
    id: 'slow',
    title: 'Slow answers',
    help: 'Every answer takes 2.5 seconds. Open a page you have not seen yet.',
  },
  { id: 'silent', title: 'Shop does not answer', help: 'All other plugins still work.' },
  { id: 'empty', title: 'Shop without items', help: 'What an empty page looks like.' },
  {
    id: 'many',
    title: '100 more plugins',
    help: 'Each has 5 pages of 50 settings; Chat has a table of 10,000 rows.',
  },
  {
    id: 'newer',
    title: 'A plugin from the future',
    help: 'Timekeeper sends things this site does not know yet.',
  },
];

const saves: readonly { id: NextSave; title: string; help: string }[] = [
  { id: 'lost', title: 'The connection breaks', help: 'In the middle of the next save.' },
  {
    id: 'disk-full',
    title: 'The disk is full',
    help: 'The next save works, but cannot be written.',
  },
  { id: 'slow', title: 'It takes long', help: 'The next save needs 5 seconds.' },
];

function Situations({
  server,
  panel,
  drawer,
}: {
  readonly server: MadeUpServer;
  readonly panel: Panel;
  readonly drawer: React.RefObject<HTMLDialogElement | null>;
}) {
  const spawn: Place = { plugin: 'soulguard', page: 'regions', object: 'world/spawn' };

  /** Opens a page, types something there, and lets something happen. */
  async function play(place: Place, path: string, value: Value, then?: () => void) {
    drawer.current?.close();
    go(addressOf(place, new URLSearchParams({ at: path })));
    await panel.load(place);
    const page = panel.state.pages[keyOf(place)];
    const field = page?.state === 'ready' ? fieldsOf(page.answer, place).get(path) : undefined;
    if (!field) return;
    const where = place.object ? 'spawn' : 'Settings';
    panel.change({ place, home: place, where, field, value });
    if (then) setTimeout(then, 1200);
  }

  async function moveBoth() {
    drawer.current?.close();
    const list: Place = { plugin: 'shop', page: 'stalls' };
    const butcher = { ...list, object: 'butcher' };
    go(addressOf(list));
    await panel.load(list);
    const page = panel.state.pages[keyOf(list)];
    const field = page?.state === 'ready' && fieldsOf(page.answer, butcher).get('place');
    if (!field) return;
    const move = { kind: 'moved', was: '6 in Food', now: '1 in Food' } as const;
    panel.change({ place: butcher, home: list, where: 'Butcher', field, value: 5, move });
    setTimeout(() => server.changeFromOutside(butcher, { place: 25 }, 'Steve'), 1200);
  }

  return (
    <Dialog
      ref={drawer}
      placement="end"
      aria-labelledby="demo-title"
      stickyHeader
      className="demo-drawer"
    >
      <div className="s2g-dialog-header">
        <h2 className="s2g-dialog-title" id="demo-title">
          Try situations
        </h2>
        <Button onClick={() => drawer.current?.requestClose()}>Close</Button>
      </div>
      <div className="s2g-dialog-body demo-body">
        <section>
          <h3>Show me</h3>
          <Story
            title="Somebody is faster than me"
            help="You type a greeting for spawn, and Steve changes the same one."
            onClick={() =>
              void play(spawn, 'greeting', 'Welcome, %player%!', () =>
                server.changeFromOutside(
                  spawn,
                  {
                    greeting: greetings[server.revision() % greetings.length] ?? '',
                    'item-drop': 'deny',
                  },
                  'Steve',
                ),
              )
            }
          />
          <Story
            title="Somebody moves the same"
            help="You move the butcher to the top of its street, and Steve moves it as well."
            onClick={() => void moveBoth()}
          />
          <Story
            title="The plugin refuses a value"
            help="A wand that does not exist. Press “Review and save”."
            onClick={() =>
              void play(
                { plugin: 'souledit', page: 'settings' },
                'wand.item',
                'minecraft:wooden_ax',
              )
            }
          />
          <Story
            title="A change that gives power"
            help="A command for the console. Press “Review and save”; the question appears up here."
            onClick={() => void play(spawn, 'console-command-on-entry', 'give %player% bread')}
          />
          <Story
            title="The region is deleted"
            help="Steve deletes shops while you change it."
            onClick={() => {
              const shops = { ...spawn, object: 'world/shops' };
              void play(shops, 'pvp', 'allow', () => server.removeFromOutside(shops));
            }}
          />
          <Story
            title="The server restarts"
            help="Type something first. The page finds back by itself, and nothing is lost."
            onClick={() => {
              drawer.current?.close();
              server.set('offline', true);
              setTimeout(() => server.set('offline', false), 4000);
            }}
          />
          <Story
            title="Somebody ends my session"
            help="With /soulpanel end in the game. Type something first to see what stays."
            onClick={() => {
              drawer.current?.close();
              void server.end('game');
            }}
          />
          <Story
            title="Start again"
            help="Back to the link, with all data as at the beginning."
            onClick={() => {
              drawer.current?.close();
              void openNew(server, true);
            }}
          />
        </section>
        <section>
          <h3>Stays until you switch it off</h3>
          {toggles.map(({ id, title, help }) => (
            <SettingRow key={id} label={title} description={help}>
              <Switch
                checked={server.on.has(id)}
                onChange={(event) => server.set(id, event.currentTarget.checked)}
              />
            </SettingRow>
          ))}
        </section>
        <section>
          <h3>With the next save</h3>
          {saves.map(({ id, title, help }) => (
            <SettingRow key={id} label={title} description={help}>
              <Switch
                checked={server.nextSave === id}
                onChange={(event) =>
                  server.setNextSave(event.currentTarget.checked ? id : undefined)
                }
              />
            </SettingRow>
          ))}
        </section>
      </div>
    </Dialog>
  );
}

function Story({
  title,
  help,
  onClick,
}: {
  readonly title: string;
  readonly help: string;
  readonly onClick: () => void;
}) {
  return (
    <button type="button" className="demo-story" onClick={onClick}>
      <strong>{title}</strong>
      <span>{help}</span>
    </button>
  );
}
