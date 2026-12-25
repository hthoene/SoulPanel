import { Breadcrumbs } from '@slop2gether/react/breadcrumbs';
import { Button } from '@slop2gether/react/button';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { PageHeader } from '@slop2gether/react/page-header';
import { TableOfContents } from '@slop2gether/react/table-of-contents';
import { type MouseEvent, useEffect, useState } from 'react';
import { Shape } from '../blocks/shape.tsx';
import { Items } from '../blocks/item.tsx';
import { anchorOf } from '../fields/use-field.ts';
import { LockIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { fieldsOf, type Loaded, usePanel, usePart } from '../panel.ts';
import { isField, type PageAnswer, type Place } from '../protocol.ts';
import { addressOf, go, useRoute } from '../route.ts';
import { count, keyOf } from '../values.ts';
import { focusField } from './save-bar.tsx';

/** One page of a plugin, or one object of it, drawn from its description. */
export function PageScreen({ place }: { readonly place: Place }) {
  const panel = usePanel();
  const page: Loaded | undefined = usePart((state) => state.pages[keyOf(place)]);
  const plugin = usePart((state) => state.start?.plugins.find(({ id }) => id === place.plugin));
  const info = plugin?.pages.find(({ id }) => id === place.page);
  const { query } = useRoute();
  const at = query.get('at');
  const ready = page?.state === 'ready';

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
  const known =
    page?.state === 'ready'
      ? place.object === undefined
        ? page.answer.page
        : page.answer.head
      : undefined;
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
            aria-label="Path"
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
            known?.help ?? (page?.state === 'loading' ? 'Asking your server …' : undefined)
          }
          actions={
            page?.state === 'ready' &&
            place.object !== undefined &&
            page.answer.can.has('remove') && (
              <Remove place={place} title={name} text={page.answer.page.object?.removal} />
            )
          }
        />
      </div>
      {(!page || page.state === 'loading') && <Shape />}
      {page?.state === 'error' && (
        <Notice variant="error" label={`${name} could not be loaded`}>
          <p>{page.text}</p>
          <Button onClick={() => void panel.load(place)}>Try again</Button>
        </Notice>
      )}
      {page?.state === 'gone' && (
        <EmptyState
          heading={`${name} is not there any more`}
          description="Somebody deleted it, or you may not see it any more. What you had typed here is still in the list of changes, to read and copy."
          action={
            <Button
              variant="primary"
              onClick={() => go(addressOf({ plugin: place.plugin, page: place.page }))}
            >
              Back to {info?.title ?? 'the list'}
            </Button>
          }
        />
      )}
      {page?.state === 'ready' && (
        <>
          {page.stale && (
            <Notice variant="warning" label="These values may be old">
              <p>{page.stale}</p>
              <Button onClick={() => void panel.load(place)}>Try again</Button>
            </Notice>
          )}
          <Content answer={page.answer} place={place} title={name} />
        </>
      )}
    </>
  );
}

/** Follows links inside the page without touching its address. */
function jump(event: MouseEvent<HTMLElement>) {
  const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
  const id = link?.getAttribute('href')?.slice(1);
  if (!id || id.startsWith('/')) return;
  event.preventDefault();
  document.getElementById(id)?.scrollIntoView({ block: 'start' });
}

function Content({
  answer,
  place,
  title,
}: {
  readonly answer: PageAnswer;
  readonly place: Place;
  readonly title: string;
}) {
  const { page, can } = answer;
  const { items, aside } = place.object === undefined ? page : (page.object ?? page);
  const parts = { can, place, home: place, where: title };
  const missing = [...fieldsOf(answer, place).values()].find((field) => field.missing)?.missing;
  const main = (
    <div className="sp-blocks">
      <Items items={items} {...parts} />
    </div>
  );
  const sections = items.flatMap((item) =>
    !isField(item) && item.kind === 'section' ? [item] : [],
  );
  return (
    <>
      {!can.has('edit') && (
        <p className="sp-look-only">
          <LockIcon />
          <span>
            You may look, but not change anything here.
            {missing && (
              <>
                {' '}
                Missing right: <code>{missing}</code>
              </>
            )}
          </span>
        </p>
      )}
      {items.length === 0 && <p className="sp-help">There is nothing to set up on this page.</p>}
      {aside.length > 0 ? (
        <div className="sp-columns">
          {main}
          <aside className="sp-blocks">
            <Items items={aside} {...parts} />
          </aside>
        </div>
      ) : sections.length > 2 ? (
        <TableOfContents
          className="sp-contents"
          onClickCapture={jump}
          items={sections.map(({ id, title: text }) => ({ href: `#${id}` as const, label: text }))}
        >
          {main}
        </TableOfContents>
      ) : (
        main
      )}
    </>
  );
}

function Remove({
  place,
  title,
  text = 'It is deleted at once.',
}: {
  readonly place: Place;
  readonly title: string;
  readonly text: string | undefined;
}) {
  const panel = usePanel();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const unsaved = usePart(
    (state) => [...state.drafts.keys()].filter((key) => key.startsWith(`${keyOf(place)}\n`)).length,
  );
  return (
    <>
      <Button onClick={() => setAsking(true)}>Delete …</Button>
      {asking && (
        <Modal
          title={`Delete ${title}?`}
          action={`Delete ${title}`}
          danger
          onClose={() => setAsking(false)}
          onSubmit={() => {
            void panel.remove(place).then((reason) => {
              setProblem(reason);
              if (reason !== undefined) return;
              go(addressOf({ plugin: place.plugin, page: place.page }));
              panel.toast(`${title} was deleted`);
            });
          }}
        >
          <p>
            {text}
            {unsaved > 0 &&
              ` Your ${count(unsaved, { one: 'unsaved change', many: 'unsaved changes' })} to it ${unsaved === 1 ? 'goes' : 'go'} with it.`}
          </p>
          {problem && <p className="sp-problem">{problem}</p>}
        </Modal>
      )}
    </>
  );
}
