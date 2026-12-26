import { list } from '../read/parts.ts';
import { fieldKind, late } from './kind.ts';
import { type NumberField, numberMistake, readNumber, showNumber, startNumber } from './number.ts';

export type SliderField = NumberField & {
  readonly from: number;
  readonly to: number;
  readonly marks: readonly number[];
};

/** A number where the feeling counts more than the digits. It can still be typed. */
export const slider = fieldKind<SliderField>({
  read: (raw, base) => {
    const field = readNumber(raw, base);
    if (field?.from === undefined || field.to === undefined || field.from >= field.to) return null;
    const { from, to } = field;
    const marks = list(raw, 'marks').filter((one) => typeof one === 'number');
    return { ...field, from, to, marks: marks.filter((one) => one > from && one < to) };
  },
  show: showNumber,
  mistake: numberMistake,
  start: startNumber,
  Control: late(() => import('./slider-view.tsx')),
});
