import { ActiveFilters } from '@slop2gether/react/active-filters';
import { Combobox } from '@slop2gether/react/combobox';
import { useRef } from 'react';
import { nameOf, texts, withTexts } from '../values.ts';
import { attributes, type ControlProps } from './kind.ts';
import { useOptions } from './use-options.ts';
import { t } from '../text.ts';

export function PeopleControl({ field, place, value, names, set, ...props }: ControlProps) {
  const search = useRef<HTMLInputElement>(null);
  const { load, choose } = useOptions(place, field, set);
  const people = texts(value);
  return (
    <div className="sp-people">
      <ActiveFilters
        aria-label={field.title}
        filters={people.map((person) => ({ id: person, label: nameOf(person, names) }))}
        removeLabel={({ label }) =>
          t('Take {label} away from {title}', { label, title: field.title })
        }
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
        aria-label={t('Add to {title}', { title: field.title })}
        {...attributes(props)}
        placeholder={t('Add player or group')}
        options={[]}
        loadOptions={load}
        debounceMs={200}
        emptyMessage={t('Your server knows nobody with this name.')}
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
