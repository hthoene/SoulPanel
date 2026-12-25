import { Button } from '@slop2gether/react/button';
import { DataTable, SortableHeader } from '@slop2gether/react/data-table';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { Pagination } from '@slop2gether/react/pagination';
import { SearchField } from '@slop2gether/react/search-field';
import { Select } from '@slop2gether/react/select';
import { Skeleton } from '@slop2gether/react/skeleton';
import { useEffect, useRef, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { type State, usePanel, usePart } from '../panel.ts';
import type { Column, Place, Query, Row, Rows } from '../protocol.ts';
import { addressOf, replace, useRoute } from '../route.ts';
import { count, keyOf } from '../values.ts';
import type { BlockProps } from './register.tsx';

const SIZE = 25;

/** What was there last, so that Back shows the list at once and where it was left. */
const seen = new Map<string, Rows>();
let visited: string | undefined;

function readQuery(query: URLSearchParams, filters: readonly string[]): Query {
  return {
    search: query.get('search') ?? '',
    where: Object.fromEntries(filters.map((path) => [path, query.get(path) ?? ''])),
    sort: query.get('sort') ?? '',
    descending: query.get('down') === '1',
    page: Math.max(1, Number(query.get('page')) || 1),
    size: SIZE,
  };
}

/** Objects of a plugin. The plugin searches, sorts and filters; the address keeps what was asked. */
export default function Table({ block, place }: BlockProps<'table'>) {
  const { connection } = usePanel();
  const { query: address } = useRoute();
  const start = usePart((state) => state.start);
  const search = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState<{ key: string; rows?: Rows; error?: string }>();
  const [attempt, setAttempt] = useState(0);

  const filters = block.filters.map(({ path }) => path);
  const key = `${keyOf(place)}?${address.toString()}`;
  const asked = readQuery(address, filters);
  const rows = (answer?.key === key ? answer.rows : undefined) ?? seen.get(key) ?? answer?.rows;
  const error = answer?.key === key ? answer.error : undefined;
  const waiting = answer?.key !== key;

  useEffect(() => {
    const abort = new AbortController();
    const query = readQuery(address, filters);
    const timer = setTimeout(
      () => {
        connection.list(place, query, abort.signal).then(
          (next) => {
            seen.set(key, next);
            setAnswer({ key, rows: next });
          },
          (reason: unknown) => {
            if (reason instanceof NoAnswer) setAnswer({ key, error: reason.message });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` says all that is asked; `start` is new when contents are
  }, [key, connection, attempt, start]);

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

  const narrowed = Boolean(asked.search) || Object.values(asked.where).some(Boolean);
  const { noun } = block;
  return (
    <div className="sp-table">
      <div className="sp-table-tools">
        <SearchField
          ref={search}
          aria-label={`Search ${noun.many}`}
          placeholder={`Search ${noun.many} or owners`}
          value={asked.search}
          onChange={(event) => ask({ search: event.currentTarget.value })}
        />
        {block.filters.map(({ path, field }) =>
          field.kind === 'choice' ? (
            <Select
              key={path}
              aria-label={field.title}
              value={asked.where[path]}
              onChange={(event) => ask({ [path]: event.currentTarget.value })}
            >
              <option value="">{field.none}</option>
              {field.options.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          ) : null,
        )}
        <p role="status">
          {rows &&
            (narrowed ? `${rows.total} of ${count(rows.all, noun)}` : count(rows.total, noun))}
        </p>
      </div>
      {error && (
        <Notice variant="error" label="No answer">
          <p>{error}</p>
          <Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>
        </Notice>
      )}
      {!rows && !error && <Skeleton variant="image" className="sp-table-shape" />}
      {rows?.total === 0 && (
        <EmptyState
          heading={narrowed ? `No ${noun.one} fits` : `No ${noun.many} yet`}
          description={
            narrowed
              ? 'Try another word, or show everything again.'
              : `What is made in the game appears here.`
          }
          action={narrowed && <Button onClick={clear}>Clear search and filters</Button>}
        />
      )}
      {rows && rows.total > 0 && (
        <>
          <div aria-busy={waiting} className="sp-table-rows">
            <DataTable caption={noun.many} compact>
              <thead>
                <tr>
                  {block.columns.map((column) => (
                    <Head key={column.path} column={column} query={asked} ask={ask} />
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
          {rows.total > SIZE && (
            <Pagination
              aria-label={`Pages of ${noun.many}`}
              page={asked.page}
              pageCount={Math.ceil(rows.total / SIZE)}
              onPageChange={(page) => ask({ page: page === 1 ? '' : String(page) })}
            />
          )}
        </>
      )}
    </div>
  );
}

function Head({
  column: { path, title, numeric, sort, phone },
  query,
  ask,
}: {
  readonly column: Column;
  readonly query: Query;
  readonly ask: (changes: Readonly<Record<string, string>>) => void;
}) {
  const shared = { 'data-numeric': numeric ? '' : undefined, 'data-wide': phone ? undefined : '' };
  if (!sort) {
    return (
      <th scope="col" {...shared}>
        {title}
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
  const [first, ...others] = columns;
  const more = others.filter(({ phone }) => !phone);
  return (
    <tr className="sp-link-row">
      <th scope="row">
        <a
          id={linkId(row.id)}
          href={addressOf({ ...place, object: row.id })}
          onClick={() => (visited = row.id)}
        >
          {first && (row.cells?.[first.path] ?? row.title)}
        </a>
        {unsaved && <span className="sp-unsaved"> Not saved yet</span>}
        <span className="sp-narrow">
          {more
            .slice(0, 2)
            .map(({ path }) => row.cells?.[path])
            .filter(Boolean)
            .join(' · ')}
        </span>
      </th>
      {others.map(({ path, numeric, phone }) => (
        <td key={path} data-numeric={numeric ? '' : undefined} data-wide={phone ? undefined : ''}>
          {row.cells?.[path]}
        </td>
      ))}
    </tr>
  );
}

function isDrafted({ drafts }: State, place: Place): boolean {
  const prefix = `${keyOf(place)}\n`;
  return [...drafts.keys()].some((key) => key.startsWith(prefix));
}
