import type { Field } from '../protocol.ts';
import { given, maps, number as numberAt, shapeOf, text } from '../read/parts.ts';
import { record } from '../values.ts';
import { t } from '../text.ts';
import { fieldKind, late } from './kind.ts';
import { type NumberField, numberMistake, readNumber, showNumber, startNumber } from './number.ts';

/** `from` and `to` are names of the value; where a number may lie is said by `ends`. */
export type RangeField = Field & {
  readonly ends: readonly [from: NumberField, to: NumberField];
  /** The least distance between both. */
  readonly least: number;
};

export const readEnds = (value: Parameters<typeof record>[0]) => {
  const { from = null, to = null } = record(value);
  return [from, to] as const;
};

function wrong({ ends, least }: RangeField, value: Parameters<typeof record>[0]) {
  const both = readEnds(value);
  for (const [index, end] of ends.entries()) {
    const text = numberMistake(end, both[index] ?? null);
    if (text) return text;
  }
  const distance = Number(both[1]) - Number(both[0]);
  if (distance < 0) return t('The first number is larger than the second.');
  if (distance < least) return t('At least {least} between both.', { least });
  return undefined;
}

/** From one number to another. */
export const range = fieldKind<RangeField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    const parts = kind === 'record' ? maps(shape, 'fields') : [];
    const end = (name: string) => {
      const part = parts.find((one) => text(one, 'name') === name);
      return part && readNumber({ ...raw, ...part }, { ...base, ...titled(name) });
    };
    const [from, to] = [end('from'), end('to')];
    if (parts.length !== 2 || !from || !to) return null;
    return { ...base, ends: [from, to], least: numberAt(raw, 'least') ?? 0 };
  },
  show: ({ ends }, value) => {
    const [from, to] = readEnds(value);
    return t('{from} to {to}', { from: showNumber(ends[0], from), to: showNumber(ends[1], to) });
  },
  mistake: wrong,
  start: ({ ends }) => ({ from: startNumber(ends[0]), to: ends[1].to ?? startNumber(ends[1]) }),
  Control: late(() => import('./range-view.tsx')),
});

const titled = (name: string) =>
  given({ path: name, title: name === 'from' ? t('From') : t('To') });
