import { ActiveFilters } from '@slop2gether/react/active-filters';
import { Combobox } from '@slop2gether/react/combobox';
import { useRef } from 'react';
import type { Value } from '../protocol.ts';
import { items, nameOf, same, texts, withTexts } from '../values.ts';
import { map, text, shapeOf } from '../read/parts.ts';
import { type ControlProps, fieldKind } from './kind.ts';
import { useOptions } from './use-options.ts';

const has = (list: readonly Value[], one: Value) => list.some((other) => same(one, other));

function PeopleControl({ field, place, value, names, set, id, describedBy }: ControlProps) {
  const search = useRef<HTMLInputElement>(null);
  const { load, choose } = useOptions(place, field.path, set);
  const people = texts(value);
  return (
    <div className="sp-people">
      <ActiveFilters
        aria-label={field.title}
        filters={people.map((person) => ({ id: person, label: nameOf(person, names) }))}
        removeLabel={({ label }) => `Take ${label} away from ${field.title}`}
        emptyFocusRef={search}
        onRemove={(person) =>
          set(
            withTexts(
              value,
              people.filter((one) => one !== person),
            ),
          )
        }
      />
      <Combobox
        ref={search}
        id={id}
        aria-label={`Add to ${field.title}`}
        aria-describedby={describedBy}
        placeholder="Add player or group"
        options={[]}
        loadOptions={load}
        debounceMs={200}
        emptyMessage="Your server knows nobody with this name."
        value=""
        onValueChange={(person) => {
          if (person && !people.includes(person)) {
            choose(withTexts(value, [...people, person]), person);
          }
        }}
      />
    </div>
  );
}

/** Players and groups. Two people can add one each at the same time, so single entries are sent. */
export const people = fieldKind({
  read: (raw, base) => {
    const { is, shape } = shapeOf(raw);
    const of = map(shape, 'of');
    return is === 'list' && of && text(of, 'is') === 'player' ? base : null;
  },
  show: (_, value, names) =>
    texts(value)
      .map((one) => nameOf(one, names))
      .join(', ') || 'nobody',
  join: (was, mine, now) => {
    const [old, wanted, present] = [items(was), items(mine), items(now)];
    return [
      ...present.filter((one) => has(wanted, one) || !has(old, one)),
      ...wanted.filter((one) => !has(old, one) && !has(present, one)),
    ];
  },
  parts: (was, mine) => ({
    add: items(mine).filter((one) => !has(items(was), one)),
    take: items(was).filter((one) => !has(items(mine), one)),
  }),
  named: () => true,
  wide: true,
  Control: PeopleControl,
});
