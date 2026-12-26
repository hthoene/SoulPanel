import type { KeyboardEvent, ReactNode } from 'react';
import { kindOf, show } from '../fields/register.ts';
import { type State, usePart } from '../panel.ts';
import type { Place, Row, Value } from '../protocol.ts';
import { addressOf } from '../route.ts';
import { keyOf, nameOf, textOf } from '../values.ts';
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
}) {
  const unsaved = usePart((state) => isDrafted(state, { ...place, object: row.id }));
  const more = columns
    .filter(({ narrow }) => !narrow)
    .slice(0, 2)
    .filter(({ field }) => field.path !== told);
  return (
    <tr
      className="sp-link-row"
      data-id={row.id}
      data-drop={drop}
      data-dragged={dragged ? '' : undefined}
      onKeyDown={onKeyDown}
    >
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
        {(note ?? unsaved) && <span className="sp-unsaved"> {note ?? t('Not saved yet')}</span>}
        <span className="sp-narrow">
          {more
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
      {menu}
    </tr>
  );
}

function isDrafted({ drafts }: State, place: Place): boolean {
  const prefix = `${keyOf(place)}\n`;
  return [...drafts].some(([key, { move }]) => move?.kind !== 'shifted' && key.startsWith(prefix));
}
