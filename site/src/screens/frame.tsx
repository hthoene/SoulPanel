import { ActionMenu } from '@slop2gether/react/action-menu';
import { AppShell } from '@slop2gether/react/app-shell';
import { Button } from '@slop2gether/react/button';
import { Disclosure } from '@slop2gether/react/disclosure';
import { SearchField } from '@slop2gether/react/search-field';
import { SidebarItem } from '@slop2gether/react/sidebar-item';
import { SkipLink } from '@slop2gether/react/skip-link';
import { Toast } from '@slop2gether/react/toast';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Logo, SearchIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { chosenMode, type Mode, setMode } from '../parts/mode.ts';
import { useEntries, usePanel, usePart } from '../panel.ts';
import type { Place, Start } from '../protocol.ts';
import { addressOf, useRoute } from '../route.ts';
import { count, keyOf } from '../values.ts';
import { PageScreen } from './page.tsx';
import { SaveBar } from './save-bar.tsx';
import { Search } from './search.tsx';
import { StartScreen } from './start.tsx';

/** How a session ends: `forget` also removes everything this browser has kept. */
type Way = 'end' | 'forget';

/** With more plugins than this only the one at hand is unfolded, and a filter helps. */
const FEW = 6;

export function Frame() {
  const panel = usePanel();
  const start = usePart((state) => state.start);
  const online = usePart((state) => state.online);
  const toast = usePart((state) => state.toast);
  const unsaved = usePart((state) => state.drafts.size > 0);
  const kept = usePart((state) => state.kept);
  const { place } = useRoute();
  const search = useRef<HTMLDialogElement>(null);
  const [ending, setEnding] = useState<Way>();
  const canFind = panel.connection.can.has('find-1');

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (canFind && !document.querySelector('dialog[open]')) search.current?.showModal();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [canFind]);

  const key = place ? keyOf(place) : '';
  useEffect(() => {
    const main = document.getElementById('main');
    main?.scrollTo({ top: 0, behavior: 'instant' });
    // A screen reader hears the new page; whoever is in it already stays where they are.
    if (main && !main.contains(document.activeElement)) {
      main.querySelector<HTMLElement>('[data-page-title]')?.focus({ preventScroll: true });
    }
  }, [key]);

  return (
    <>
      <SkipLink
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.querySelector<HTMLElement>('[data-page-title]')?.focus();
        }}
      >
        Skip the menu
      </SkipLink>
      <AppShell
        mainId="main"
        header={
          <>
            <a className="sp-home" href={addressOf()} aria-label="SoulPanel, overview">
              <Logo />
              <span>
                <strong>SoulPanel</strong>
                <span className="sp-server">{start?.server}</span>
              </span>
            </a>
            <div className="sp-header-tools">
              {canFind && (
                <Button
                  className="sp-search-button"
                  aria-haspopup="dialog"
                  onClick={() => search.current?.showModal()}
                >
                  <SearchIcon />
                  <span>Search settings</span>
                  <kbd>Ctrl K</kbd>
                </Button>
              )}
              <span className="sp-connection" data-online={online ? '' : undefined} role="status">
                <span className="sp-dot" aria-hidden="true" />
                <span>{online ? 'Connected' : 'No connection'}</span>
              </span>
              <SessionMenu
                start={start}
                onEnd={(way) =>
                  unsaved || way === 'forget' ? setEnding(way) : panel.connection.end()
                }
              />
            </div>
          </>
        }
        navigation={{
          label: 'Plugins',
          dirty: unsaved,
          items: start ? <Menu start={start} /> : null,
        }}
        footer={<SaveBar />}
      >
        {!online && (
          <div className="sp-offline" role="alert">
            <strong>The connection to your server is lost.</strong> You can go on typing. SoulPanel
            tries again by itself. If your server was restarted, type <code>/soulpanel</code> in the
            game and open the new link.
            {unsaved && kept && ' What you have typed is there again.'}
          </div>
        )}
        {place ? <PageScreen key={key} place={place} /> : <StartScreen />}
      </AppShell>
      <Search dialog={search} />
      <Toast
        fixed
        open={toast !== undefined}
        messageKey={toast?.id}
        onDismiss={() => panel.dismissToast()}
        action={
          toast?.undo && {
            label: 'Undo',
            onClick: () => {
              toast.undo?.();
              panel.dismissToast();
            },
          }
        }
      >
        {toast?.text ?? ''}
      </Toast>
      {ending && <EndDialog way={ending} onClose={() => setEnding(undefined)} />}
    </>
  );
}

function SessionMenu({
  start,
  onEnd,
}: {
  readonly start: Start | undefined;
  readonly onEnd: (way: Way) => void;
}) {
  const [mode, setShown] = useState<Mode>(chosenMode);
  return (
    <ActionMenu
      className="sp-session"
      label={start ? [start.person, start.role].filter(Boolean).join(' · ') : 'Session'}
      items={[
        {
          value: 'mode',
          label: 'Appearance',
          selectedValue: mode,
          options: [
            { value: 'system', label: 'Like the device' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ],
        },
        { value: 'end', label: 'End session', separatorBefore: true },
        { value: 'forget', label: 'Forget this browser …' },
      ]}
      onAction={(action) => {
        if (action === 'end' || action === 'forget') onEnd(action);
        else if (action === 'system' || action === 'light' || action === 'dark') {
          setMode(action);
          setShown(action);
        }
      }}
    />
  );
}

function EndDialog({ way, onClose }: { readonly way: Way; readonly onClose: () => void }) {
  const panel = usePanel();
  const entries = useEntries();
  const kept = usePart((state) => state.kept) && way !== 'forget';
  const isForget = way === 'forget';
  const them = entries.length === 1 ? 'it' : 'them';
  return (
    <Modal
      title={isForget ? 'Forget this browser?' : 'End the session?'}
      action={isForget ? 'Forget and end session' : 'End session'}
      danger
      back="Stay"
      onClose={onClose}
      onSubmit={() => {
        onClose();
        if (isForget) void panel.forget();
        else panel.connection.end();
      }}
    >
      {isForget && (
        <p>
          The session ends, and everything SoulPanel has kept in this browser is removed. The next
          link needs a code again.
        </p>
      )}
      {entries.length > 0 && (
        <p>
          {count(entries.length, { one: 'change is', many: 'changes are' })} not saved yet.{' '}
          {kept
            ? `This browser keeps ${them} sealed. With a new link you find ${them} again and can save.`
            : `You can still read and copy ${them} afterwards, but not save.`}
        </p>
      )}
    </Modal>
  );
}

const pageKey = ({ plugin, page }: Place) => `${plugin}\n${page}`;

function Menu({ start }: { readonly start: Start }) {
  const { place } = useRoute();
  // Its text only changes with the first change of a page, not with every key.
  const unsaved = usePart((state) =>
    [...new Set([...state.drafts.values()].map(({ place: at }) => pageKey(at)))].join('\t'),
  ).split('\t');
  const [filter, setFilter] = useState('');
  // Plugins without pages have nothing to lead to.
  const usable = start.plugins.filter(({ pages }) => pages.length);
  const many = usable.length > FEW;
  const words = filter.trim().toLowerCase();
  const plugins = usable.filter(({ title }) => title.toLowerCase().includes(words));
  const changed = (plugin: string, page?: string) =>
    unsaved.some((key) =>
      page === undefined ? key.startsWith(`${plugin}\n`) : key === pageKey({ plugin, page }),
    );

  return (
    <>
      <SidebarItem href={addressOf()} aria-current={place ? undefined : 'page'}>
        Overview
      </SidebarItem>
      {many && (
        <SearchField
          aria-label="Find a plugin"
          placeholder={`Find one of ${usable.length}`}
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
      )}
      {plugins.map(({ id, title, pages }) => (
        <Group
          key={id}
          title={title}
          dirty={changed(id)}
          open={!many || place?.plugin === id || (words !== '' && plugins.length <= 3)}
        >
          {() =>
            pages.map((page) => (
              <SidebarItem
                key={page.id}
                href={addressOf({ plugin: id, page: page.id })}
                aria-current={place?.plugin === id && place.page === page.id ? 'page' : undefined}
                count={page.count?.toLocaleString('en')}
              >
                {page.title}
                {changed(id, page.id) && <span className="sp-hidden">, not saved yet</span>}
              </SidebarItem>
            ))
          }
        </Group>
      ))}
      {plugins.length === 0 && (
        <p className="sp-help">{words ? 'No plugin has this name.' : 'No plugin has pages yet.'}</p>
      )}
    </>
  );
}

/** A plugin with its pages, which are only made once it is unfolded: there may be hundreds. */
function Group({
  title,
  dirty,
  open,
  children,
}: {
  readonly title: string;
  readonly dirty: boolean;
  readonly open: boolean;
  readonly children: () => ReactNode;
}) {
  const [unfolded, setUnfolded] = useState(open);
  return (
    <Disclosure
      className="sp-menu-group"
      summary={title}
      dirty={dirty}
      open={open}
      onToggle={(event) => setUnfolded(event.currentTarget.open)}
    >
      {(unfolded || open) && children()}
    </Disclosure>
  );
}
