import type { Field, Value } from '../protocol.ts';
import { given, shapeOf, text } from '../read/parts.ts';
import { locale, t } from '../text.ts';
import { textOf } from '../values.ts';
import { fieldKind, late } from './kind.ts';

export type DateField = Field & {
  readonly from?: string;
  readonly to?: string;
  /** The time zone it is meant in, in words. */
  readonly zone?: string;
};

const PATTERNS: Readonly<Record<string, RegExp>> = {
  date: /^\d{4}-\d\d-\d\d$/,
  time: /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/,
  'date-time': /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/,
};

/** As people write it. What is no date stays as it is. */
function written(kind: string, value: string): string {
  if (!PATTERNS[kind]?.test(value)) return value;
  const at = new Date(
    kind === 'time' ? `1970-01-01T${value}` : kind === 'date' ? `${value}T00:00` : value,
  );
  if (Number.isNaN(at.getTime())) return value;
  return new Intl.DateTimeFormat(locale(), {
    ...(kind !== 'time' && { dateStyle: 'medium' }),
    ...(kind !== 'date' && { timeStyle: 'short' }),
  }).format(at);
}

function mistake({ kind, from, to }: DateField, value: Value): string | undefined {
  const typed = textOf(value);
  const [day] = typed.split('T');
  const isDay = kind === 'time' || !Number.isNaN(Date.parse(`${day}T00:00`));
  if (!PATTERNS[kind]?.test(typed) || !isDay) {
    if (kind === 'time') return t('Type a time of day, such as 18:30.');
    return kind === 'date' ? t('Choose a day.') : t('Choose a day and a time.');
  }
  // Written like this, the later one is the larger text.
  if (from !== undefined && typed < from)
    return t('Not before {from}.', { from: written(kind, from) });
  if (to !== undefined && typed > to) return t('Not after {to}.', { to: written(kind, to) });
  return undefined;
}

/** A day `2027-06-01`, a time of day `18:30`, or both `2027-06-01T18:30`. */
export const date = fieldKind<DateField>({
  read: (raw, base) =>
    ['text', 'checked'].includes(shapeOf(raw).kind)
      ? {
          ...base,
          ...given({ from: text(raw, 'from'), to: text(raw, 'to'), zone: text(raw, 'zone') }),
        }
      : null,
  show: ({ kind }, value) => written(kind, textOf(value)),
  mistake,
  Control: late(() => import('./date-view.tsx')),
});
