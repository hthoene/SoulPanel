import { NumberField as Input } from '@slop2gether/react/number-field';
import { getFieldText } from '@slop2gether/theme/components/formatted-field.mjs';
import { useState } from 'react';
import type { Value } from '../protocol.ts';
import { same, textOf, typedNumber } from '../values.ts';
import { attributes, type ControlProps } from './kind.ts';
import { WithNone } from './none.tsx';
import { isNumber, type NumberField, plainly } from './number.ts';
import { locale, t } from '../text.ts';

const STEPS = 10_000;

/** `plain`: without the buttons for more and less, where something else does that. */
export function NumberControl({
  plain = false,
  ...props
}: ControlProps<NumberField> & { readonly plain?: boolean }) {
  const { field, value, set, id } = props;
  const { from, to, unit, none, decimals } = field;
  const isNone = none !== undefined && same(value, none);
  const [typed, setTyped] = useState<{ readonly text: string; readonly value: Value }>();
  let shown = isNone || value === null ? '' : textOf(value);
  if (!isNone && isNumber(value)) shown = plainly(value, field.digits);
  // While somebody types, 1.0 on the way to 1.05 stays as it is.
  if (typed && same(typed.value, value)) shown = typed.text;
  const isLarge = (to ?? Infinity) > STEPS || decimals > 0;

  const input = (
    <Input
      {...attributes(props)}
      lang={locale()}
      autoComplete="off"
      value={shown}
      min={none === from && from !== undefined ? from + 1 : from}
      max={to}
      step={Number(`1e-${decimals}`)}
      unit={unit}
      steppers={!isLarge && !plain}
      grouping={isLarge}
      placeholder={shown === '' ? field.noneTitle : undefined}
      decreaseLabel={t('Decrease {title}', { title: field.title })}
      increaseLabel={t('Increase {title}', { title: field.title })}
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
  return (
    <WithNone field={field} value={value} id={id} other={Math.max(from ?? 1, 1)} set={set}>
      {input}
    </WithNone>
  );
}
