import { Button } from '@slop2gether/react/button';
import { Combobox } from '@slop2gether/react/combobox';
import { FormField } from '@slop2gether/react/form-field';
import { NumberField } from '@slop2gether/react/number-field';
import { Popover } from '@slop2gether/react/popover';
import { Select } from '@slop2gether/react/select';
import { useCallback } from 'react';
import { useOptions } from '../fields/use-options.ts';
import { show } from '../fields/register.ts';
import type { Field, Option, Place, Value } from '../protocol.ts';
import { flag, given, map, readOptions, shapeOf, text } from '../read/parts.ts';
import { number, t } from '../text.ts';
import type { TableBlock } from './table.ts';

/** One value of the objects to narrow the list by, with what it can be. */
export type Filter = { readonly path: string; readonly title: string } & (
  | { readonly by: 'choice'; readonly options: readonly (Option & { readonly is: Value })[] }
  /** The owner proposes what it can be. Of a list it is one entry. */
  | { readonly by: 'asked'; readonly field: Field }
  | { readonly by: 'number'; readonly unit?: string }
);

/** Such values stand in the address beside words of the table. */
export const nameIn = (path: string): string => `is.${path}`;

/** The object of the page says what such a value can be, or its column. */
export function readFilters(
  { filters, columns }: TableBlock,
  fields: ReadonlyMap<string, Field>,
): readonly Filter[] {
  return filters.flatMap((path): Filter[] => {
    const field = fields.get(path) ?? columns.find((one) => one.field.path === path)?.field;
    if (!field) return [];
    const { title, raw } = field;
    const { kind, shape } = shapeOf(raw);
    if (kind === 'yes-no') {
      const options = [true, false].map((is) => ({
        value: String(is),
        label: show(field, is),
        is,
      }));
      return [{ path, title, by: 'choice', options }];
    }
    if (kind === 'whole' || kind === 'decimal') {
      return [{ path, title, by: 'number', ...given({ unit: text(raw, 'unit') }) }];
    }
    const words = readOptions(kind === 'list' ? (map(shape, 'of') ?? {}) : shape, 'words');
    if (words.length) {
      const options = words.map((one) => ({ ...one, is: one.value }));
      return [{ path, title, by: 'choice', options }];
    }
    return flag(raw, 'options') ? [{ path, title, by: 'asked', field }] : [];
  });
}

/** What the address says about a filter, as it is asked. */
export function wanted(filter: Filter, query: URLSearchParams): Value | undefined {
  const [said] = query.getAll(nameIn(filter.path));
  if (!said) return undefined;
  switch (filter.by) {
    case 'choice':
      return filter.options.find(({ value }) => value === said)?.is;
    case 'asked':
      return said;
    case 'number': {
      const [from, to] = bounds(said);
      return from === undefined && to === undefined ? undefined : given({ from, to });
    }
  }
}

const bounds = (said: string): readonly (number | undefined)[] =>
  said.split('..').map((part) => (part === '' || Number.isNaN(Number(part)) ? undefined : +part));

type Props = {
  readonly filter: Filter;
  readonly place: Place;
  readonly query: URLSearchParams;
  /** For an id its name comes second, so that it is known when somebody comes back. */
  readonly onChange: (said: readonly string[]) => void;
};

export function FilterControl({ filter, place, query, onChange }: Props) {
  const { title } = filter;
  const [said = '', name] = query.getAll(nameIn(filter.path));
  if (filter.by === 'asked') {
    return <Asked {...{ place, title, said, name, onChange }} field={filter.field} />;
  }
  if (filter.by === 'number') return <Between {...{ filter, said, onChange }} />;
  return (
    <Select
      aria-label={title}
      value={filter.options.some(({ value }) => value === said) ? said : ''}
      onChange={(event) => onChange([event.currentTarget.value])}
    >
      <option value="">{t('{title}: all', { title })}</option>
      {filter.options.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  );
}

function Asked({
  field,
  place,
  title,
  said,
  name = said,
  onChange,
}: Pick<Props, 'place' | 'onChange'> & {
  readonly field: Field;
  readonly title: string;
  readonly said: string;
  readonly name: string | undefined;
}) {
  const { load: ask, option } = useOptions(place, field, () => undefined);
  // Below the box a help text would push it out of its line.
  const load = useCallback(
    async (typed: string, signal: AbortSignal) =>
      (await ask(typed, signal)).map(({ value, label }) => ({ value, label })),
    [ask],
  );
  return (
    <Combobox
      className="sp-filter"
      aria-label={title}
      placeholder={t('{title}: all', { title })}
      clearLabel={t('Do not filter by {title}', { title })}
      options={said ? [{ value: said, label: name }] : []}
      loadOptions={load}
      debounceMs={200}
      value={said}
      onValueChange={(next) => onChange(next ? [next, option(next)?.label ?? next] : [])}
    />
  );
}

function Between({
  filter: { title, unit },
  said,
  onChange,
}: Pick<Props, 'onChange'> & {
  readonly filter: Extract<Filter, { by: 'number' }>;
  readonly said: string;
}) {
  const [from, to] = bounds(said);
  const set = (low: number | undefined, high: number | undefined) =>
    onChange(low === undefined && high === undefined ? [] : [`${low ?? ''}..${high ?? ''}`]);
  const read = (typed: string) =>
    typed.trim() === '' || Number.isNaN(Number(typed)) ? undefined : Number(typed);
  const words =
    from !== undefined && to !== undefined
      ? t('{from} to {to}', { from: number(from), to: number(to) })
      : from !== undefined
        ? t('from {from}', { from: number(from) })
        : to !== undefined
          ? t('to {to}', { to: number(to) })
          : t('all');
  return (
    <Popover label={`${title}: ${words}`} className="sp-between">
      <FormField label={unit ? t('At least ({unit})', { unit }) : t('At least')}>
        <NumberField
          value={from === undefined ? '' : String(from)}
          onChange={(event) => set(read(event.currentTarget.value), to)}
        />
      </FormField>
      <FormField label={unit ? t('At most ({unit})', { unit }) : t('At most')}>
        <NumberField
          value={to === undefined ? '' : String(to)}
          onChange={(event) => set(from, read(event.currentTarget.value))}
        />
      </FormField>
      <Button disabled={!said} onClick={() => onChange([])}>
        {t('Show all')}
      </Button>
    </Popover>
  );
}
