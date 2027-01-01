import type { Field, Value } from '../protocol.ts';
import { map, maps, shapeOf, text } from '../read/parts.ts';
import { record as partsIn, textOf } from '../values.ts';
import { t } from '../text.ts';
import { fieldKind, late } from './kind.ts';
import { mistakeIn, readPart, startOf } from './part.tsx';
import { kindOf, show } from './register.ts';

export type RecordField = Field & { readonly parts: readonly Field[] };

/** So many parts are named in a summary, in the order of the owner. */
const NAMED = 3;

export const recordOf = (parts: readonly Field[]): Value =>
  Object.fromEntries(
    parts.flatMap((part) => {
      const value = startOf(part);
      return value === null && part.optional ? [] : [[part.path, value]];
    }),
  );

/** One value made of several with fixed names, such as an item and how many of it. */
export const record = fieldKind<RecordField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    if (kind !== 'record') return null;
    const parts = maps(shape, 'fields').flatMap((one) => {
      const name = text(one, 'name');
      return name === undefined ? [] : [readPart(name, map(one, 'shape'), one)];
    });
    return parts.length ? { ...base, parts } : null;
  },
  show: ({ parts }, value, names) => {
    const own = partsIn(value);
    const said = parts.flatMap((part) => {
      const one = own[part.path] ?? null;
      if (one === null || textOf(one) === '') return [];
      return kindOf(part)?.Control && part.kind === 'switch'
        ? one === true
          ? [part.title]
          : []
        : [show(part, one, names)];
    });
    return said.slice(0, NAMED).join(' · ') || t('empty');
  },
  mistake: ({ parts }, value) => {
    const own = partsIn(value);
    return mistakeIn(parts.map((field) => ({ field, value: own[field.path] ?? null })));
  },
  start: ({ parts }) => recordOf(parts),
  wide: true,
  inner: ({ parts }) => parts,
  Control: late(() => import('./record-view.tsx')),
});
