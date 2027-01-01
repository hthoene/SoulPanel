import { Breadcrumbs } from '@slop2gether/react/breadcrumbs';
import { Button } from '@slop2gether/react/button';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { PageHeader } from '@slop2gether/react/page-header';
import { TableOfContents } from '@slop2gether/react/table-of-contents';
import {
  type ComponentProps,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { Shape } from '../blocks/shape.tsx';
import { FieldRows, inRuns } from '../blocks/field-rows.tsx';
import { Items } from '../blocks/item.tsx';
import { fetched } from '../fetched.ts';
import { missingFor } from '../fields/register.ts';
import { anchorOf } from '../fields/use-field.ts';
import { LockIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { sectionId } from '../parts/section-id.ts';
import { fieldsOf, type Loaded, usePanel, usePart } from '../panel.ts';
import { blockKinds } from '../blocks/register.ts';
import { type Block, isField, type PageAnswer, type Place } from '../protocol.ts';
import { addressOf, go, useRoute } from '../route.ts';
import { keyOf } from '../values.ts';
import { blocksIn, closedOn } from './closed.ts';
import { focusField } from './save-bar.tsx';
import { saying } from './saying.ts';
import { plural, rich, t } from '../text.ts';

/** One page of a plugin, or one object of it, drawn from its description. */
export function PageScreen({ place }: { readonly place: Place }) {
  const panel = usePanel();
  const page: Loaded | undefined = usePart((state) => state.pages[keyOf(place)]);
  const isRemoving = usePart((state) => state.removing === keyOf(place));
  const plugin = usePart((state) => state.start?.plugins.find(({ id }) => id === place.plugin));
  const info = plugin?.pages.find(({ id }) => id === place.page);
  const { query } = useRoute();
  const at = query.get('at');
  const answer = page?.state === 'ready' ? page.answer : undefined;
  const ready = useDrawable(answer, place);

  useEffect(
    // What is known is shown at once and asked for again.
    () => panel.visit(place),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page is made anew for each place
    [panel],
  );

  useEffect(() => {
    if (ready && at) focusField(anchorOf(place, at));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page is made anew for each place
  }, [ready, at]);

  const title = place.object ?? info?.title ?? place.page;
  const known = page?.state === 'ready' ? page.answer.head : undefined;
  const name = known?.title ?? title.split('/').at(-1) ?? title;
  useEffect(() => {
    document.title = `${name} · ${plugin?.title ?? ''} · SoulPanel`;
    return () => {
      document.title = 'SoulPanel';
    };
  }, [name, plugin?.title]);

  return (
    <>
      <div className="sp-page-head">
        {place.object !== undefined ? (
          <Breadcrumbs
            aria-label={t('Path')}
            parents={[
              {
                label: info?.title ?? place.page,
                href: addressOf({ plugin: place.plugin, page: place.page }),
              },
            ]}
            current={name}
          />
        ) : (
          <p className="sp-plugin-name">{plugin?.title ?? place.plugin}</p>
        )}
        <PageHeader
          heading={
            <span data-page-title="" tabIndex={-1}>
              {name}
            </span>
          }
          description={
            known?.help ?? (page?.state === 'loading' ? t('Asking your server …') : undefined)
          }
          actions={
            page?.state === 'ready' &&
            place.object !== undefined &&
            page.answer.can.has('remove') && (
              <Remove
                place={place}
                title={name}
                text={page.answer.page.object?.removal}
                isProposal={page.answer.proposes.has('remove')}
              />
            )
          }
        />
      </div>
      {(!page || page.state === 'loading' || (answer && !ready)) && <Shape />}
      {page?.state === 'error' && (
        <Notice variant="error" label={t('{name} could not be loaded', { name })}>
          <p>{page.text}</p>
          <Button onClick={() => void panel.load(place)}>{t('Try again')}</Button>
        </Notice>
      )}
      {page?.state === 'gone' && isRemoving && <p role="status">{t('Being deleted …')}</p>}
      {page?.state === 'gone' && !isRemoving && (
        <EmptyState
          heading={t('{name} is not there any more', { name })}
          description={t(
            'Somebody deleted it, or you may not see it any more. What you had typed here is still in the list of changes, to read and copy.',
          )}
          action={
            <Button
              variant="primary"
              onClick={() => go(addressOf({ plugin: place.plugin, page: place.page }))}
            >
              {info ? t('Back to {page}', { page: info.title }) : t('Back to the list')}
            </Button>
          }
        />
      )}
      {page?.state === 'ready' && ready && (
        <>
          {page.stale && (
            <Notice variant="warning" label={t('These values may be old')}>
              <p>{page.stale}</p>
              <Button onClick={() => void panel.load(place)}>{t('Try again')}</Button>
            </Notice>
          )}
          <Beside answer={page.answer} place={place}>
            <Content answer={page.answer} place={place} title={name} />
          </Beside>
        </>
      )}
    </>
  );
}

/** So long a page waits at most for the controls only some have. One more may be missing then. */
const CONTROLS_MS = 3000;

/** Whether the controls of its fields are here: one that came later would push down what is below it. */
function useDrawable(answer: PageAnswer | undefined, place: Place): boolean {
  const [isDrawn, setDrawn] = useState(false);
  const fields = answer && fieldsOf(answer, place);
  useEffect(() => {
    if (!fields || isDrawn) return;
    const all = Promise.all([...missingFor(fields.values())].map(({ load }) => fetched(load)));
    const timer = setTimeout(() => setDrawn(true), CONTROLS_MS);
    void all.then(() => setDrawn(true));
    return () => clearTimeout(timer);
  }, [fields, isDrawn]);
  return fields !== undefined && (isDrawn || missingFor(fields.values()).size === 0);
}

/** The list stays beside the object that was chosen in it, where there is room for both. */
function Beside({
  answer: { page, can },
  place,
  children,
}: {
  readonly answer: PageAnswer;
  readonly place: Place;
  readonly children: ReactNode;
}) {
  const block =
    place.object === undefined
      ? undefined
      : page.items.find((item) => !isField(item) && item.kind === 'master-detail');
  const isWide = useWide();
  if (!block || isField(block) || !isWide) return children;
  return (
    <div className="sp-master">
      <nav aria-label={block.title || t('All of them')}>
        <List block={block} place={place} can={can} />
      </nav>
      <div className="sp-blocks">{children}</div>
    </div>
  );
}

function List({
  block,
  place: { plugin, page },
  can,
}: {
  readonly block: Block;
  readonly place: Place;
  readonly can: PageAnswer['can'];
}) {
  const panel = usePanel();
  const place = useMemo(() => ({ plugin, page }), [plugin, page]);
  const narrow = useMemo(() => ({ ...block, look: 'list' }), [block]);
  useEffect(() => panel.visit(place), [panel, place]);
  const Draw = blockKinds.get(block.kind)?.Draw;
  return Draw && <Draw block={narrow} place={place} home={place} where="" can={can} />;
}

const WIDE = matchMedia('(width >= 72rem)');
const onWide = (tell: () => void) => {
  WIDE.addEventListener('change', tell);
  return () => WIDE.removeEventListener('change', tell);
};
const useWide = () => useSyncExternalStore(onWide, () => WIDE.matches);

function Content({
  answer,
  place,
  title,
}: {
  readonly answer: PageAnswer;
  readonly place: Place;
  readonly title: string;
}) {
  const { page, can, proposes } = answer;
  const { items, aside } = place.object === undefined ? page : (page.object ?? page);
  const parts = { can, place, home: place, where: title };
  const { query } = useRoute();
  const doing = query.get('do');
  const full =
    doing === null ? undefined : blocksIn([...items, ...aside]).find(({ id }) => id === doing);
  const kind = full && blockKinds.get(full.kind);
  const closed = closedOn(answer, place);
  if (full && kind?.Full) {
    return (
      <Suspense fallback={<Shape />}>
        <kind.Full {...parts} block={full} />
      </Suspense>
    );
  }
  const main = (
    <div className="sp-blocks">
      <Blocks items={items} {...parts} />
    </div>
  );
  const sections = items.flatMap((item) =>
    !isField(item) && item.kind === 'section' ? [item] : [],
  );
  return (
    <>
      {closed && (
        <p className="sp-look-only">
          <LockIcon />
          <span>
            {closed.what === 'all'
              ? t('You may look, but not change anything here.')
              : t('You may not change the values here.')}
            {closed.missing && (
              <>
                {' '}
                {rich(
                  'Missing right: <code>{right}</code>',
                  { code: (inner) => <code>{inner}</code> },
                  { right: closed.missing },
                )}
              </>
            )}
          </span>
        </p>
      )}
      {proposes.has('change') && (
        <p className="sp-look-only">
          <span>{t('What you change here is proposed. Somebody else decides about it.')}</span>
        </p>
      )}
      {items.length === 0 && (
        <p className="sp-help">{t('There is nothing to set up on this page.')}</p>
      )}
      {aside.length > 0 ? (
        <div className="sp-columns">
          {main}
          <aside className="sp-blocks">
            <Blocks items={aside} {...parts} />
          </aside>
        </div>
      ) : sections.length > 2 || sections.some((one) => entryOf(one).items) ? (
        <TableOfContents
          className="sp-contents"
          // The address holds the page.
          onNavigate={(_, event) => event.preventDefault()}
          items={sections.map(entryOf)}
        >
          {main}
        </TableOfContents>
      ) : (
        main
      )}
    </>
  );
}

/** Fields in no section stand together in a card without a title. */
function Blocks({ items, ...parts }: ComponentProps<typeof Items>) {
  return inRuns(items).map((run, index) =>
    run[0] && isField(run[0]) ? (
      <div key={index} className="s2g-card sp-section sp-untitled">
        <FieldRows fields={run.filter(isField)} {...parts} />
      </div>
    ) : (
      <Items key={index} items={run} {...parts} />
    ),
  );
}

const linkTo = (block: Block) => ({
  href: `#${sectionId(block)}` as const,
  label: block.title,
});
/** Headings that stand above others have these below them. */
const entryOf = (block: Block) => {
  const inside = blockKinds.get(block.kind)?.items?.(block) ?? [];
  const below = inside.flatMap((item) => (isField(item) ? [] : [item]));
  const isChapter = inside.length > 0 && below.length === inside.length && below.every(isSection);
  return { ...linkTo(block), ...(isChapter && { items: below.map(linkTo) }) };
};
const isSection = ({ kind }: Block) => kind === 'section';

/** Also those in others. */
function Remove({
  place,
  title,
  text = t('It is deleted at once.'),
  isProposal,
}: {
  readonly place: Place;
  readonly title: string;
  readonly text: string | undefined;
  readonly isProposal: boolean;
}) {
  const panel = usePanel();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const step = usePart((state) => (state.removing === keyOf(place) ? state.saving : undefined));
  const isBusy = step !== undefined;
  const unsaved = usePart(
    (state) => [...state.drafts.keys()].filter((key) => key.startsWith(`${keyOf(place)}\n`)).length,
  );
  return (
    <>
      <Button onClick={() => setAsking(true)}>
        {isProposal ? t('Propose to delete …') : t('Delete …')}
      </Button>
      {asking && (
        <Modal
          title={
            isProposal
              ? t('Propose to delete {title}?', { title })
              : t('Delete {title}?', { title })
          }
          action={
            isBusy
              ? isProposal
                ? t('Being proposed …')
                : t('Being deleted …')
              : isProposal
                ? t('Propose it')
                : t('Delete {title}', { title })
          }
          danger
          onClose={() => setAsking(false)}
          onSubmit={() => {
            if (isBusy) return;
            setProblem(undefined);
            void panel.remove(place).then(({ problem: reason, isProposed }) => {
              setProblem(reason);
              if (reason !== undefined) return;
              if (isProposed) {
                setAsking(false);
                panel.toast(t('Proposed. Somebody else decides about it.'));
                return;
              }
              go(addressOf({ plugin: place.plugin, page: place.page }));
              panel.toast(t('{title} was deleted', { title }));
            });
          }}
        >
          <p>
            {isProposal ? t('It stays until somebody who may do so agrees.') : text}
            {!isProposal &&
              unsaved > 0 &&
              ` ${plural(unsaved, 'Your unsaved change to it goes with it.', 'Your {n} unsaved changes to it go with it.')}`}
          </p>
          <div role="status">
            {step && <p className="sp-remark">{saying(step, (plugin) => panel.title(plugin))}</p>}
            {problem && <p className="sp-problem">{problem}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}
