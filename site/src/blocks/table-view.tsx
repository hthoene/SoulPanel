import { Button } from '@slop2gether/react/button';
import { ResponsiveGrid } from '@slop2gether/react/responsive-grid';
import { DataTable, SortableHeader } from '@slop2gether/react/data-table';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { Pagination } from '@slop2gether/react/pagination';
import { SearchField } from '@slop2gether/react/search-field';
import { Select } from '@slop2gether/react/select';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import type { ByHand } from '../by-hand.ts';
import { groupKey } from '../by-hand.ts';
import type { NumberField } from '../fields/number.ts';
import { kindOf, show } from '../fields/register.ts';
import { TextButton } from '../fields/row.tsx';
import { at, readOptions, shapeOf } from '../read/parts.ts';
import { fieldsOf, usePanel, usePart } from '../panel.ts';
import type {
  Field,
  Noun,
  Option,
  Place,
  Query,
  Row,
  Rows,
  Sort,
  Value,
  Verb,
} from '../protocol.ts';
import { UNKNOWN } from '../protocol.ts';
import { addressOf, replace, useRoute } from '../route.ts';
import { count, keyOf } from '../values.ts';
import { ByHandRows, sizeOf, useArranged } from './by-hand-rows.tsx';
import { Shape } from './shape.tsx';
import type { BlockProps } from './kind.ts';
import { focusVisited, Line, ObjectCard, ObjectLink } from './table-row.tsx';
import type { Column, TableBlock } from './table.ts';
import { rich, t } from '../text.ts';

const SIZE = 25;
/** So many objects are fetched at once, and at most, for an order people give. */
const ALL_AT_ONCE = 100;
const MOST_BY_HAND = 500;
const NO_FIELDS: ReadonlyMap<string, Field> = new Map();

/** What was there last, so that Back shows the list at once and where it was left. */
const seen = new Map<string, Rows>();
const MOST_SEEN = 20;

/** `first`: the rows that had come with the page when it was asked. */
type Answer = {
  readonly key: string;
  readonly first: Rows | undefined;
  readonly rows?: Rows;
  readonly error?: string;
};

function remember(key: string, rows: Rows): void {
  seen.delete(key);
  seen.set(key, rows);
  const [oldest] = seen.keys();
  if (seen.size > MOST_SEEN && oldest !== undefined) seen.delete(oldest);
}

/** One value of the objects to narrow the list by, with what it can be. */
type Filter = {
  readonly path: string;
  readonly title: string;
  readonly options: readonly (Option & { readonly is: Value })[];
};

/**
 * The object of the page says what such a value can be, or its column. Only words, and yes or no, can
 * be chosen here.
 */
function readFilters({ filters, columns }: TableBlock, fields: ReadonlyMap<string, Field>) {
  return filters.flatMap((path): Filter[] => {
    const field = fields.get(path) ?? columns.find((one) => one.field.path === path)?.field;
    if (!field) return [];
    const { kind, shape } = shapeOf(field.raw);
    const options =
      kind === 'yes-no'
        ? [true, false].map((is) => ({ value: String(is), label: show(field, is), is }))
        : kind === 'word'
          ? readOptions(shape, 'words').map((one) => ({ ...one, is: one.value }))
          : [];
    return options.length ? [{ path, title: field.title, options }] : [];
  });
}

/** The columns in the address, the first one counts most. `down` names those from the end. */
function sortsOf(query: URLSearchParams): readonly Sort[] {
  const down = query.getAll('down');
  return query.getAll('sort').map((path) => ({ path, down: down.includes(path) }));
}

function readQuery(query: URLSearchParams, filters: readonly Filter[]): Query {
  return {
    search: query.get('search') ?? '',
    where: Object.fromEntries(
      filters.flatMap(({ path, options }) => {
        const chosen = options.find(({ value }) => value === query.get(path));
        return chosen ? [[path, chosen.is]] : [];
      }),
    ),
    sort: sortsOf(query),
    page: Math.max(1, Number(query.get('page')) || 1),
    size: SIZE,
  };
}

type Movable = Pick<ByHand, 'number' | 'within' | 'groups'>;

/** The values that make up the order, if this person may change them. */
function readMovable(
  { order }: TableBlock,
  fields: ReadonlyMap<string, Field>,
  can: ReadonlySet<Verb>,
): Movable | undefined {
  if (!order || !can.has('change')) return undefined;
  const number = fields.get(order.path);
  const within = order.within === undefined ? undefined : fields.get(order.within);
  const isOpen = (field: Field | undefined): field is Field =>
    field !== undefined &&
    field.missing === undefined &&
    field.mark !== 'locked' &&
    kindOf(field)?.Control !== undefined;
  if (!isOpen(number) || number.kind !== 'number') return undefined;
  if (order.within === undefined) return { number: number as NumberField, groups: [] };
  if (!isOpen(within)) return undefined;
  const { kind, shape } = shapeOf(within.raw);
  const groups = kind === 'word' ? readOptions(shape, 'words') : [];
  return { number: number as NumberField, within, groups };
}

const NO_GROUPS: readonly Option[] = [];

/**
 * Groups that come and go, such as categories: the owner proposes them for the value of any object,
 * with their names, also those in which nothing stands yet.
 */
function useGroups(movable: Movable | undefined, place: Place, object: string | undefined) {
  const { connection } = usePanel();
  const [groups, setGroups] = useState(NO_GROUPS);
  const path =
    movable?.within && at(movable.within.raw, 'options') ? movable.within.path : undefined;
  useEffect(() => {
    if (path === undefined || object === undefined) return;
    const abort = new AbortController();
    connection.options({ ...place, object }, path, '', abort.signal).then(setGroups, () => {
      // Those in which something stands are known without it.
    });
    return () => abort.abort();
  }, [connection, place, path, object]);
  return groups;
}

/** Objects of a plugin. The plugin searches, sorts and filters; the address keeps what was asked. */
export default function Table({ block, place, can }: BlockProps<TableBlock>) {
  const panel = usePanel();
  const { connection } = panel;
  const { query: address, place: route } = useRoute();
  const search = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState<Answer>();
  const [attempt, setAttempt] = useState(0);
  const [news, setNews] = useState<{ of: Rows; rows: ReadonlyMap<string, Row>; order: boolean }>();

  const fields = usePart((state) => {
    const page = state.pages[keyOf(place)];
    return page?.state === 'ready' ? fieldsOf(page.answer, { ...place, object: '' }) : NO_FIELDS;
  });
  const filters = useMemo(() => readFilters(block, fields), [block, fields]);
  const asked = readQuery(address, filters);
  // The first rows come with the page, so that nobody waits twice.
  const first = usePart((state) => {
    const page = state.pages[keyOf(place)];
    return page?.state === 'ready' ? page.answer.rows.get(block.id) : undefined;
  });
  const movable = useMemo(() => readMovable(block, fields, can), [block, fields, can]);
  const [isLong, setLong] = useState(false);
  const { order } = block;
  const group = order?.within === undefined ? undefined : asked.where[order.within];
  const isOwnOrder =
    !asked.search &&
    !asked.sort.length &&
    Object.keys(asked.where).every((path) => path === order?.within);
  const isTooLong = isLong || (first?.total ?? 0) > MOST_BY_HAND;
  // Then all objects are here at once, and a group is chosen among them.
  const { look } = block;
  const byHand = look === 'table' && movable !== undefined && isOwnOrder && !isTooLong;
  const key = `${keyOf(place)}\n${block.id}?${byHand ? '*' : address.toString()}`;
  const known = byHand || isFirst(asked) ? first : undefined;
  // An answer from before the page was loaded again is an old one.
  const present = answer?.key === key && answer.first === first ? answer : undefined;
  // All of them from a moment ago are better than the first ones of now.
  const before = answer?.key === key ? answer.rows : seen.get(key);
  const whole = byHand && first?.more ? before : undefined;
  const base = present?.rows ?? whole ?? known ?? seen.get(key) ?? answer?.rows;
  const error = present?.error;
  const waiting = !present && !known;

  // Rows somebody else has changed. Which ones there are may be different as well, but nothing jumps
  // while somebody reads: a button brings them.
  const changed = news && news.of === base ? news : undefined;
  const rows = useMemo(
    () =>
      base && changed
        ? { ...base, rows: base.rows.map((row) => changed.rows.get(row.id) ?? row) }
        : base,
    [base, changed],
  );
  useEffect(
    () =>
      connection.listen((heard) => {
        if (!base || (heard.kind !== 'rows' && heard.kind !== 'gone')) return;
        const isGone = heard.kind === 'gone' && heard.place.object !== undefined;
        const { object: _, ...list } = heard.place;
        if (keyOf(isGone ? list : heard.place) !== keyOf(place)) return;
        const fresh = heard.kind === 'rows' ? heard.rows : [];
        // Whoever puts objects in order has to know at once if somebody else has moved the same.
        if (byHand && (isGone || (heard.kind === 'rows' && heard.order))) {
          setAttempt((before) => before + 1);
        }
        setNews((before) => {
          const old = before?.of === base ? before : undefined;
          const all = new Map([
            ...(old?.rows ?? []),
            ...fresh.map((row) => [row.id, row] as const),
          ]);
          return {
            of: base,
            rows: all,
            order: isGone || (heard.kind === 'rows' && heard.order) || old?.order === true,
          };
        });
      }),
    [connection, place, base, byHand],
  );

  useEffect(() => {
    // `attempt` is somebody who wants it anew.
    if (first && !attempt && (byHand ? !first.more : isFirst(asked))) return;
    const abort = new AbortController();
    const list = (query: Query) => connection.list(place, block.id, query, abort.signal);
    const all = async (): Promise<Rows | null> => {
      const rows: Row[] = [];
      for (let page = 1; rows.length < MOST_BY_HAND; page++) {
        const next = await list({ search: '', where: {}, sort: [], page, size: ALL_AT_ONCE });
        rows.push(...next.rows);
        if (!next.more || !next.rows.length) return { ...next, rows, more: false };
      }
      return null;
    };
    const timer = setTimeout(
      () => {
        (byHand ? all() : list(asked)).then(
          (next) => {
            if (abort.signal.aborted) return;
            if (!next) {
              setLong(true);
              return;
            }
            if (byHand) panel.takeRows(place, next.rows);
            remember(key, next);
            setAnswer({ key, first, rows: next });
          },
          (reason: unknown) => {
            if (reason instanceof NoAnswer && !abort.signal.aborted) {
              setAnswer({ key, first, error: reason.message });
            }
          },
        );
      },
      // Only typing has to wait for the next letter.
      asked.search ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` says all that is asked; `first` is new when the page is
  }, [key, connection, attempt, first]);

  useEffect(() => {
    if (rows) focusVisited();
  }, [rows]);

  function ask(changes: Readonly<Record<string, string | readonly string[]>>) {
    const next = new URLSearchParams(address);
    for (const [name, value] of Object.entries({ page: '', ...changes })) {
      next.delete(name);
      for (const one of [value].flat()) if (one) next.append(name, one);
    }
    // Beside an open object the address is that of the object.
    replace(addressOf(look === 'list' ? route : place, next));
  }

  function clear() {
    replace(addressOf(look === 'list' ? route : place));
    search.current?.focus();
  }

  // The owner may sort it by itself; the headings say so as well.
  const sorts = asked.sort.length || byHand ? asked.sort : block.sort;
  const isReady = byHand && rows !== undefined && !rows.more;
  const isVersioned =
    rows?.rows.every(({ cells }) =>
      [order?.path, order?.within].every(
        (path) => path === undefined || (cells.get(path)?.version ?? UNKNOWN) !== UNKNOWN,
      ),
    ) ?? false;
  const offered = useGroups(isReady ? movable : undefined, place, rows?.rows[0]?.id);
  const list = useMemo<ByHand | undefined>(
    () =>
      byHand && isVersioned && rows
        ? {
            ...movable,
            groups: [...movable.groups, ...offered],
            place,
            noun: block.noun,
            rows: rows.rows,
          }
        : undefined,
    [byHand, isVersioned, rows, movable, offered, place, block],
  );
  const arranged = useArranged(list);
  const only = group === undefined ? undefined : groupKey(group);
  const shown = arranged ? sizeOf(arranged.after, only) : (rows?.rows.length ?? 0);

  const narrowed = Boolean(asked.search) || Object.keys(asked.where).length > 0;
  const { noun } = block;
  return (
    <div className="sp-table">
      <div className="sp-table-tools">
        <SearchField
          ref={search}
          aria-label={t('Search {many}', { many: noun.many })}
          placeholder={t('Search {many}', { many: noun.many })}
          value={asked.search}
          onChange={(event) => ask({ search: event.currentTarget.value })}
        />
        {(look === 'list' ? [] : filters).map(({ path, title, options }) => (
          <Select
            key={path}
            aria-label={title}
            value={options.find(({ is }) => is === asked.where[path])?.value ?? ''}
            onChange={(event) => ask({ [path]: event.currentTarget.value })}
          >
            <option value="">{t('{title}: all', { title })}</option>
            {options.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        ))}
        <p role="status">
          {rows &&
            (arranged && only !== undefined
              ? howMany({ ...rows, total: shown, all: rows.rows.length }, asked, noun, true)
              : howMany(rows, asked, noun, narrowed))}
        </p>
      </div>
      {movable && look === 'table' && shown > 0 && isVersioned && (
        <Moving
          noun={noun}
          number={movable.number}
          state={
            isTooLong && isOwnOrder ? 'long' : isReady ? 'ready' : byHand ? 'loading' : 'other'
          }
          why={whyNot(asked, sorts, block, filters)}
          onBack={() =>
            ask({
              ...Object.fromEntries(
                filters.flatMap(({ path }) => (path === order?.within ? [] : [[path, '']])),
              ),
              search: '',
              sort: '',
              down: '',
            })
          }
        />
      )}
      {error && (
        <Notice variant="error" label={t('No answer')}>
          <p>{error}</p>
          <Button onClick={() => setAttempt(attempt + 1)}>{t('Try again')}</Button>
        </Notice>
      )}
      {changed?.order && !byHand && (
        <Notice variant="info" label={t('This list has changed')}>
          <p>{t('What you see is from before.')}</p>
          <Button onClick={() => setAttempt(attempt + 1)}>{t('Show it as it is now')}</Button>
        </Notice>
      )}
      {!rows && !error && <Shape />}
      {rows && shown === 0 && asked.page === 1 && (
        <EmptyState
          heading={
            narrowed
              ? t('No {one} fits', { one: noun.one })
              : t('No {many} yet', { many: noun.many })
          }
          description={
            narrowed
              ? t('Try another word, or show everything again.')
              : (block.empty ?? t('What is made in the game appears here.'))
          }
          action={narrowed && <Button onClick={clear}>{t('Clear search and filters')}</Button>}
        />
      )}
      {rows && (shown > 0 || asked.page > 1) && (
        <>
          <div aria-busy={waiting} className="sp-table-rows">
            {look === 'cards' && (
              <ResponsiveGrid className="sp-object-cards">
                {rows.rows.map((row) => (
                  <ObjectCard key={row.id} row={row} columns={block.columns} place={place} />
                ))}
              </ResponsiveGrid>
            )}
            {look === 'list' && (
              <ul className="sp-object-links">
                {rows.rows.map((row) => (
                  <ObjectLink
                    key={row.id}
                    row={row}
                    columns={block.columns}
                    place={place}
                    query={address}
                    isOpen={row.id === route?.object}
                  />
                ))}
              </ul>
            )}
            {look === 'table' && (
              <DataTable caption={noun.many} compact className={arranged && 'sp-by-hand'}>
                <thead>
                  <tr>
                    {arranged && (
                      <th scope="col" className="sp-grip-cell">
                        <span className="sp-hidden">{t('Move')}</span>
                      </th>
                    )}
                    <th scope="col">{noun.one.charAt(0).toUpperCase() + noun.one.slice(1)}</th>
                    {block.columns.map((column) => (
                      <Head
                        key={column.field.path}
                        column={column}
                        sorts={sorts}
                        onSort={(next) =>
                          ask({
                            sort: next.map(({ path }) => path),
                            down: next.filter(({ down }) => down).map(({ path }) => path),
                          })
                        }
                      />
                    ))}
                    {arranged && (
                      <th scope="col" className="sp-menu-cell">
                        <span className="sp-hidden">{t('More')}</span>
                      </th>
                    )}
                  </tr>
                </thead>
                {arranged && list ? (
                  <ByHandRows
                    list={list}
                    now={arranged}
                    rows={rows.rows}
                    columns={block.columns}
                    only={only}
                    ready={isReady}
                  />
                ) : (
                  <tbody>
                    {rows.rows.map((row) => (
                      <Line key={row.id} row={row} columns={block.columns} place={place} />
                    ))}
                  </tbody>
                )}
              </DataTable>
            )}
          </div>
          {!byHand && pageCount(rows, asked) > 1 && (
            <Pagination
              aria-label={t('Pages of {many}', { many: noun.many })}
              page={asked.page}
              pageCount={pageCount(rows, asked)}
              onPageChange={(page) => ask({ page: page === 1 ? '' : String(page) })}
            />
          )}
        </>
      )}
    </div>
  );
}

/** The question whose answer comes with the page. */
const isFirst = ({ search, where, sort, page }: Query): boolean =>
  !search && !sort.length && page === 1 && !Object.keys(where).length;

/** What keeps the objects from being moved. */
function whyNot(
  { search, where }: Query,
  sorts: readonly Sort[],
  { columns, order }: TableBlock,
  filters: readonly Filter[],
): string {
  if (search) return t('This is only what the search has found.');
  const filter = filters.find(({ path }) => path !== order?.within && where[path] !== undefined);
  if (filter) return t('Only some are shown, by {title}.', { title: filter.title });
  const names = sorts.map(
    ({ path }) => columns.find(({ field }) => field.path === path)?.field.title ?? path,
  );
  return t('Sorted by {titles}.', { titles: names.join(t(', then ')) });
}

/** Whether objects can be moved, and what to do if not. Always one line, so that nothing jumps. */
function Moving({
  noun,
  number,
  state,
  why,
  onBack,
}: {
  readonly noun: Noun;
  readonly number: Field;
  readonly state: 'ready' | 'loading' | 'long' | 'other';
  readonly why: string;
  readonly onBack: () => void;
}) {
  if (state === 'other') {
    return (
      <p className="sp-help sp-moving">
        {why}{' '}
        {rich(
          'To move {many}, <back>show their own order</back>.',
          {
            back: (inner) => (
              <TextButton
                label={t('Show {many} in their own order', { many: noun.many })}
                onClick={onBack}
              >
                {inner}
              </TextButton>
            ),
          },
          { many: noun.many },
        )}
      </p>
    );
  }
  return (
    <p className="sp-help sp-moving">
      {state === 'loading' &&
        t('Fetching all {many}, so that they can be moved …', { many: noun.many })}
      {state === 'long' &&
        t('More than {things} cannot be moved here. Change “{title}” of one instead.', {
          things: count(MOST_BY_HAND, noun),
          title: number.title,
        })}
      {state === 'ready' && (
        <>
          {t('Drag a row by its handle to move it.')}{' '}
          <span className="sp-keys"> {t('Or press ↑ or ↓ on the handle.')}</span>
        </>
      )}
    </p>
  );
}

/** Without a total only the next page is known. */
const pageCount = ({ total, more }: Rows, { page, size }: Query): number =>
  total === undefined ? page + (more ? 1 : 0) : Math.ceil(total / size);

function howMany({ rows, total, all, more }: Rows, asked: Query, noun: Noun, narrowed: boolean) {
  if (total === undefined) {
    const least = (asked.page - 1) * asked.size + rows.length;
    return more ? t('More than {things}', { things: count(least, noun) }) : count(least, noun);
  }
  return narrowed && all !== undefined
    ? t('{n} of {things}', { n: total, things: count(all, noun) })
    : count(total, noun);
}

function Head({
  column: { field, unit, numeric, sort, narrow },
  sorts,
  onSort,
}: {
  readonly column: Column;
  /** What the list is sorted by. */
  readonly sorts: readonly Sort[];
  readonly onSort: (sorts: readonly Sort[]) => void;
}) {
  const { path, title } = field;
  const withShift = useRef(false);
  const shared = { 'data-numeric': numeric ? '' : undefined, 'data-wide': narrow ? undefined : '' };
  if (!sort) {
    return (
      <th scope="col" {...shared}>
        {title}
        {unit && ` (${unit})`}
      </th>
    );
  }
  const index = sorts.findIndex((one) => one.path === path);
  const own = sorts[index];
  const isMore = sorts.some((one) => one.path !== path);
  const others = () => (withShift.current ? sorts.filter((one) => one.path !== path) : []);
  return (
    <SortableHeader
      {...shared}
      direction={own && (own.down ? 'descending' : 'ascending')}
      title={isMore ? t('Hold Shift to sort by this in addition') : ''}
      sortHints={{
        ascending: isMore ? t('Sort ascending. With Shift in addition') : t('Sort ascending'),
        descending: isMore ? t('Sort descending. With Shift in addition') : t('Sort descending'),
        clear: isMore
          ? t('Do not sort by this. With Shift the others stay')
          : t('Do not sort by this'),
      }}
      onClickCapture={(event) => (withShift.current = event.shiftKey)}
      onSortChange={(direction) => {
        const next = { path, down: direction === 'descending' };
        if (!withShift.current) onSort([next]);
        else onSort(own ? sorts.map((one) => (one === own ? next : one)) : [...sorts, next]);
      }}
      onSortClear={() => onSort(others())}
    >
      {title}
      {own && sorts.length > 1 && (
        <span className="sp-sort-place">
          <span className="sp-hidden">{t(', number')} </span>
          {index + 1}
        </span>
      )}
    </SortableHeader>
  );
}
