import { ActiveFilters } from '@slop2gether/react/active-filters';
import { AffixField } from '@slop2gether/react/affix-field';
import { Checkbox } from '@slop2gether/react/checkbox';
import { Combobox } from '@slop2gether/react/combobox';
import { MultiSelect } from '@slop2gether/react/multi-select';
import { NumberField } from '@slop2gether/react/number-field';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { Select } from '@slop2gether/react/select';
import { Switch } from '@slop2gether/react/switch';
import { TextField } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import { type ComponentType, useCallback, useRef, useState } from 'react';
import { usePanel } from '../panel.ts';
import type { Field, Value } from '../protocol.ts';
import { personName, show, textOf, texts, typedNumber } from '../values.ts';

type Kind = Field['kind'];

export type ControlProps<K extends Kind = Kind> = {
  readonly field: Field & { readonly kind: K };
  readonly value: Value;
  /** What the server has. */
  readonly present: Value;
  readonly set: (value: Value) => void;
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
};

type Control<K extends Kind> = {
  readonly draw: ComponentType<ControlProps<K>>;
  /** The control names itself; otherwise the title is its label. */
  readonly named?: boolean;
  /** Needs the whole width, below the text. */
  readonly wide?: boolean;
};

const attributes = ({ id, describedBy, invalid }: ControlProps) => ({
  id,
  'aria-describedby': describedBy,
  'aria-invalid': invalid || undefined,
});

/** Above this a number is easier to type than to step to, and hard to read without commas. */
const STEPS = 10_000;

function NumberControl(props: ControlProps<'number'>) {
  const { field, value, set, id } = props;
  const { from, to, unit, special, decimals = 0 } = field;
  const isSpecial = value === special?.value;
  const shown =
    isSpecial || value === null ? '' : typeof value === 'number' ? value : textOf(value);
  const type = (text: string) => set(text.trim() === '' ? (text ? text : null) : typedNumber(text));
  return (
    <div className="sp-number">
      {(to ?? Infinity) > STEPS || decimals ? (
        <PlainNumber {...props} shown={shown} type={type} />
      ) : (
        <NumberField
          {...attributes(props)}
          value={shown}
          min={special?.value === from && from !== undefined ? from + 1 : from}
          max={to}
          unit={unit}
          placeholder={isSpecial ? special.label : undefined}
          decreaseLabel={`Decrease ${field.title}`}
          increaseLabel={`Increase ${field.title}`}
          onChange={(event) => type(event.currentTarget.value)}
        />
      )}
      {special && (
        <label className="sp-check">
          <Checkbox
            checked={isSpecial}
            aria-describedby={`${id}-title`}
            onChange={(event) =>
              set(
                event.currentTarget.checked
                  ? special.value
                  : typeof field.default === 'number' && field.default !== special.value
                    ? field.default
                    : Math.max(from ?? 1, 1),
              )
            }
          />
          {special.label}
        </label>
      )}
    </div>
  );
}

/** Shows commas while nobody types in it. */
function PlainNumber({
  shown,
  type,
  ...props
}: ControlProps<'number'> & { shown: string | number; type: (text: string) => void }) {
  const { decimals = 0, unit, special } = props.field;
  const [typing, setTyping] = useState<string>();
  const calm =
    typeof shown === 'number'
      ? shown.toLocaleString('en', { minimumFractionDigits: decimals, maximumFractionDigits: 6 })
      : shown;
  return (
    <AffixField
      {...attributes(props)}
      inputMode={decimals ? 'decimal' : 'numeric'}
      autoComplete="off"
      suffixText={unit}
      placeholder={shown === '' ? special?.label : undefined}
      value={typing ?? calm}
      onFocus={() => setTyping(String(shown))}
      onBlur={() => setTyping(undefined)}
      onChange={(event) => {
        setTyping(event.currentTarget.value);
        type(event.currentTarget.value);
      }}
    />
  );
}

function SwitchControl(props: ControlProps<'switch'>) {
  return (
    <Switch
      {...attributes(props)}
      checked={props.value === true}
      onChange={(event) => props.set(event.currentTarget.checked)}
    />
  );
}

const THREE_WAY = [
  { value: '', label: 'Not set' },
  { value: 'allow', label: 'Allow' },
  { value: 'deny', label: 'Deny' },
];

function ThreeWayControl({ field, value, set, id, describedBy }: ControlProps<'three-way'>) {
  return (
    <SegmentedControl
      id={id}
      label={field.title}
      aria-describedby={describedBy}
      items={THREE_WAY}
      value={typeof value === 'string' ? value : ''}
      onValueChange={(next) => set(next || null)}
    />
  );
}

function TextControl(props: ControlProps<'text'>) {
  const { field, value, set } = props;
  const shared = {
    ...attributes(props),
    value: typeof value === 'string' ? value : '',
    placeholder: 'default' in field ? undefined : 'Not set',
    spellCheck: false,
    onChange: (event: { currentTarget: { value: string } }) => {
      const text = event.currentTarget.value;
      set(text === '' && !('default' in field) ? null : text);
    },
  };
  return field.long ? <Textarea {...shared} rows={1} autoGrow /> : <TextField {...shared} />;
}

function ChoiceControl(props: ControlProps<'choice'>) {
  const { field, value, set, id, describedBy } = props;
  const { options, none } = field;
  const chosen = typeof value === 'string' ? value : '';
  if (isShort(field)) {
    return (
      <SegmentedControl
        id={id}
        label={field.title}
        aria-describedby={describedBy}
        items={options}
        value={chosen}
        onValueChange={set}
      />
    );
  }
  if (options.length <= 12) {
    return (
      <Select
        {...attributes(props)}
        value={chosen}
        onChange={(event) => set(event.currentTarget.value || null)}
      >
        {(none !== undefined || !chosen) && <option value="">{none ?? 'Not set'}</option>}
        {options.map((option) => (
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
      options={options}
      value={chosen}
      placeholder={none ?? 'Not set'}
      clearLabel={`Clear ${field.title}`}
      onValueChange={(next) => set(next || null)}
    />
  );
}

function isShort({ options, none, default: standard }: Field & { kind: 'choice' }): boolean {
  return options.length <= 3 && none === undefined && standard !== undefined;
}

function ChoicesControl(props: ControlProps<'choices'>) {
  const { field, value, set } = props;
  return (
    <MultiSelect
      {...attributes(props)}
      options={field.options}
      value={texts(value)}
      placeholder="Add …"
      onValueChange={(next) => set(next.length || 'default' in field ? next : null)}
    />
  );
}

function PeopleControl({ field, value, set, id, describedBy }: ControlProps<'people'>) {
  const { connection } = usePanel();
  const search = useRef<HTMLInputElement>(null);
  const people = texts(value);
  const load = useCallback(
    (text: string, signal: AbortSignal) => connection.people(text, signal),
    [connection],
  );
  return (
    <div className="sp-people">
      <ActiveFilters
        aria-label={field.title}
        filters={people.map((person) => ({ id: person, label: personName(person) }))}
        removeLabel={({ label }) => `Take ${label} away from ${field.title}`}
        emptyFocusRef={search}
        onRemove={(person) => set(people.filter((one) => one !== person))}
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
          if (person && !people.includes(person)) set([...people, person]);
        }}
      />
    </div>
  );
}

function SecretControl(props: ControlProps<'secret'>) {
  const { value, set } = props;
  const isNew = typeof value === 'string' && value !== 'set';
  return (
    <TextField
      {...attributes(props)}
      type="password"
      autoComplete="new-password"
      placeholder={value === null ? 'Not set' : 'Is set. Type a new one'}
      value={isNew ? value : ''}
      onChange={(event) => set(event.currentTarget.value || props.present)}
    />
  );
}

/** Drawn by the block that owns them, not as a field. */
function None() {
  return null;
}

/** All kinds of fields. A new one is a control and a line here. */
export const controls: { readonly [K in Kind]: Control<K> } = {
  switch: { draw: SwitchControl },
  'three-way': { draw: ThreeWayControl, named: true },
  number: { draw: NumberControl },
  text: { draw: TextControl },
  choice: { draw: ChoiceControl },
  choices: { draw: ChoicesControl },
  people: { draw: PeopleControl, named: true, wide: true },
  secret: { draw: SecretControl },
  order: { draw: None },
  make: { draw: None },
  remove: { draw: None },
};

/** The control of a kind; a newer server may name one this site does not know. */
function registered({ kind }: Field): Control<Kind> | undefined {
  // The register pairs each kind with its control, which the type cannot say here.
  return controls[kind] as Control<Kind> | undefined;
}

export const isWide = (field: Field): boolean => registered(field)?.wide === true;

export function isNamed(field: Field): boolean {
  return registered(field)?.named === true || (field.kind === 'choice' && isShort(field));
}

/** Draws the control of a field; a kind this site does not know yet as text. */
export function ControlOf(props: ControlProps) {
  const control = registered(props.field);
  if (!control) return <span className="sp-locked">{show(props.field, props.value)}</span>;
  return <control.draw {...props} />;
}
