import { Checkbox } from '@slop2gether/react/checkbox';
import { NumberField as Input } from '@slop2gether/react/number-field';
import { getFieldText } from '@slop2gether/theme/components/formatted-field.mjs';
import { useState } from 'react';
import type { Field, Value } from '../protocol.ts';
import { given, number as numberAt, text, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { numbers, same, textOf, typedNumber } from '../values.ts';
import { attributes, type ControlProps, fieldKind } from './kind.ts';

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
const STEPS = 10_000;

const isNumber = (value: Value): value is number | bigint =>
  typeof value === 'number' || typeof value === 'bigint';

const written = (value: number | bigint, digits: number, useGrouping = true) =>
  new Intl.NumberFormat('en', {
    useGrouping,
    minimumFractionDigits: digits,
    maximumFractionDigits: Math.max(digits, 6),
  }).format(value);

/** One beyond what counts exactly is none that anybody could type past. */
function bound(shape: Fields, name: string): number | undefined {
  const value = numberAt(shape, name);
  return value !== undefined && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : undefined;
}

export function rangeText({ from, to, decimals }: NumberField): string {
  const kind = decimals ? 'a number' : 'a whole number';
  if (from !== undefined && to !== undefined) {
    return `${kind} from ${numbers.format(from)} to ${numbers.format(to)}`;
  }
  if (from !== undefined) return `${kind}, ${numbers.format(from)} or more`;
  if (to !== undefined) return `${kind}, ${numbers.format(to)} or less`;
  return kind;
}

function NumberControl(props: ControlProps<NumberField>) {
  const { field, value, set, id } = props;
  const { from, to, unit, none, noneTitle = 'None', decimals } = field;
  const isNone = none !== undefined && same(value, none);
  const [typed, setTyped] = useState<{ readonly text: string; readonly value: Value }>();
  let shown = isNone || value === null ? '' : textOf(value);
  if (!isNone && isNumber(value)) shown = written(value, field.digits, false);
  // While somebody types, 1.0 on the way to 1.05 stays as it is.
  if (typed && same(typed.value, value)) shown = typed.text;
  const isLarge = (to ?? Infinity) > STEPS || decimals > 0;

  const input = (
    <Input
      {...attributes(props)}
      lang="en"
      autoComplete="off"
      value={shown}
      min={none === from && from !== undefined ? from + 1 : from}
      max={to}
      step={Number(`1e-${decimals}`)}
      unit={unit}
      steppers={!isLarge}
      grouping={isLarge}
      placeholder={shown === '' ? field.noneTitle : undefined}
      decreaseLabel={`Decrease ${field.title}`}
      increaseLabel={`Increase ${field.title}`}
      // Not onChange: what is no number has the value '', so React sees no change from an empty field.
      onInput={({ currentTarget }) => {
        const plain = currentTarget.value;
        const text = plain || getFieldText(currentTarget);
        const next = plain ? typedNumber(plain) : text || null;
        setTyped({ text, value: next });
        set(next);
      }}
      onBlur={() => setTyped(undefined)}
    />
  );
  if (none === undefined) return input;
  return (
    <div className="sp-number">
      {input}
      <label className="sp-check">
        <Checkbox
          checked={isNone}
          aria-describedby={`${id}-title`}
          onChange={(event) =>
            set(
              event.currentTarget.checked
                ? none
                : field.default !== undefined && !same(field.default, none)
                  ? field.default
                  : Math.max(from ?? 1, 1),
            )
          }
        />
        {noneTitle}
      </label>
    </div>
  );
}

export const number = fieldKind<NumberField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    if (kind !== 'whole' && kind !== 'decimal') return null;
    const named = kind === 'whole' ? 0 : numberAt(shape, 'decimals');
    const digits = Math.min(Math.max(Math.trunc(named ?? 0), 0), 12);
    return {
      ...base,
      digits,
      decimals: named === undefined ? 6 : digits,
      ...given({
        from: bound(shape, 'from'),
        to: bound(shape, 'to'),
        unit: text(raw, 'unit'),
      }),
    };
  },
  show: ({ digits, unit }, value) => {
    if (!isNumber(value)) return `“${textOf(value)}”`;
    return unit ? `${written(value, digits)} ${unit}` : written(value, digits);
  },
  mistake: (field, value) => {
    const { from = -Infinity, to = Infinity, decimals } = field;
    const plain = typeof value === 'bigint' ? Number(value) : value;
    const fits =
      typeof plain === 'number' &&
      plain >= from &&
      plain <= to &&
      Math.abs(plain - Number(plain.toFixed(decimals))) < 1e-9;
    return fits ? undefined : `Type ${rangeText(field)}.`;
  },
  Control: NumberControl,
});
