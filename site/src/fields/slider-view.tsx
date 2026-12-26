import { Slider } from '@slop2gether/react/slider';
import { same } from '../values.ts';
import type { ControlProps } from './kind.ts';
import { showNumber } from './number.ts';
import { NumberControl } from './number-view.tsx';
import type { SliderField } from './slider.ts';

export default function SliderControl(props: ControlProps<SliderField>) {
  const { field, value, set, id } = props;
  const { from, to, none, marks, decimals, digits } = field;
  const isNone = none !== undefined && same(value, none);
  const at = typeof value === 'number' && !isNone ? Math.min(Math.max(value, from), to) : from;
  return (
    <div className="sp-slider">
      <NumberControl {...props} plain />
      <Slider
        label={field.title}
        aria-describedby={`${id}-title`}
        min={none === from ? from + 1 : from}
        max={to}
        step={decimals === 0 ? 1 : Number(`1e-${Math.max(digits, 1)}`)}
        marks={marks}
        showBounds
        value={at}
        formatValue={(one) => showNumber(field, one)}
        onChange={(event) => set(event.currentTarget.valueAsNumber)}
      />
    </div>
  );
}
