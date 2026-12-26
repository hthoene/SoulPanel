import type { Value } from '../protocol.ts';
import { text } from '../read/parts.ts';
import { plural, t } from '../text.ts';
import { textOf } from '../values.ts';
import { early, fieldKind } from './kind.ts';
import { type NumberField, numberMistake, readNumber, startNumber } from './number.ts';

/** `per`: how many of what the value counts are one second. */
export type DurationField = NumberField & { readonly per: number };

const COUNTS: Readonly<Record<string, number>> = {
  seconds: 1,
  milliseconds: 1000,
  ticks: 20,
  minutes: 1 / 60,
};

export const UNITS = [
  {
    id: 'day',
    seconds: 86_400,
    title: () => t('days'),
    say: (n: number) => plural(n, '{n} day', '{n} days'),
  },
  {
    id: 'hour',
    seconds: 3600,
    title: () => t('hours'),
    say: (n: number) => plural(n, '{n} hour', '{n} hours'),
  },
  {
    id: 'minute',
    seconds: 60,
    title: () => t('minutes'),
    say: (n: number) => plural(n, '{n} minute', '{n} minutes'),
  },
  {
    id: 'second',
    seconds: 1,
    title: () => t('seconds'),
    say: (n: number) => plural(n, '{n} second', '{n} seconds'),
  },
] as const;
export type Unit = (typeof UNITS)[number];

export const SECOND = UNITS[3];

/** The largest unit a time is a whole number of. */
export const unitOf = (seconds: number): Unit =>
  UNITS.find((unit) => seconds !== 0 && Number.isInteger(seconds / unit.seconds)) ?? SECOND;

/** In at most two units, which is what people can picture. */
export function inWords(seconds: number): string {
  let left = Math.abs(seconds);
  const parts: string[] = [];
  for (const unit of UNITS) {
    const n = unit === SECOND ? Math.round(left * 1000) / 1000 : Math.floor(left / unit.seconds);
    left -= n * unit.seconds;
    if (n) parts.push(unit.say(n));
  }
  return `${seconds < 0 ? '-' : ''}${parts.join(' ') || SECOND.say(0)}`;
}

const show = (field: DurationField, value: Value): string =>
  typeof value === 'number' ? inWords(value / field.per) : textOf(value);

function mistake(field: DurationField, value: Value): string | undefined {
  if (!numberMistake(field, value)) return undefined;
  const [from, to] = [field.from, field.to].map((one) =>
    one === undefined ? undefined : show(field, one),
  );
  if (from !== undefined && to !== undefined) return t('From {from} to {to}.', { from, to });
  if (from !== undefined) return t('At least {from}.', { from });
  return to === undefined ? t('Type a number.') : t('At most {to}.', { to });
}

/** How long something takes: a number with its unit. */
export const duration = fieldKind<DurationField>({
  read: (raw, base) => {
    const field = readNumber(raw, base);
    const per = COUNTS[text(raw, 'per') ?? 'seconds'];
    return field && per !== undefined ? { ...field, per } : null;
  },
  show,
  mistake,
  start: startNumber,
  Control: early((all) => all.DurationControl),
});
