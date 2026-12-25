import { AffixField } from '@slop2gether/react/affix-field';
import { Combobox } from '@slop2gether/react/combobox';
import { FormField } from '@slop2gether/react/form-field';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { useState } from 'react';
import { Modal } from '../parts/modal.tsx';
import type { Block, Field, Option, Value } from '../protocol.ts';
import { count, mistake, show, typedNumber } from '../values.ts';

type NumberField = Field & { readonly kind: 'number' };

/** A new object: which one, and its numbers. */
export function AddRow({
  block,
  group,
  taken,
  onAdd,
  onClose,
}: {
  readonly block: Block & { readonly kind: 'ordered-table' };
  readonly group: string;
  readonly taken: ReadonlySet<string>;
  readonly onAdd: (option: Option, values: Readonly<Record<string, Value>>) => void;
  readonly onClose: () => void;
}) {
  const { noun, fields, groups } = block;
  const [id, setId] = useState('');
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [tried, setTried] = useState(false);
  const option = block.known.find(({ value }) => value === id);
  const values = Object.fromEntries(
    fields.map(({ path, special }) => {
      const text = typed[path] ?? '';
      return [path, text.trim() === '' && special ? special.value : typedNumber(text)];
    }),
  );
  const wrong = (field: NumberField) =>
    tried ? mistake(field, values[field.path] ?? '') : undefined;

  return (
    <Modal
      title={`Add ${noun.one} to ${groups.find(({ value }) => value === group)?.label ?? ''}`}
      action={`Add ${noun.one}`}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (option && !fields.some((field) => mistake(field, values[field.path] ?? ''))) {
          onAdd(option, { ...values, group });
        }
      }}
    >
      <FormField
        label="Which one"
        error={tried && !option ? `Choose the ${noun.one} from the list.` : undefined}
      >
        <Combobox
          value={id}
          onValueChange={setId}
          placeholder="Search by name"
          emptyMessage={`There is no such ${noun.one}, or the shop already has it.`}
          options={block.known
            .filter(({ value }) => !taken.has(value))
            .map(({ value, label }) => ({ value, label, keywords: value }))}
        />
      </FormField>
      {fields.map((field) => (
        <FormField key={field.path} label={field.title} hint={field.help} error={wrong(field)}>
          <AffixField
            inputMode="decimal"
            autoComplete="off"
            suffixText={field.unit}
            placeholder={field.special?.label}
            value={typed[field.path] ?? ''}
            onChange={(event) => setTyped({ ...typed, [field.path]: event.currentTarget.value })}
          />
        </FormField>
      ))}
    </Modal>
  );
}

type Changed = { readonly id: string; readonly field: NumberField; readonly value: number };

/** One number of many objects at once: by a share, or to the same value. */
export function ChangeNumbers({
  fields,
  lines,
  onChange,
  onClose,
}: {
  readonly fields: readonly NumberField[];
  readonly lines: readonly {
    readonly id: string;
    readonly title: string;
    readonly value: (path: string) => Value | undefined;
  }[];
  readonly onChange: (changes: readonly Changed[], text: string) => void;
  readonly onClose: () => void;
}) {
  const [path, setPath] = useState(fields[0]?.path ?? '');
  const [way, setWay] = useState('percent');
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const field = fields.find((one) => one.path === path);
  if (!field) return null;

  const amount = typedNumber(text.replace(/^\+/, ''));
  const changes = lines.flatMap(({ id, title, value }) => {
    const old = value(path);
    if (typeof amount !== 'number' || typeof old !== 'number') return [];
    if (way === 'percent' && old === field.special?.value) return [];
    const next = way === 'percent' ? old * (1 + amount / 100) : amount;
    return [{ id, title, field, old, value: Number(next.toFixed(field.decimals ?? 0)) }];
  });
  const wrong = changes.map((change) => mistake(field, change.value)).find(Boolean);
  const error =
    typeof amount !== 'number'
      ? 'Type a number, such as 10 or -5.'
      : changes.length
        ? wrong
        : 'None of the chosen ones has a number to change.';
  const [first] = changes;

  return (
    <Modal
      title={`Change ${count(lines.length, { one: 'item', many: 'items' })}`}
      action="Change"
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!error) {
          onChange(changes, `${field.title} changed for ${changes.length}, not saved yet`);
        }
      }}
    >
      <SegmentedControl
        label="Which number"
        items={fields.map(({ path: value, title: label }) => ({ value, label }))}
        value={path}
        onValueChange={setPath}
      />
      <SegmentedControl
        label="How"
        items={[
          { value: 'percent', label: 'By percent' },
          { value: 'same', label: 'To the same number' },
        ]}
        value={way}
        onValueChange={setWay}
      />
      <FormField
        label={way === 'percent' ? 'Change by' : 'New number'}
        hint={way === 'percent' ? '10 makes it larger, -10 smaller.' : undefined}
        error={tried && error ? error : undefined}
      >
        <AffixField
          autoFocus
          inputMode="text"
          autoComplete="off"
          suffixText={way === 'percent' ? '%' : field.unit}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      </FormField>
      <p className="sp-help sp-example" role="status">
        {first && !error
          ? `${first.title}: ${show(field, first.old)} → ${show(field, first.value)}`
          : 'An example appears here.'}
      </p>
    </Modal>
  );
}
