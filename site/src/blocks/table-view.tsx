import { Button } from '@slop2gether/react/button';
import { DataTable, SortableHeader } from '@slop2gether/react/data-table';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { Pagination } from '@slop2gether/react/pagination';
import { SearchField } from '@slop2gether/react/search-field';
import { Select } from '@slop2gether/react/select';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { kindOf, show } from '../fields/register.ts';
import { readOptions, shapeOf } from '../read/parts.ts';
import { fieldsOf, type State, usePanel, usePart } from '../panel.ts';
import type { Field, Noun, Option, Place, Query, Row, Rows, Value } from '../protocol.ts';
import { addressOf, replace, useRoute } from '../route.ts';
import { count, keyOf, nameOf, numbers, textOf } from '../values.ts';
import { Shape } from './shape.tsx';
import type { BlockProps } from './kind.ts';
import type { Column, TableBlock } from './table.ts';

const SIZE = 25;
const NO_FIELDS: ReadonlyMap<string, Field> = new Map();

/** What was there last, so that Back shows the list at once and where it was left. */
const seen = new Map<string, Rows>();
const MOST_SEEN = 20;
let visited: string | undefined;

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

function readQuery(query: URLSearchParams, filters: readonly Filter[]): Query {
  return {
    search: query.get('search') ?? '',
    where: Object.fromEntries(
      filters.flatMap(({ path, options }) => {
        const chosen = options.find(({ value }) => value === query.get(path));
        return chosen ? [[path, chosen.is]] : [];
      }),
    ),
    sort: query.get('sort') ?? '',
    descending: query.get('down') === '1',
    page: Math.max(1, Number(query.get('page')) || 1),
    size: SIZE,
  };
}

/** Objects of a plugin. The plugin searches, sorts and filters; the address keeps what was asked. */
export default function Table({ block, place }: BlockProps<TableBlock>) {
  const { connection } = usePanel();
  const { query: address } = useRoute();
  const search = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState<Answer>();
  const [attempt, setAttempt] = useState(0);
  const [news, setNews] = useState<{ of: Rows; rows: ReadonlyMap<string, Row>; order: boolean }>();

  const fields = usePart((state) => {
    const page = state.pages[keyOf(place)];
    return page?.state === 'ready' ? fieldsOf(page.answer, { ...place, object: '' }) : NO_FIELDS;
  });
  const filters = useMemo(() => readFilters(block, fields), [block, fields]);
  const key = `${keyOf(place)}\n${block.id}?${address.toString()}`;
  const asked = readQuery(address, filters);
  // The first rows come with the page, so that nobody waits twice.
  const first = usePart((state) => {
    const page = state.pages[keyOf(place)];
    return page?.state === 'ready' ? page.answer.rows.get(block.id) : undefined;
  });
  const known = isFirst(asked) ? first : undefined;
  // An answer from before the page was loaded again is an old one.
  const present = answer?.key === key && answer.first === first ? answer : undefined;
  const base = present?.rows ?? known ?? seen.get(key) ?? answer?.rows;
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
    [connection, place, base],
  );

  useEffect(() => {
    const query = readQuery(address, filters);
    // `attempt` is somebody who wants it anew.
    if (isFirst(query) && first && !attempt) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () => {
        connection.list(place, block.id, query, abort.signal).then(
          (next) => {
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
      query.search ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` says all that is asked; `first` is new when the page is
  }, [key, connection, attempt, first]);

  useEffect(() => {
    if (!rows || visited === undefined) return;
    document.getElementById(linkId(visited))?.focus();
    visited = undefined;
  }, [rows]);

  function ask(changes: Readonly<Record<string, string>>) {
    const next = new URLSearchParams(address);
    for (const [name, value] of Object.entries({ page: '', ...changes })) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    replace(addressOf(place, next));
  }

  function clear() {
    replace(addressOf(place));
    search.current?.focus();
  }

  const narrowed = Boolean(asked.search) || Object.keys(asked.where).length > 0;
  const { noun } = block;
  return (
    <div className="sp-table">
      <div className="sp-table-tools">
        <SearchField
          ref={search}
          aria-label={`Search ${noun.many}`}
          placeholder={`Search ${noun.many}`}
          value={asked.search}
          onChange={(event) => ask({ search: event.currentTarget.value })}
        />
        {filters.map(({ path, title, options }) => (
          <Select
            key={path}
            aria-label={title}
            value={options.find(({ is }) => is === asked.where[path])?.value ?? ''}
            onChange={(event) => ask({ [path]: event.currentTarget.value })}
          >
            <option value="">{`${title}: all`}</option>
            {options.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        ))}
        <p role="status">{rows && howMany(rows, asked, noun, narrowed)}</p>
      </div>
      {error && (
        <Notice variant="error" label="No answer">
          <p>{error}</p>
          <Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>
        </Notice>
      )}
      {changed?.order && (
        <Notice variant="info" label="This list has changed">
          <p>What you see is from before.</p>
          <Button onClick={() => setAttempt(attempt + 1)}>Show it as it is now</Button>
        </Notice>
      )}
      {!rows && !error && <Shape />}
      {rows?.rows.length === 0 && asked.page === 1 && (
        <EmptyState
          heading={narrowed ? `No ${noun.one} fits` : `No ${noun.many} yet`}
          description={
            narrowed
              ? 'Try another word, or show everything again.'
              : (block.empty ?? 'What is made in the game appears here.')
          }
          action={narrowed && <Button onClick={clear}>Clear search and filters</Button>}
        />
      )}
      {rows && (rows.rows.length > 0 || asked.page > 1) && (
        <>
          <div aria-busy={waiting} className="sp-table-rows">
            <DataTable caption={noun.many} compact>
              <thead>
                <tr>
                  <th scope="col">{noun.one.charAt(0).toUpperCase() + noun.one.slice(1)}</th>
                  {block.columns.map((column) => (
                    <Head key={column.field.path} column={column} query={asked} ask={ask} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.rows.map((row) => (
                  <Line key={row.id} row={row} columns={block.columns} place={place} />
                ))}
              </tbody>
            </DataTable>
          </div>
          {pageCount(rows, asked) > 1 && (
            <Pagination
              aria-label={`Pages of ${noun.many}`}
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
  !search && !sort && page === 1 && !Object.keys(where).length;

/** Without a total only the next page is known. */
const pageCount = ({ total, more }: Rows, { page, size }: Query): number =>
  total === undefined ? page + (more ? 1 : 0) : Math.ceil(total / size);

function howMany({ rows, total, all, more }: Rows, asked: Query, noun: Noun, narrowed: boolean) {
  if (total === undefined) {
    const least = (asked.page - 1) * asked.size + rows.length;
    return more ? `More than ${count(least, noun)}` : count(least, noun);
  }
  return narrowed && all !== undefined
    ? `${numbers.format(total)} of ${count(all, noun)}`
    : count(total, noun);
}

function Head({
  column: { field, unit, numeric, sort, narrow },
  query,
  ask,
}: {
  readonly column: Column;
  readonly query: Query;
  readonly ask: (changes: Readonly<Record<string, string>>) => void;
}) {
  const { path, title } = field;
  const shared = { 'data-numeric': numeric ? '' : undefined, 'data-wide': narrow ? undefined : '' };
  if (!sort) {
    return (
      <th scope="col" {...shared}>
        {title}
        {unit && ` (${unit})`}
      </th>
    );
  }
  return (
    <SortableHeader
      {...shared}
      direction={query.sort === path ? (query.descending ? 'descending' : 'ascending') : undefined}
      onSortChange={(direction) => ask({ sort: path, down: direction === 'descending' ? '1' : '' })}
      onSortClear={() => ask({ sort: '', down: '' })}
    >
      {title}
    </SortableHeader>
  );
}

function cell({ cells }: Row, { field }: Column): string {
  const { value = null, names } = cells.get(field.path) ?? {};
  if (value === null || value === '') return '';
  if (typeof value === 'number' || typeof value === 'bigint') return value.toLocaleString('en');
  if (kindOf(field)) return show(field, value, names);
  if (Array.isArray(value)) {
    return (value as readonly Value[]).map((one) => nameOf(textOf(one), names)).join(', ');
  }
  return nameOf(textOf(value), names);
}

const linkId = (id: string) => `row:${id}`;

function Line({
  row,
  columns,
  place,
}: {
  readonly row: Row;
  readonly columns: readonly Column[];
  readonly place: Place;
}) {
  const unsaved = usePart((state) => isDrafted(state, { ...place, object: row.id }));
  const more = columns.filter(({ narrow }) => !narrow);
  return (
    <tr className="sp-link-row">
      <th scope="row">
        <a
          id={linkId(row.id)}
          href={addressOf({ ...place, object: row.id })}
          onClick={() => (visited = row.id)}
        >
          {row.title}
        </a>
        {unsaved && <span className="sp-unsaved"> Not saved yet</span>}
        <span className="sp-narrow">
          {more
            .slice(0, 2)
            .map((column) => cell(row, column))
            .filter(Boolean)
            .join(' · ')}
        </span>
      </th>
      {columns.map((column) => (
        <td
          key={column.field.path}
          data-numeric={column.numeric ? '' : undefined}
          data-wide={column.narrow ? undefined : ''}
        >
          {cell(row, column)}
        </td>
      ))}
    </tr>
  );
}

function isDrafted({ drafts }: State, place: Place): boolean {
  const prefix = `${keyOf(place)}\n`;
  return [...drafts.keys()].some((key) => key.startsWith(prefix));
}
