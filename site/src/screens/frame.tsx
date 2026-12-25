import { ActionMenu } from '@slop2gether/react/action-menu';
import { AppShell } from '@slop2gether/react/app-shell';
import { Button } from '@slop2gether/react/button';
import { Disclosure } from '@slop2gether/react/disclosure';
import { SearchField } from '@slop2gether/react/search-field';
import { SidebarItem } from '@slop2gether/react/sidebar-item';
import { SkipLink } from '@slop2gether/react/skip-link';
import { Toast } from '@slop2gether/react/toast';
import { useEffect, useRef, useState } from 'react';
import { Logo, SearchIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { chosenMode, type Mode, setMode } from '../parts/mode.ts';
import { useEntries, usePanel, usePart } from '../panel.ts';
import type { Start } from '../protocol.ts';
import { addressOf, useRoute } from '../route.ts';
import { count, keyOf } from '../values.ts';
import { PageScreen } from './page.tsx';
import { SaveBar } from './save-bar.tsx';
import { Search } from './search.tsx';
import { StartScreen } from './start.tsx';

/** With more plugins than this only the one at hand is unfolded, and a filter helps. */
const FEW = 6;

export function Frame() {
  const panel = usePanel();
  const start = usePart((state) => state.start);
  const online = usePart((state) => state.online);
  const toast = usePart((state) => state.toast);
  const unsaved = usePart((state) => state.drafts.size > 0);
  const { place } = useRoute();
  const search = useRef<HTMLDialogElement>(null);
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (!document.querySelector('dialog[open]')) search.current?.showModal();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, []);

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
              <Button
                className="sp-search-button"
                aria-haspopup="dialog"
                onClick={() => search.current?.showModal()}
              >
                <SearchIcon />
                <span>Search settings</span>
                <kbd>Ctrl K</kbd>
              </Button>
              <span className="sp-connection" data-online={online ? '' : undefined} role="status">
                <span className="sp-dot" aria-hidden="true" />
                <span>{online ? 'Connected' : 'No connection'}</span>
              </span>
              <SessionMenu
                start={start}
                onEnd={() => (unsaved ? setEnding(true) : panel.connection.end())}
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
            tries again by itself.
          </div>
        )}
        {place ? <PageScreen key={key} place={place} /> : <StartScreen />}
      </AppShell>
      <Search dialog={search} />
      <div className="sp-toast">
        <Toast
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
      </div>
      {ending && <EndDialog onClose={() => setEnding(false)} />}
    </>
  );
}

function SessionMenu({
  start,
  onEnd,
}: {
  readonly start: Start | undefined;
  readonly onEnd: () => void;
}) {
  const [mode, setShown] = useState<Mode>(chosenMode);
  return (
    <ActionMenu
      className="sp-session"
      label={start ? `${start.person} · ${start.role}` : 'Session'}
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
      ]}
      onAction={(action) => {
        if (action === 'end') onEnd();
        else if (action === 'system' || action === 'light' || action === 'dark') {
          setMode(action);
          setShown(action);
        }
      }}
    />
  );
}

function EndDialog({ onClose }: { readonly onClose: () => void }) {
  const { connection } = usePanel();
  const entries = useEntries();
  return (
    <Modal
      title="End the session?"
      action="End session"
      danger
      back="Stay"
      onClose={onClose}
      onSubmit={() => {
        onClose();
        connection.end();
      }}
    >
      <p>
        {count(entries.length, { one: 'change is', many: 'changes are' })} not saved yet. You can
        still read and copy {entries.length === 1 ? 'it' : 'them'} afterwards, but not save.
      </p>
    </Modal>
  );
}

function Menu({ start }: { readonly start: Start }) {
  const { place } = useRoute();
  const entries = useEntries();
  const [filter, setFilter] = useState('');
  const many = start.plugins.length > FEW;
  const words = filter.trim().toLowerCase();
  const plugins = start.plugins.filter(({ title }) => title.toLowerCase().includes(words));
  const changed = (plugin: string, page?: string) =>
    entries.some(
      ({ draft }) =>
        draft.place.plugin === plugin && (page ?? draft.place.page) === draft.place.page,
    );

  return (
    <>
      <SidebarItem href={addressOf()} aria-current={place ? undefined : 'page'}>
        Overview
      </SidebarItem>
      {many && (
        <SearchField
          aria-label="Find a plugin"
          placeholder={`Find one of ${start.plugins.length}`}
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
      )}
      {plugins.map(({ id, title, pages }) => (
        <Disclosure
          key={id}
          className="sp-menu-group"
          summary={title}
          dirty={changed(id)}
          open={!many || place?.plugin === id || (words !== '' && plugins.length <= 3)}
        >
          {pages.map((page) => (
            <SidebarItem
              key={page.id}
              href={addressOf({ plugin: id, page: page.id })}
              aria-current={place?.plugin === id && place.page === page.id ? 'page' : undefined}
              count={page.count?.toLocaleString('en')}
            >
              {page.title}
              {changed(id, page.id) && <span className="sp-hidden">, not saved yet</span>}
            </SidebarItem>
          ))}
        </Disclosure>
      ))}
      {plugins.length === 0 && <p className="sp-help">No plugin has this name.</p>}
    </>
  );
}
