import { RangeSlider } from '@slop2gether/react/range-slider';
import { record } from '../values.ts';
import { t } from '../text.ts';
import type { ControlProps } from './kind.ts';
import { showNumber } from './number.ts';
import { NumberControl } from './number-view.tsx';
import { type RangeField, readEnds } from './range.ts';

export default function RangeControl(props: ControlProps<RangeField>) {
  const { field, value, set, id } = props;
  const [first, second] = field.ends;
  const [from, to] = readEnds(value);
  const change = (next: { from?: typeof from; to?: typeof to }) =>
    set({ ...record(value), from, to, ...next });
  const [least, most] = [first.from, second.to];
  return (
    <div className="sp-range">
      <div className="sp-pair">
        {[first, second].map((end, index) => (
          <label key={end.path} className="sp-part">
            <span>{end.title}</span>
            <NumberControl
              {...props}
              plain
              id={index ? `${id}-to` : id}
              field={end}
              value={index ? to : from}
              set={(next) => change(index ? { to: next } : { from: next })}
            />
          </label>
        ))}
      </div>
      {least !== undefined &&
        most !== undefined &&
        least < most &&
        typeof from === 'number' &&
        typeof to === 'number' &&
        from <= to && (
          <RangeSlider
            legend={<span className="s2g-visually-hidden">{field.title}</span>}
            lowerLabel={t('From')}
            upperLabel={t('To')}
            min={least}
            max={most}
            minSpan={field.least}
            step={first.decimals === 0 ? 1 : Number(`1e-${Math.max(first.digits, 1)}`)}
            value={{ lower: Math.max(from, least), upper: Math.min(to, most) }}
            formatValue={(one) => showNumber(first, one)}
            onValueChange={({ lower, upper }) => change({ from: lower, to: upper })}
          />
        )}
    </div>
  );
}
