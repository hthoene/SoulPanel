import type { Field, Value } from '../protocol.ts';
import { given, number as numberAt, text, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { textOf } from '../values.ts';
import { early, fieldKind } from './kind.ts';
import { number as write, t } from '../text.ts';

export type NumberField = Field & {
  readonly from?: number;
  readonly to?: number;
  /** The most decimals a value can have. */
  readonly decimals: number;
  /** So many are always shown. */
  readonly digits: number;
  readonly unit?: string;
};

/** Above this a number is easier to type than to step to, and hard to read without commas. */
export const isNumber = (value: Value): value is number | bigint =>
  typeof value === 'number' || typeof value === 'bigint';

const written = (value: number | bigint, digits: number) =>
  write(value, { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 6) });

/** As the input takes it, in whatever language it shows it. */
export const plainly = (value: number | bigint, digits: number) =>
  typeof value === 'bigint'
    ? String(value)
    : Number.isInteger(value) && !digits
      ? String(value)
      : new Intl.NumberFormat('en', {
          useGrouping: false,
          minimumFractionDigits: digits,
          maximumFractionDigits: Math.max(digits, 6),
        }).format(value);

/** One beyond what counts exactly is none that anybody could type past. */
function bound(shape: Fields, name: string): number | undefined {
  const value = numberAt(shape, name);
  return value !== undefined && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : undefined;
}

export function rangeText({ from, to, decimals }: NumberField): string {
  if (from !== undefined && to !== undefined) {
    return decimals
      ? t('Type a number from {from} to {to}.', { from, to })
      : t('Type a whole number from {from} to {to}.', { from, to });
  }
  if (from !== undefined) {
    return decimals
      ? t('Type a number, {from} or more.', { from })
      : t('Type a whole number, {from} or more.', { from });
  }
  if (to !== undefined) {
    return decimals
      ? t('Type a number, {to} or less.', { to })
      : t('Type a whole number, {to} or less.', { to });
  }
  return decimals ? t('Type a number.') : t('Type a whole number.');
}

export function readNumber(raw: Fields, base: Field): NumberField | null {
  const { kind, shape } = shapeOf(raw);
  if (kind !== 'whole' && kind !== 'decimal') return null;
  const named = kind === 'whole' ? 0 : numberAt(shape, 'decimals');
  const digits = Math.min(Math.max(Math.trunc(named ?? 0), 0), 12);
  return {
    ...base,
    digits,
    decimals: named === undefined ? 6 : digits,
    ...given({ from: bound(shape, 'from'), to: bound(shape, 'to'), unit: text(raw, 'unit') }),
  };
}

export function showNumber({ digits, unit }: NumberField, value: Value): string {
  if (!isNumber(value)) return t('“{text}”', { text: textOf(value) });
  return unit ? `${written(value, digits)} ${unit}` : written(value, digits);
}

export function numberMistake(field: NumberField, value: Value): string | undefined {
  const { from = -Infinity, to = Infinity, decimals } = field;
  const plain = typeof value === 'bigint' ? Number(value) : value;
  const fits =
    typeof plain === 'number' &&
    plain >= from &&
    plain <= to &&
    Math.abs(plain - Number(plain.toFixed(decimals))) < 1e-9;
  return fits ? undefined : rangeText(field);
}

export const startNumber = ({ from = -Infinity, to = Infinity }: NumberField): number =>
  Math.min(Math.max(0, from), to);

export const number = fieldKind<NumberField>({
  read: readNumber,
  show: showNumber,
  mistake: numberMistake,
  start: startNumber,
  Control: early((all) => all.NumberControl),
});
