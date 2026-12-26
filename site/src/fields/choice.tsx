import { Combobox } from '@slop2gether/react/combobox';
import { MultiSelect } from '@slop2gether/react/multi-select';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { Select } from '@slop2gether/react/select';
import type { Field, Option } from '../protocol.ts';
import { flag, readOptions, type ShapeOf, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { items, nameOf, textOf, texts, withTexts } from '../values.ts';
import { attributes, type ControlProps, fieldKind } from './kind.ts';
import { useOptions } from './use-options.ts';
import { later, plural, t } from '../text.ts';

export type ChoiceField = Field & {
  readonly options: readonly Option[];
  /** The owner is asked for the options while somebody searches. */
  readonly ask: boolean;
};

/** Shapes whose values are texts, so that the owner can propose some. */
const PROPOSED = ['text', 'word', 'player', 'world', 'id', 'color'];

function readChoice(raw: Fields, base: Field, { kind, shape }: ShapeOf): ChoiceField | null {
  const ask = flag(raw, 'options');
  if (kind !== 'word' && !(ask && PROPOSED.includes(kind))) return null;
  return { ...base, options: readOptions(shape, 'words'), ask };
}

const label = ({ options }: ChoiceField, value: string) =>
  options.find((option) => option.value === value)?.label;

/** Few words that are all visible at once. */
const isShort = ({ options, ask, none, noneTitle, default: standard }: ChoiceField): boolean =>
  !ask && options.length <= 3 && none === undefined && !noneTitle && standard !== undefined;

function ChoiceControl(props: ControlProps<ChoiceField>) {
  const { field, value, names, set, id, place } = props;
  const { options, none = null, noneTitle = t('Not set'), ask } = field;
  const chosen = value === none || value === null ? '' : textOf(value);
  const { load, choose } = useOptions(place, field.path, set);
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

export const choice = fieldKind<ChoiceField>({
  read: (raw, base) => readChoice(raw, base, shapeOf(raw)),
  show: (field, value, names) => {
    const text = textOf(value);
    return label(field, text) ?? nameOf(text, names);
  },
  Control: ChoiceControl,
});

/** Several words of a set. */
export const choices = fieldKind<ChoiceField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    return kind === 'list' ? readChoice(raw, base, shapeOf(shape, 'of')) : null;
  },
  show: (field, value, names) =>
    texts(value)
      .map((one) => label(field, one) ?? nameOf(one, names))
      .join(', ') || t('none'),
  Control: function ChoicesControl(props) {
    const { field, value, set, place } = props;
    const { load, choose } = useOptions(place, field.path, set);
    const unknown = items(value).length - texts(value).length;

    return (
      <div>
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
  },
});

const THREE_WAY = [
  { value: '', label: later('Not set') },
  { value: 'allow', label: later('Allow') },
  { value: 'deny', label: later('Deny') },
];

export const threeWay = fieldKind<ChoiceField>({
  read: (raw, base) => {
    const field = readChoice(raw, base, shapeOf(raw));
    // Three other words would be a choice.
    const fits = field?.options.every(({ value }) => value === 'allow' || value === 'deny');
    return field && fits ? field : null;
  },
  show: (_, value) =>
    value === 'allow' ? t('Allow') : value === 'deny' ? t('Deny') : textOf(value),
  Control: ({ field, value, set, id, ...props }) => (
    <SegmentedControl
      id={id}
      label={field.title}
      aria-describedby={props['aria-describedby']}
      items={THREE_WAY.map((one) => ({ ...one, label: t(one.label) }))}
      value={typeof value === 'string' ? value : ''}
      onValueChange={(next) => set(next || null)}
    />
  ),
});
