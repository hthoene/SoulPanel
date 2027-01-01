import { ActionMenu } from '@slop2gether/react/action-menu';
import { AppShell } from '@slop2gether/react/app-shell';
import { Button } from '@slop2gether/react/button';
import { Disclosure } from '@slop2gether/react/disclosure';
import { SearchField } from '@slop2gether/react/search-field';
import { SidebarItem } from '@slop2gether/react/sidebar-item';
import { SkipLink } from '@slop2gether/react/skip-link';
import { Toast } from '@slop2gether/react/toast';
import { createElement, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Shape } from '../blocks/shape.tsx';
import { dress } from '../fetched.ts';
import { separate, useSeparate } from '../separate.ts';
import { Logo, SearchIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { Boundary } from '../parts/boundary.tsx';
import { chosenMode, type Mode, setMode } from '../parts/mode.ts';
import { useEntries, usePanel, usePart } from '../panel.ts';
import type { Place, Start } from '../protocol.ts';
import { addressOf, type Own, ownAddress, useRoute } from '../route.ts';
import { keyOf } from '../values.ts';
import { OWN_TITLES, ownPages } from './own-pages.ts';
import { PageScreen } from './page-late.ts';
import { SaveBar } from './save-bar.tsx';
import { Search } from './search.tsx';
import { StartScreen } from './start.tsx';
import { choose, offered } from '../language.tsx';
import { locale, number, plural, rich, t } from '../text.ts';

/** How a session ends: `forget` also removes everything this browser has kept. */
type Way = 'end' | 'forget';

const ownScreen = separate(async () => {
  const [file] = await Promise.all([import('./own.tsx'), dress('more')]);
  return file.default;
});

function OwnScreen({ own }: { readonly own: Own }) {
  const View = useSeparate(ownScreen);
  return View ? createElement(View, { own }) : <Shape />;
}

/** With more plugins than this only the one at hand is unfolded, and a filter helps. */
const FEW = 6;

/** So long the line about the game server waits for the rest of a page. */
const WHOSE_MS = 2000;

/** Whose page this is, against deceit. */
function Whose({ server }: { readonly server: string }) {
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), WHOSE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p className="sp-whose" data-late={isLate ? '' : undefined}>
      {t(
        'Never type the password of an account here. This website only passes on what the game server “{server}” sends.',
        { server },
      )}
    </p>
  );
}

export function Frame() {
  const panel = usePanel();
  const start = usePart((state) => state.start);
  const online = usePart((state) => state.online);
  const toast = usePart((state) => state.toast);
  const unsaved = usePart((state) => state.drafts.size > 0);
  const kept = usePart((state) => state.kept);
  const { place, own } = useRoute();
  const search = useRef<HTMLDialogElement>(null);
  const [ending, setEnding] = useState<Way>();
  // The server has some seconds to say that it is over.
  const [isEnding, setIsEnding] = useState(false);
  const end = (way: Way) => {
    setIsEnding(true);
    if (way === 'forget') void panel.forget();
    else panel.connection.end();
  };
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

  const key = place ? keyOf(place) : (own ?? '');
  // Before the page goes to the field its address names.
  useLayoutEffect(() => {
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
        {t('Skip the menu')}
      </SkipLink>
      <AppShell
        mainId="main"
        header={
          <>
            <a className="sp-home" href={addressOf()} aria-label={t('SoulPanel, overview')}>
              <Logo />
              <span>
                <strong>SoulPanel</strong>
                <span className="sp-server">{start?.server}</span>
              </span>
            </a>
            {/* The name of the person decides where they stand. */}
            <div className="sp-header-tools" data-waits={start ? undefined : ''}>
              {canFind && (
                <Button
                  className="sp-search-button"
                  aria-haspopup="dialog"
                  onClick={() => search.current?.showModal()}
                >
                  <SearchIcon />
                  <span>{t('Search settings')}</span>
                  <kbd>Ctrl K</kbd>
                </Button>
              )}
              <span className="sp-connection" data-online={online ? '' : undefined} role="status">
                <span className="sp-dot" aria-hidden="true" />
                <span>{online ? t('Connected') : t('No connection')}</span>
              </span>
              {isEnding ? (
                <Button disabled>{t('Ending …')}</Button>
              ) : (
                <SessionMenu
                  start={start}
                  onEnd={(way) => (unsaved || way === 'forget' ? setEnding(way) : end(way))}
                />
              )}
            </div>
          </>
        }
        navigation={{
          label: t('Plugins'),
          dirty: unsaved,
          items: start ? <Menu start={start} /> : null,
        }}
        footer={<SaveBar />}
      >
        {!online && (
          <div className="sp-offline" role="alert">
            <strong>{t('The connection to your server is lost.')}</strong>{' '}
            {rich(
              'You can go on typing. SoulPanel tries again by itself, also after a restart of your server. If that takes longer than ten minutes, type <code>/soulpanel</code> in the game and open the new link.',
              { code: (inner) => <code>{inner}</code> },
            )}{' '}
            {unsaved && kept && <> {t('What you have typed is there again.')}</>}
          </div>
        )}
        <Boundary key={key}>
          {place ? <PageScreen place={place} /> : own ? <OwnScreen own={own} /> : <StartScreen />}
        </Boundary>
        {start && <Whose key={`whose ${key}`} server={start.server} />}
      </AppShell>
      <Search dialog={search} />
      <Toast
        fixed
        open={toast !== undefined}
        messageKey={toast?.id}
        onDismiss={() => panel.dismissToast()}
        action={
          toast?.undo && {
            label: t('Undo'),
            onClick: () => {
              toast.undo?.();
              panel.dismissToast();
            },
          }
        }
      >
        {toast?.text ?? ''}
      </Toast>
      {ending && <EndDialog way={ending} onEnd={end} onClose={() => setEnding(undefined)} />}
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
  const languages = offered();
  return (
    <ActionMenu
      className="sp-session"
      label={start ? [start.person, start.role].filter(Boolean).join(' · ') : t('Session')}
      items={[
        {
          value: 'mode',
          label: t('Appearance'),
          selectedValue: mode,
          options: [
            { value: 'system', label: t('Like the device') },
            { value: 'light', label: t('Light') },
            { value: 'dark', label: t('Dark') },
          ],
        },
        ...(languages.length > 1
          ? [
              {
                value: 'language',
                label: t('Language'),
                selectedValue: `in:${locale()}`,
                options: languages.map(([value, label]) => ({ value: `in:${value}`, label })),
              },
            ]
          : []),
        { value: 'end', label: t('End session'), separatorBefore: true },
        { value: 'forget', label: t('Forget this browser …') },
      ]}
      onAction={(action) => {
        if (action.startsWith('in:')) choose(action.slice(3));
        else if (action === 'end' || action === 'forget') onEnd(action);
        else if (action === 'system' || action === 'light' || action === 'dark') {
          setMode(action);
          setShown(action);
        }
      }}
    />
  );
}

function EndDialog({
  way,
  onEnd,
  onClose,
}: {
  readonly way: Way;
  readonly onEnd: (way: Way) => void;
  readonly onClose: () => void;
}) {
  const entries = useEntries();
  const kept = usePart((state) => state.kept) && way !== 'forget';
  const isForget = way === 'forget';

  return (
    <Modal
      title={isForget ? t('Forget this browser?') : t('End the session?')}
      action={isForget ? t('Forget and end session') : t('End session')}
      danger
      back={t('Stay')}
      onClose={onClose}
      onSubmit={() => {
        onClose();
        onEnd(way);
      }}
    >
      {isForget && (
        <p>
          {t(
            'The session ends, and everything SoulPanel has kept in this browser is removed. The next link needs a code again.',
          )}
        </p>
      )}
      {entries.length > 0 && (
        <p>
          {plural(entries.length, '{n} change is not saved yet.', '{n} changes are not saved yet.')}{' '}
          {kept
            ? plural(
                entries.length,
                'This browser keeps it sealed. With a new link you find it again and can save.',
                'This browser keeps them sealed. With a new link you find them again and can save.',
              )
            : plural(
                entries.length,
                'You can still read and copy it afterwards, but not save.',
                'You can still read and copy them afterwards, but not save.',
              )}
        </p>
      )}
    </Modal>
  );
}

const pageKey = ({ plugin, page }: Place) => `${plugin}\n${page}`;

function Menu({ start }: { readonly start: Start }) {
  const { place, own } = useRoute();
  const toDecide = usePart((state) => state.toDecide);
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
      <SidebarItem href={addressOf()} aria-current={place || own ? undefined : 'page'}>
        {t('Overview')}
      </SidebarItem>
      {ownPages(usePanel()).map((one) => (
        <SidebarItem
          key={one}
          href={ownAddress(one)}
          aria-current={own === one ? 'page' : undefined}
          count={one === 'proposals' && toDecide ? number(toDecide) : undefined}
        >
          {t(OWN_TITLES[one])}
        </SidebarItem>
      ))}
      {many && (
        <SearchField
          aria-label={t('Find a plugin')}
          placeholder={t('Find one of {n}', { n: usable.length })}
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
                count={page.count === undefined ? undefined : number(page.count)}
              >
                {page.title}
                {changed(id, page.id) && <span className="sp-hidden">{t(', not saved yet')}</span>}
              </SidebarItem>
            ))
          }
        </Group>
      ))}
      {plugins.length === 0 && (
        <p className="sp-help">
          {words ? t('No plugin has this name.') : t('No plugin has pages yet.')}
        </p>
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
