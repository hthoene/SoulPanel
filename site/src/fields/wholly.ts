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
  if (value === null) return show(field, value, names);
  const isList = Array.isArray(value);
  const isRecord = typeof value === 'object' && !isList && !(value instanceof Uint8Array);
  const each = (part: Field | undefined, one: Value) =>
    part ? wholly(part, one, names) : plainly(one, names);
  switch (field.kind) {
    case 'mc-text':
      return exactly(textOf(value)) || t('empty');
    case 'switch':
      return typeof value === 'boolean' ? show(field, value, names) : plainly(value, names);
    case 'choices':
    case 'people':
      return isList && items(value).every((one) => typeof one === 'string')
        ? exactly(show(field, value, names))
        : plainly(value, names);
    case 'list': {
      if (!isList) return plainly(value, names);
      const { of } = field as ListField;
      return (
        items(value)
          .map((one) => each(of, one))
          .join(', ') || t('empty')
      );
    }
    case 'record':
    case 'table-of-values': {
      if (!isRecord) return plainly(value, names);
      const { parts = [] } = field as Partial<RecordField>;
      const { of } = field as Partial<MapField>;
      const all = Object.entries(record(value))
        .map(([name, one]) => {
          const part = parts.find(({ path }) => path === name);
          return `${exactly(part?.title ?? name)}: ${each(part ?? of, one)}`;
        })
        .join(', ');
      return all || t('empty');
    }
    default:
      return exactly(show(field, value, names));
  }
}
