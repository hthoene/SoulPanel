import { Checkbox } from '@slop2gether/react/checkbox';
import { ChoiceCard } from '@slop2gether/react/choice-card';
import { Combobox } from '@slop2gether/react/combobox';
import { MultiSelect } from '@slop2gether/react/multi-select';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { Select } from '@slop2gether/react/select';
import type { Option } from '../protocol.ts';
import { items, nameOf, textOf, texts, withTexts } from '../values.ts';
import { type ChoiceField, isExplained, isShort, isTicked } from './choice.ts';
import { attributes, type ControlProps } from './kind.ts';
import { useOptions } from './use-options.ts';
import { later, plural, t } from '../text.ts';

function Cards({ field, value, set, id, ...props }: ControlProps<ChoiceField>) {
  const { options, none = null, noneTitle = t('Not set'), optional } = field;
  const chosen = value === none ? null : textOf(value);
  const hasNone = field.none !== undefined || field.noneTitle !== undefined || optional;
  return (
    <div
      className="sp-cards"
      role="radiogroup"
      aria-label={field.title}
      aria-describedby={props['aria-describedby']}
    >
      {hasNone && (
        <ChoiceCard
          type="radio"
          name={id}
          label={noneTitle}
          checked={chosen === null || chosen === ''}
          onChange={() => set(none)}
        />
      )}
      {options.map(({ value: one, label: title, help }, index) => (
        <ChoiceCard
          key={one}
          type="radio"
          id={index ? undefined : id}
          name={id}
          label={title}
          {...(help !== undefined && { description: help })}
          checked={chosen === one}
          onChange={() => set(one)}
        />
      ))}
    </div>
  );
}

function Ticks({ field, value, set, id, ...props }: ControlProps<ChoiceField>) {
  const chosen = texts(value);
  const known = new Set(field.options.map((option) => option.value));
  // A word of a newer version of the plugin can be taken away as well.
  const others = chosen.filter((one) => !known.has(one)).map((one) => ({ value: one, label: one }));
  const all: readonly Option[] = [...field.options, ...others];
  return (
    <div
      className="sp-ticks"
      role="group"
      aria-label={field.title}
      aria-describedby={props['aria-describedby']}
    >
      {all.map(({ value: one, label: title, help }, index) => (
        <label key={one} className="sp-check" title={help}>
          <Checkbox
            id={index ? undefined : id}
            checked={chosen.includes(one)}
            onChange={(event) => {
              const wanted = event.currentTarget.checked
                ? [...chosen, one]
                : chosen.filter((other) => other !== one);
              const next = withTexts(value, wanted);
              set(!items(next).length && field.optional ? null : next);
            }}
          />
          {title}
        </label>
      ))}
    </div>
  );
}

export function ChoiceControl(props: ControlProps<ChoiceField>) {
  const { field, value, names, set, id, place } = props;
  const { options, none = null, noneTitle = t('Not set'), ask } = field;
  const chosen = value === none || value === null ? '' : textOf(value);
  const { load, choose } = useOptions(place, field, set);
  if (isExplained(field)) return <Cards {...props} />;
  if (isShort(field)) {
    return (
      <SegmentedControl
        id={id}
        label={field.title}
        aria-describedby={props['aria-describedby']}
        items={options}
        value={chosen}
        onValueChange={set}
      />
    );
  }
  const known = options.some((option) => option.value === chosen);
  // A word of a newer version of the plugin stays what it is until somebody chooses another.
  const all =
    chosen && !known ? [...options, { value: chosen, label: nameOf(chosen, names) }] : options;
  if (!ask && options.length <= 12) {
    return (
      <Select
        {...attributes(props)}
        value={chosen}
        onChange={(event) =>
          set(event.currentTarget.value === '' ? none : event.currentTarget.value)
        }
      >
        {(field.none !== undefined || field.noneTitle !== undefined || !chosen) && (
          <option value="">{noneTitle}</option>
        )}
        {all.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    );
  }
  return (
    <Combobox
      {...attributes(props)}
      options={all}
      {...(ask && { loadOptions: load, debounceMs: 200 })}
      value={chosen}
      placeholder={noneTitle}
      clearLabel={t('Clear {title}', { title: field.title })}
      onValueChange={(next) => (next && ask ? choose(next, next) : set(next === '' ? none : next))}
    />
  );
}

export function ChoicesControl(props: ControlProps<ChoiceField>) {
  const { field, value, set, place } = props;
  const { load, choose } = useOptions(place, field, set);
  const unknown = items(value).length - texts(value).length;

  return (
    <div>
      {isTicked(field) ? (
        <Ticks {...props} />
      ) : (
        <MultiSelect
          {...attributes(props)}
          options={
            field.ask
              ? texts(value).map((one) => ({ value: one, label: nameOf(one, props.names) }))
              : field.options
          }
          {...(field.ask && { loadOptions: load, debounceMs: 200 })}
          value={texts(value)}
          placeholder={t('Add …')}
          onValueChange={(next) => {
            const wanted = withTexts(value, next);
            const isEmpty = !items(wanted).length && field.optional;
            choose(isEmpty ? null : wanted, ...next);
          }}
        />
      )}
      {unknown > 0 && (
        <p className="sp-help">
          {plural(
            unknown,
            '{n} more value needs a newer SoulPanel site. Nothing changes there.',
            '{n} more values need a newer SoulPanel site. Nothing changes there.',
          )}
        </p>
      )}
    </div>
  );
}

const THREE_WAY = [
  { value: '', label: later('Not set') },
  { value: 'allow', label: later('Allow') },
  { value: 'deny', label: later('Deny') },
];

export function ThreeWayControl({ field, value, set, id, ...props }: ControlProps<ChoiceField>) {
  return (
    <SegmentedControl
      id={id}
      label={field.title}
      aria-describedby={props['aria-describedby']}
      items={THREE_WAY.map((one) => ({ ...one, label: t(one.label) }))}
      value={typeof value === 'string' ? value : ''}
      onValueChange={(next) => set(next || null)}
    />
  );
}
