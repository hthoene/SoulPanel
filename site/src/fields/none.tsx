import { Checkbox } from '@slop2gether/react/checkbox';
import type { ReactNode } from 'react';
import type { Field, Value } from '../protocol.ts';
import { same } from '../values.ts';
import { t } from '../text.ts';

/** A control with the value that means "none" as a box to tick below it. */
export function WithNone({
  field,
  value,
  id,
  other,
  set,
  children,
}: {
  readonly field: Field;
  readonly value: Value;
  readonly id: string;
  /** What comes back when the box is cleared. */
  readonly other: Value;
  readonly set: (value: Value) => void;
  readonly children: ReactNode;
}) {
  const { none, noneTitle = t('None'), default: standard } = field;
  if (none === undefined) return children;
  return (
    <div className="sp-number">
      {children}
      <label className="sp-check">
        <Checkbox
          checked={same(value, none)}
          aria-describedby={`${id}-title`}
          onChange={(event) =>
            set(
              event.currentTarget.checked
                ? none
                : standard !== undefined && !same(standard, none)
                  ? standard
                  : other,
            )
          }
        />
        {noneTitle}
      </label>
    </div>
  );
}
