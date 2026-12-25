import { Breadcrumbs } from '@slop2gether/react/breadcrumbs';
import { Button } from '@slop2gether/react/button';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { PageHeader } from '@slop2gether/react/page-header';
import { Skeleton } from '@slop2gether/react/skeleton';
import { TableOfContents } from '@slop2gether/react/table-of-contents';
import { type MouseEvent, useEffect, useState } from 'react';
import { BlockView } from '../blocks/register.tsx';
import { anchorOf } from '../fields/use-field.ts';
import { LockIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { type Loaded, usePanel, usePart } from '../panel.ts';
import type { PageAnswer, Place } from '../protocol.ts';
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

  useEffect(() => {
    // What is known is shown at once and asked for again.
    void panel.load(place);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page is made anew for each place
  }, [panel]);

  useEffect(() => {
    if (ready && at) focusField(anchorOf(place, at));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page is made anew for each place
  }, [ready, at]);

  const title = place.object ?? info?.title ?? place.page;
  const known = page?.state === 'ready' ? page.answer.description : undefined;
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
            page.answer.can.includes('remove') && <Remove place={place} title={name} />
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
          heading={`${name} was deleted`}
          description="It is not on your server any more. What you had typed here is still in the list of changes, to read and copy."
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
  answer: { description, can },
  place,
  title,
}: {
  readonly answer: PageAnswer;
  readonly place: Place;
  readonly title: string;
}) {
  const { blocks, aside } = description;
  const where = { place, home: place, where: title };
  const missing = [...blocks, ...(aside ?? [])]
    .flatMap((block) => ('fields' in block ? block.fields : []))
    .find((field) => 'missing' in field)?.missing;
  const main = (
    <div className="sp-blocks">
      {blocks.map((block) => (
        <BlockView key={block.id} block={block} can={can} {...where} />
      ))}
    </div>
  );
  const sections = blocks.filter((block) => block.kind === 'section');
  return (
    <>
      {!can.includes('edit') && (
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
      {aside ? (
        <div className="sp-columns">
          {main}
          <aside className="sp-blocks">
            {aside.map((block) => (
              <BlockView key={block.id} block={block} can={can} {...where} />
            ))}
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

/** The shape of a page that is still on its way. It appears only if that takes a moment. */
function Shape() {
  return (
    <div className="sp-shape" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <div key={n}>
          <Skeleton />
          <Skeleton />
        </div>
      ))}
    </div>
  );
}

function Remove({ place, title }: { readonly place: Place; readonly title: string }) {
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
            panel.connection.remove(place).then(
              () => {
                panel.forget(place);
                go(addressOf({ plugin: place.plugin, page: place.page }));
                panel.toast(`${title} was deleted`);
              },
              (error: unknown) => setProblem(error instanceof Error ? error.message : 'No answer.'),
            );
          }}
        >
          <p>
            The place is not protected any more, at once. Blocks stay as they are.
            {unsaved > 0 &&
              ` Your ${count(unsaved, { one: 'unsaved change', many: 'unsaved changes' })} to it ${unsaved === 1 ? 'goes' : 'go'} with it.`}
          </p>
          {problem && <p className="sp-problem">{problem}</p>}
        </Modal>
      )}
    </>
  );
}
