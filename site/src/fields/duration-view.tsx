import { Select } from '@slop2gether/react/select';
import { useState } from 'react';
import { same } from '../values.ts';
import { type DurationField, SECOND, type Unit, unitOf, UNITS } from './duration.ts';
import type { ControlProps } from './kind.ts';
import { WithNone } from './none.tsx';
import { NumberControl } from './number-view.tsx';
import { t } from '../text.ts';

export function DurationControl(props: ControlProps<DurationField>) {
  const { field, value, set, id } = props;
  const { none, per, from = 0 } = field;
  const isNone = none !== undefined && same(value, none);
  const seconds = typeof value === 'number' && !isNone ? value / per : undefined;
  const [chosen, setChosen] = useState<Unit>();
  const unit = chosen ?? unitOf(seconds ?? field.from ?? 0);
  // Of two units one is enough here: 90 seconds are 1.5 minutes.
  const { unit: _, none: _none, from: _from, to: _to, ...rest } = field;
  return (
    <WithNone
      field={field}
      value={value}
      id={id}
      other={Math.max(from, unit.seconds * per)}
      set={set}
    >
      <div className="sp-duration">
        <NumberControl
          {...props}
          plain
          field={{ ...rest, title: field.title, digits: 0, decimals: 3 }}
          value={isNone ? null : seconds === undefined ? value : seconds / unit.seconds}
          set={(next) => {
            setChosen(unit);
            // What it counts are whole ones, whatever the unit makes of it.
            const all = typeof next === 'number' ? next * unit.seconds * per : next;
            set(typeof all === 'number' && !field.decimals ? Math.round(all) : all);
          }}
        />
        <Select
          aria-label={t('Unit of {title}', { title: field.title })}
          value={unit.id}
          onChange={(event) => {
            const next = UNITS.find(({ id: one }) => one === event.currentTarget.value) ?? SECOND;
            setChosen(next);
            // The number stays, as somebody who has typed it means it.
            if (seconds !== undefined) set((seconds / unit.seconds) * next.seconds * per);
          }}
        >
          {UNITS.map(({ id: one, title }) => (
            <option key={one} value={one}>
              {title()}
            </option>
          ))}
        </Select>
      </div>
    </WithNone>
  );
}
