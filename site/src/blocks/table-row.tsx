import { Card } from '@slop2gether/react/card';
import { DescriptionList } from '@slop2gether/react/description-list';
import { SidebarItem } from '@slop2gether/react/sidebar-item';
import type { KeyboardEvent, ReactNode } from 'react';
import { kindOf, show } from '../fields/register.ts';
import { TextButton } from '../fields/row.tsx';
import { REMOVED } from '../fields/objects.ts';
import { type State, useEntries, usePanel, usePart } from '../panel.ts';
import { type Field, type Place, type Row, UNKNOWN, type Value } from '../protocol.ts';
import { addressOf } from '../route.ts';
import { keyOf, nameOf, textOf } from '../values.ts';
import { EditCell } from './edit-cell.tsx';
import { Problem } from './row-problem.tsx';
import type { Column } from './table.ts';
import { number, t } from '../text.ts';

function cell({ cells }: Row, { field }: Column): string {
  const { value = null, names } = cells.get(field.path) ?? {};
  if (value === null || value === '') return '';
  if (typeof value === 'number' || typeof value === 'bigint') return number(value);
  if (kindOf(field)) return show(field, value, names);
  if (Array.isArray(value)) {
    return (value as readonly Value[]).map((one) => nameOf(textOf(one), names)).join(', ');
  }
  return nameOf(textOf(value), names);
}

const linkId = (id: string) => `row:${id}`;

/** The object somebody went to, which gets the focus when they come back. */
let visited: string | undefined;

export function focusVisited(): void {
  if (visited === undefined) return;
  document.getElementById(linkId(visited))?.focus();
  visited = undefined;
}

/** One object, which leads to its page. */
export function Line({
  row,
  columns,
  place,
  note,
  told,
  grip,
  menu,
  drop,
  dragged,
  onKeyDown,
  edited = NO_FIELDS,
  choose,
}: {
  readonly row: Row;
  readonly columns: readonly Column[];
  readonly place: Place;
  /** What is to be said about it, instead of that it is not saved yet. */
  readonly note?: string | undefined;
  /** The path of a value its heading has said already. */
  readonly told?: string | undefined;
  /** Cells in front and at the end, for what else can be done with it. */
  readonly grip?: ReactNode;
  readonly menu?: ReactNode;
  readonly drop?: 'before' | 'after' | undefined;
  readonly dragged?: boolean | undefined;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  /** What can be changed here, by its path. */
  readonly edited?: ReadonlyMap<string, Field>;
  /** While several are selected, whether this one is. */
  readonly choose?: ReactNode;
}) {
  const panel = usePanel();
  const object = { ...place, object: row.id };
  const isRemoved = usePart((state) => state.drafts.has(keyOf(object, REMOVED)));
  const unsaved = usePart((state) => isDrafted(state, { ...place, object: row.id }));
  const more = columns
    .filter(({ narrow }) => !narrow)
    .slice(0, 2)
    .filter(({ field }) => field.path !== told);
  const line = (
    <tr
      className="sp-link-row"
      data-state={isRemoved ? 'removed' : undefined}
      data-id={row.id}
      data-drop={drop}
      data-dragged={dragged ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      {choose}
      {grip}
      <th scope="row">
        <a
          id={linkId(row.id)}
          href={addressOf({ ...place, object: row.id })}
          draggable={false}
          onClick={() => (visited = row.id)}
        >
          {row.title}
        </a>
        {isRemoved ? (
          <span className="sp-unsaved sp-above">
            {' '}
            {t('Is removed when you save')}{' '}
            <TextButton
              label={t('Keep {title}', { title: row.title })}
              onClick={() => panel.undo(keyOf(object, REMOVED))}
            >
              {t('Keep it')}
            </TextButton>
          </span>
        ) : (
          (note ?? unsaved) && <span className="sp-unsaved"> {note ?? t('Not saved yet')}</span>
        )}
        <span className="sp-narrow">
          {more
            .map((column) => cell(row, column))
            .filter(Boolean)
            .join(' · ')}
        </span>
      </th>
      {columns.map((column) => {
        const { path } = column.field;
        const field = isRemoved || !canEdit(row, path) ? undefined : edited.get(path);
        return (
          <td
            key={path}
            data-numeric={column.numeric ? '' : undefined}
            data-wide={column.narrow ? undefined : ''}
          >
            {field ? (
              <EditCell field={field} where={{ place: object, home: place, where: row.title }} />
            ) : (
              cell(row, column)
            )}
          </td>
        );
      })}
      {menu}
    </tr>
  );
  if (!edited.size) return line;
  return (
    <>
      {line}
      <Problems place={object} />
    </>
  );
}

const NO_FIELDS: ReadonlyMap<string, Field> = new Map();

/** Without a version nobody could tell whether somebody else has changed it. */
const canEdit = ({ cells }: Row, path: string): boolean =>
  (cells.get(path)?.version ?? UNKNOWN) !== UNKNOWN;

function Problems({ place }: { readonly place: Place }) {
  const prefix = `${keyOf(place)}\n`;
  const problems = useEntries().filter(
    ({ key, issue, draft }) =>
      key.startsWith(prefix) &&
      !draft.move &&
      (issue === 'conflict' || issue === 'mistake' || issue === 'unadded' || issue === 'refused'),
  );
  return problems.map((entry) => <Problem key={entry.key} entry={entry} />);
}

const factsOf = (row: Row, columns: readonly Column[]) =>
  columns.flatMap((column) => {
    const value = cell(row, column);
    const { path, title } = column.field;
    return value
      ? [{ id: path, label: title, value: column.unit ? `${value} ${column.unit}` : value }]
      : [];
  });

type ObjectProps = {
  readonly row: Row;
  readonly columns: readonly Column[];
  readonly place: Place;
};

/** One object as a card. All of it leads to its page. */
export function ObjectCard({ row, columns, place }: ObjectProps) {
  const unsaved = usePart((state) => isDrafted(state, { ...place, object: row.id }));
  return (
    <Card
      className="sp-object-card sp-link-row"
      headingAs="h2"
      heading={
        <a
          id={linkId(row.id)}
          href={addressOf({ ...place, object: row.id })}
          onClick={() => (visited = row.id)}
        >
          {row.title}
        </a>
      }
    >
      {row.help !== undefined && <p className="sp-help">{row.help}</p>}
      {unsaved && <p className="sp-unsaved">{t('Not saved yet')}</p>}
      <DescriptionList compact items={factsOf(row, columns)} />
    </Card>
  );
}

/** One object in the narrow list beside the one that is open. */
export function ObjectLink({
  row,
  columns,
  place,
  query,
  isOpen,
}: ObjectProps & {
  /** What the list was searched for, which stays. */
  readonly query: URLSearchParams;
  readonly isOpen: boolean;
}) {
  const unsaved = usePart((state) => isDrafted(state, { ...place, object: row.id }));
  const [first] = columns;
  const search = new URLSearchParams(query);
  search.delete('at');
  return (
    <li>
      <SidebarItem
        href={addressOf({ ...place, object: row.id }, search)}
        aria-current={isOpen ? 'page' : undefined}
      >
        <span className="sp-object-link">
          <span>{row.title}</span>
          <span className="sp-help">
            {unsaved ? t('Not saved yet') : first && cell(row, first)}
          </span>
        </span>
      </SidebarItem>
    </li>
  );
}

function isDrafted({ drafts }: State, place: Place): boolean {
  const prefix = `${keyOf(place)}\n`;
  return [...drafts].some(([key, { move }]) => move?.kind !== 'shifted' && key.startsWith(prefix));
}
