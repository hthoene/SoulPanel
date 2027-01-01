import type { Field } from '../protocol.ts';
import { number, shapeOf, text } from '../read/parts.ts';
import { record } from '../values.ts';
import { plural, t } from '../text.ts';
import { fieldKind, late } from './kind.ts';
import { mistakeIn, partsOf, readPart } from './part.tsx';
import { show } from './register.ts';

export type MapField = Field & {
  readonly of: Field;
  readonly most: number;
  /** What the names are, such as "Group". */
  readonly nameTitle?: string;
};

const NAMED = 3;

/** Names somebody chooses, each with a value: a limit for each group. */
export const tableOfValues = fieldKind<MapField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    if (kind !== 'map') return null;
    const nameTitle = text(raw, 'name-title');
    return {
      ...base,
      of: readPart('', partsOf(shape), { title: t('Value'), unit: text(raw, 'unit') ?? null }),
      most: number(shape, 'most') ?? Infinity,
      ...(nameTitle !== undefined && { nameTitle }),
    };
  },
  show: ({ of }, value, names) => {
    const all = Object.entries(record(value));
    if (!all.length) return t('empty');
    if (all.length > NAMED) return plural(all.length, '{n} entry', '{n} entries');
    return all.map(([name, one]) => `${name}: ${show(of, one, names)}`).join(', ');
  },
  mistake: ({ of, most }, value) => {
    const all = Object.entries(record(value));
    if (all.length > most)
      return t('At most {most} entries, now {now}.', { most, now: all.length });
    return mistakeIn(all.map(([title, one]) => ({ field: { ...of, title }, value: one })));
  },
  start: () => ({}),
  wide: true,
  inner: ({ of }) => [of],
  Control: late(() => import('./table-of-values-view.tsx')),
});
