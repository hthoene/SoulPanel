import type { Field, Names, Value } from '../protocol.ts';
import { t } from '../text.ts';
import { exactly, items, nameOf, record, textOf } from '../values.ts';
import type { ListField } from './list.ts';
import type { RecordField } from './record.ts';
import { show } from './register.ts';
import type { MapField } from './table-of-values.ts';

/** What has no description, as it is. */
export const plainly = (value: Value, names: Names): string =>
  exactly(nameOf(textOf(value), names));

/**
 * A value in words that leave nothing out, for somebody who decides about what others want: every
 * entry and part, a text of the game as it is written, and what is of another type as it is.
 */
export function wholly(field: Field, value: Value, names: Names): string {
  const lines = linesOf(field, value, names);
  return lines ? lines.join(', ') || t('empty') : whole(field, value, names);
}

/** The entries of a list and the parts of a record, each whole. `undefined`: it has none. */
export function linesOf(field: Field, value: Value, names: Names): readonly string[] | undefined {
  const each = (part: Field | undefined, one: Value) =>
    part ? wholly(part, one, names) : plainly(one, names);
  if (Array.isArray(value)) {
    if (field.kind !== 'list') return undefined;
    const { of } = field as ListField;
    return items(value).map((one) => each(of, one));
  }
  if (!['record', 'table-of-values'].includes(field.kind)) return undefined;
  if (value === null || typeof value !== 'object' || value instanceof Uint8Array) return undefined;
  const { parts = [] } = field as Partial<RecordField>;
  const { of } = field as Partial<MapField>;
  return Object.entries(record(value)).map(([name, one]) => {
    const part = parts.find(({ path }) => path === name);
    return `${exactly(part?.title ?? name)}: ${each(part ?? of, one)}`;
  });
}

function whole(field: Field, value: Value, names: Names): string {
  if (value === null) return show(field, value, names);
  switch (field.kind) {
    case 'mc-text':
      return exactly(textOf(value)) || t('empty');
    case 'switch':
      return typeof value === 'boolean' ? show(field, value, names) : plainly(value, names);
    case 'choices':
    case 'people':
      return Array.isArray(value) && items(value).every((one) => typeof one === 'string')
        ? exactly(show(field, value, names))
        : plainly(value, names);
    case 'list':
    case 'record':
    case 'table-of-values':
      return plainly(value, names);
    default:
      return exactly(show(field, value, names));
  }
}
