import { Button } from '@slop2gether/react/button';
import { Combobox } from '@slop2gether/react/combobox';
import { EmptyState } from '@slop2gether/react/empty-state';
import { FormField } from '@slop2gether/react/form-field';
import { Notice } from '@slop2gether/react/notice';
import { TextLink } from '@slop2gether/react/text-link';
import { TreeView, type TreeViewItem } from '@slop2gether/react/tree-view';
import { useEffect, useMemo, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { fieldsOf, usePanel, usePart } from '../panel.ts';
import type { Row, Value } from '../protocol.ts';
import { UNKNOWN } from '../protocol.ts';
import { addressOf } from '../route.ts';
import { t } from '../text.ts';
import { keyOf } from '../values.ts';
import type { BlockProps } from './kind.ts';
import { Shape } from './shape.tsx';
import type { TreeBlock } from './tree.ts';

const AT_ONCE = 100;
const MOST = 500;

/** All objects below each other. Moving one is a change like any other. */
export default function Tree({ block, place, can }: BlockProps<TreeBlock>) {
  const panel = usePanel();
  const { connection } = panel;
  const { parent, noun } = block;
  const [rows, setRows] = useState<readonly Row[]>();
  const [isCut, setCut] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<string>();

  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const all: Row[] = [];
      for (let page = 1; all.length < MOST; page++) {
        const query = { search: '', where: {}, sort: [], page, size: AT_ONCE };
        const next = await connection.list(place, block.id, query, abort.signal);
        all.push(...next.rows);
        if (!next.more || !next.rows.length) return { all, cut: false };
      }
      return { all, cut: true };
    };
    load().then(
      ({ all, cut }) => {
        if (abort.signal.aborted) return;
        panel.takeRows(place, all);
        setRows(all);
        setCut(cut);
        setProblem(undefined);
      },
      (reason: unknown) => {
        if (reason instanceof NoAnswer && !abort.signal.aborted) setProblem(reason.message);
      },
    );
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page is made anew for each place
  }, [connection, block.id, attempt]);

  useEffect(
    () =>
      connection.listen((news) => {
        if (news.kind !== 'rows' && news.kind !== 'gone') return;
        const { plugin, page } = news.place;
        if (plugin === place.plugin && page === place.page) setAttempt((before) => before + 1);
      }),
    [connection, place],
  );

  // Where each one is, with what was moved and not saved yet. A text stays the same if nothing is.
  const parents = usePart(() =>
    JSON.stringify(
      (rows ?? []).map(({ id }) => above(panel.valueOf({ ...place, object: id }, parent))),
    ),
  );
  const { items, children } = useMemo(
    () => grow(rows ?? [], JSON.parse(parents) as readonly (string | null)[]),
    [rows, parents],
  );
  const field = usePart((state) => {
    const page = state.pages[keyOf(place)];
    return page?.state === 'ready'
      ? fieldsOf(page.answer, { ...place, object: '' }).get(parent)
      : undefined;
  });
  const row = rows?.find(({ id }) => id === chosen);
  const isOpen =
    field !== undefined &&
    can.has('change') &&
    field.missing === undefined &&
    field.mark !== 'locked' &&
    (row?.cells.get(parent)?.version ?? UNKNOWN) !== UNKNOWN;

  function move(to: string | null) {
    if (!field || !row || !rows) return;
    const { id, title } = row;
    const name = rows.find((one) => one.id === to)?.title;
    panel.changeAll(
      [
        {
          place: { ...place, object: id },
          home: place,
          where: title,
          field,
          value: to,
          ...(to !== null && name !== undefined && { names: new Map([[to, name]]) }),
        },
      ],
      name === undefined
        ? t('{title} stands at the top, not saved yet', { title })
        : t('{title} stands below {name}, not saved yet', { title, name }),
    );
  }

  if (problem !== undefined && !rows) {
    return (
      <Notice variant="error" label={t('No answer')}>
        <p>{problem}</p>
        <Button onClick={() => setAttempt(attempt + 1)}>{t('Try again')}</Button>
      </Notice>
    );
  }
  if (!rows) return <Shape />;
  if (!rows.length) {
    return (
      <EmptyState
        heading={t('No {many} yet', { many: noun.many })}
        description={block.empty ?? t('What is made in the game appears here.')}
      />
    );
  }
  // What would make a circle is not offered.
  const below = new Set<string>();
  const collect = (id: string) => {
    below.add(id);
    children.get(id)?.forEach(collect);
  };
  if (row) collect(row.id);
  const targets = rows
    .filter(({ id }) => !below.has(id))
    .map(({ id, title }) => ({ value: id, label: title }));
  const now = row && above(panel.valueOf({ ...place, object: row.id }, parent));
  return (
    <div id={block.id} className="sp-tree">
      <TreeView
        aria-label={noun.many}
        items={items}
        searchLabel={t('Search {many}', { many: noun.many })}
        expansionControls
        defaultExpandedIds={[...children.keys()]}
        selectedId={chosen ?? null}
        onSelectionChange={({ id }) => setChosen(id)}
      />
      {isCut && <p className="sp-help">{t('Only the first {n} are shown here.', { n: MOST })}</p>}
      <div className="s2g-card sp-tile" role="group" aria-label={row?.title ?? t('Chosen')}>
        {row ? (
          <>
            <p>
              <TextLink href={addressOf({ ...place, object: row.id })}>
                {t('Open {title}', { title: row.title })}
              </TextLink>
            </p>
            {isOpen && (
              <>
                <FormField label={field.title}>
                  <Combobox
                    options={targets}
                    value={now ?? ''}
                    placeholder={t('Stands at the top')}
                    emptyMessage={t('No {one} fits', { one: noun.one })}
                    onValueChange={(to) => move(to || null)}
                  />
                </FormField>
                {typeof now === 'string' && (
                  <Button onClick={() => move(null)}>{t('Move to the top')}</Button>
                )}
              </>
            )}
          </>
        ) : (
          <p className="sp-help">
            {can.has('change') ? t('Choose one to open or move it.') : t('Choose one to open it.')}
          </p>
        )}
      </div>
    </div>
  );
}

const above = (value: Value): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** What names nobody that is here, or stands in a circle, stands at the top. */
function grow(rows: readonly Row[], parents: readonly (string | null)[]) {
  const titles = new Map(rows.map(({ id, title }) => [id, title]));
  const over = new Map(rows.map(({ id }, index) => [id, parents[index] ?? null]));
  const isRound = (id: string) => {
    const seen = new Set([id]);
    for (let one = over.get(id); one; one = over.get(one)) {
      if (seen.has(one)) return true;
      seen.add(one);
    }
    return false;
  };
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const { id } of rows) {
    const parent = over.get(id);
    if (!parent || !titles.has(parent) || isRound(id)) roots.push(id);
    else children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  const item = (id: string): TreeViewItem => {
    const own = children.get(id);
    return {
      id,
      label: titles.get(id) ?? id,
      ...(own && { children: own.map(item) }),
    };
  };
  return { items: roots.map(item), children };
}
