import { AffixField } from '@slop2gether/react/affix-field';
import { Combobox } from '@slop2gether/react/combobox';
import { FormField } from '@slop2gether/react/form-field';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { useState } from 'react';
import type { NumberField } from '../fields/number.ts';
import { mistake, show } from '../fields/register.ts';
import { useOptions } from '../fields/use-options.ts';
import { Modal } from '../parts/modal.tsx';
import type { Noun, Option, Place, Value } from '../protocol.ts';
import { count, same, readNumber } from '../values.ts';
import type { OrderedTableBlock } from './ordered-table.ts';
import { t } from '../text.ts';

/** A new object: which one, and its numbers. */
export function AddRow({
  block,
  add,
  place,
  group,
  taken,
  onAdd,
  onClose,
}: {
  readonly block: OrderedTableBlock;
  /** The path whose options can be added. */
  readonly add: string;
  readonly place: Place;
  readonly group: string;
  readonly taken: ReadonlySet<string>;
  readonly onAdd: (option: Option, values: Readonly<Record<string, Value>>) => void;
  readonly onClose: () => void;
}) {
  const { noun, fields, order } = block;
  const { load, option: found } = useOptions(place, { path: add }, () => undefined);
  const [id, setId] = useState('');
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [tried, setTried] = useState(false);
  const [option, setOption] = useState<Option>();
  const values = Object.fromEntries(
    fields.map(({ path, none }) => {
      const text = typed[path] ?? '';
      return [path, text.trim() === '' && none !== undefined ? none : readNumber(text)];
    }),
  );
  const wrong = (field: NumberField) =>
    tried ? mistake(field, values[field.path] ?? '') : undefined;

  return (
    <Modal
      title={t('Add {one} to {group}', {
        one: noun.one,
        group: order.groups.find(({ value }) => value === group)?.label ?? '',
      })}
      action={t('Add {one}', { one: noun.one })}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (option && !fields.some((field) => mistake(field, values[field.path] ?? ''))) {
          onAdd(option, { ...values, group });
        }
      }}
    >
      <FormField
        label={t('Which one')}
        error={
          tried && !option ? t('Choose the {one} from the list.', { one: noun.one }) : undefined
        }
      >
        <Combobox
          value={id}
          onValueChange={(next) => {
            setId(next);
            setOption(found(next));
          }}
          placeholder={t('Search by name')}
          emptyMessage={t('There is no such {one}, or it is here already.', { one: noun.one })}
          options={option ? [option] : []}
          loadOptions={async (text, signal) =>
            (await load(text, signal)).filter(({ value }) => !taken.has(value))
          }
          debounceMs={200}
        />
      </FormField>
      {fields.map((field) => (
        <FormField key={field.path} label={field.title} hint={field.help} error={wrong(field)}>
          <AffixField
            inputMode="decimal"
            autoComplete="off"
            suffixText={field.unit}
            placeholder={field.noneTitle}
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
  noun,
  fields,
  lines,
  onChange,
  onClose,
}: {
  readonly noun: Noun;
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

  const amount = readNumber(text.replace(/^\+/, ''));
  const changes = lines.flatMap(({ id, title, value }) => {
    const old = value(path);
    if (typeof amount !== 'number' || typeof old !== 'number') return [];
    if (way === 'percent' && field.none !== undefined && same(old, field.none)) return [];
    const next = way === 'percent' ? old * (1 + amount / 100) : amount;
    return [{ id, title, field, old, value: Number(next.toFixed(field.decimals)) }];
  });
  const wrong = changes.map((change) => mistake(field, change.value)).find(Boolean);
  const error =
    typeof amount !== 'number'
      ? t('Type a number, such as 10 or -5.')
      : changes.length
        ? wrong
        : t('None of the chosen ones has a number to change.');
  const [first] = changes;

  return (
    <Modal
      title={t('Change {things}', { things: count(lines.length, noun) })}
      action={t('Change')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!error) {
          onChange(
            changes,
            t('{title} changed for {things}, not saved yet', {
              title: field.title,
              things: count(changes.length, noun),
            }),
          );
        }
      }}
    >
      <SegmentedControl
        label={t('Which number')}
        items={fields.map(({ path: value, title: label }) => ({ value, label }))}
        value={path}
        onValueChange={setPath}
      />
      <SegmentedControl
        label={t('How')}
        items={[
          { value: 'percent', label: t('By percent') },
          { value: 'same', label: t('To the same number') },
        ]}
        value={way}
        onValueChange={setWay}
      />
      <FormField
        label={way === 'percent' ? t('Change by') : t('New number')}
        hint={way === 'percent' ? t('10 makes it larger, -10 smaller.') : undefined}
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
          : t('An example appears here.')}
      </p>
    </Modal>
  );
}
