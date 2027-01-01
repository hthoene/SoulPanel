import type { Field } from '../protocol.ts';
import { flag, number, shapeOf } from '../read/parts.ts';
import { items } from '../values.ts';
import { listed, plural, t } from '../text.ts';
import { fieldKind, late } from './kind.ts';
import { mistakeIn, partsOf, readPart } from './part.tsx';
import { show } from './register.ts';

export type ListField = Field & {
  /** What each entry is. Its title names one of them. */
  readonly of: Field;
  readonly most: number;
  /** Short texts stand side by side, everything else in rows. */
  readonly short: boolean;
};

const SHORT = 40;
/** So many are named in a summary. */
const NAMED = 4;

/** Several values of one kind, in the order people give them. */
export const list = fieldKind<ListField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    if (kind !== 'list') return null;
    const inner = partsOf(shape);
    const of = readPart('', inner, { title: t('Entry') });
    const isText = of.kind === 'text' && (number(inner ?? {}, 'most') ?? Infinity) <= SHORT;
    return {
      ...base,
      of,
      most: number(shape, 'most') ?? Infinity,
      short: isText && !flag(raw, 'rows'),
    };
  },
  show: ({ of }, value, names) => {
    const all = items(value);
    if (!all.length) return t('empty');
    if (all.length > NAMED) return plural(all.length, '{n} entry', '{n} entries');
    return listed(all.map((one) => show(of, one, names)));
  },
  mistake: ({ of, most }, value) => {
    const all = items(value);
    if (all.length > most)
      return t('At most {most} entries, now {now}.', { most, now: all.length });
    return mistakeIn(
      all.map((one, index) => ({
        field: { ...of, title: t('Entry {number}', { number: index + 1 }) },
        value: one,
      })),
    );
  },
  start: () => [],
  wide: true,
  inner: ({ of }) => [of],
  Control: late(() => import('./list-view.tsx')),
});
