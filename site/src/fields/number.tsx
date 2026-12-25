import { AffixField } from '@slop2gether/react/affix-field';
import { Checkbox } from '@slop2gether/react/checkbox';
import { NumberField as Stepper } from '@slop2gether/react/number-field';
import { useState } from 'react';
import type { Field, Value } from '../protocol.ts';
import { given, number as numberAt, text, shapeOf } from '../read/parts.ts';
import { numbers, same, textOf, typedNumber } from '../values.ts';
import { attributes, type ControlProps, fieldKind } from './kind.ts';

export type NumberField = Field & {
  readonly from?: number;
  readonly to?: number;
  readonly decimals: number;
  readonly unit?: string;
};

/** Above this a number is easier to type than to step to, and hard to read without commas. */
const STEPS = 10_000;

const isNumber = (value: Value): value is number | bigint =>
  typeof value === 'number' || typeof value === 'bigint';

const written = (value: number | bigint, decimals: number) =>
  new Intl.NumberFormat('en', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: Math.max(decimals, 6),
  }).format(value);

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
  const shown = isNone || value === null ? '' : typeof value === 'number' ? value : textOf(value);
  const type = (typed: string) =>
    set(typed.trim() === '' ? (typed ? typed : null) : typedNumber(typed));
  return (
    <div className="sp-number">
      {(to ?? Infinity) > STEPS || decimals ? (
        <PlainNumber {...props} shown={shown} type={type} />
      ) : (
        <Stepper
          {...attributes(props)}
          value={shown}
          min={none === from && from !== undefined ? from + 1 : from}
          max={to}
          unit={unit}
          placeholder={isNone ? noneTitle : undefined}
          decreaseLabel={`Decrease ${field.title}`}
          increaseLabel={`Increase ${field.title}`}
          onChange={(event) => type(event.currentTarget.value)}
        />
      )}
      {none !== undefined && (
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
      )}
    </div>
  );
}

/** Shows commas while nobody types in it. */
function PlainNumber({
  shown,
  type,
  ...props
}: ControlProps<NumberField> & { shown: string | number; type: (text: string) => void }) {
  const { decimals, unit, noneTitle } = props.field;
  const [typing, setTyping] = useState<string>();
  return (
    <AffixField
      {...attributes(props)}
      inputMode={decimals ? 'decimal' : 'numeric'}
      autoComplete="off"
      suffixText={unit}
      placeholder={shown === '' ? noneTitle : undefined}
      value={typing ?? (typeof shown === 'number' ? written(shown, decimals) : shown)}
      onFocus={() => setTyping(String(shown))}
      onBlur={() => setTyping(undefined)}
      onChange={(event) => {
        setTyping(event.currentTarget.value);
        type(event.currentTarget.value);
      }}
    />
  );
}

export const number = fieldKind<NumberField>({
  read: (raw, base) => {
    const { is, shape } = shapeOf(raw);
    if (is !== 'whole' && is !== 'decimal') return null;
    return {
      ...base,
      decimals: is === 'whole' ? 0 : Math.min(Math.max(numberAt(shape, 'decimals') ?? 2, 0), 12),
      ...given({
        from: numberAt(shape, 'from'),
        to: numberAt(shape, 'to'),
        unit: text(raw, 'unit'),
      }),
    };
  },
  show: ({ decimals, unit }, value) => {
    if (!isNumber(value)) return `“${textOf(value)}”`;
    return unit ? `${written(value, decimals)} ${unit}` : written(value, decimals);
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
