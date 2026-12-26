import { Combobox } from '@slop2gether/react/combobox';
import { TextField as Line } from '@slop2gether/react/text-field';
import { useCallback, useRef } from 'react';
import { usePanel } from '../panel.ts';
import type { Names, Option } from '../protocol.ts';
import { given } from '../read/parts.ts';
import { nameOf } from '../values.ts';
import { attributes, type ControlProps } from './kind.ts';
import { type NamedField, wrong } from './named.ts';
import { typing } from './text-view.tsx';
import { t } from '../text.ts';

/** Proposals of the game server for names, with what was typed as one of them. */
export function useNames(of: string) {
  const { connection } = usePanel();
  const found = useRef(new Map<string, Option>());
  const load = useCallback(
    async (typed: string, signal: AbortSignal) => {
      const options = await connection.names(of, typed, signal);
      for (const option of options) found.current.set(option.value, option);
      const own = typed.trim();
      const isNew =
        own !== '' &&
        of !== 'player' &&
        !wrong(of, own) &&
        !options.some(({ value }) => value === own);
      return [
        ...options.map(({ value, label, help }) => given({ value, label, description: help })),
        // A name the server does not know yet, such as that of a world to come.
        ...(isNew ? [{ value: own, label: t('Use “{name}”', { name: own }) }] : []),
      ];
    },
    [connection, of],
  );
  return {
    can: connection.can.has('names-1'),
    load,
    names: (id: string): Names => {
      const option = found.current.get(id);
      return option ? new Map([[id, option.label]]) : new Map();
    },
  };
}

/** A name that is searched for if the game server can do that, and typed otherwise. */
export function NameInput({
  of,
  title,
  value,
  names,
  set,
  clears = false,
  ...props
}: Parameters<typeof attributes>[0] & {
  readonly of: string;
  readonly title: string;
  readonly value: string;
  readonly names?: Names | undefined;
  readonly set: (value: string, names?: Names) => void;
  readonly clears?: boolean;
}) {
  const known = useNames(of);
  if (!known.can) {
    return (
      <Line
        {...attributes(props)}
        value={value}
        spellCheck={false}
        autoComplete="off"
        placeholder={clears ? t('Not set') : undefined}
        onChange={(event) => set(event.currentTarget.value)}
      />
    );
  }
  return (
    <Combobox
      {...attributes(props)}
      options={value ? [{ value, label: nameOf(value, names) }] : []}
      loadOptions={known.load}
      debounceMs={200}
      value={value}
      placeholder={clears ? t('Not set') : t('Search')}
      emptyMessage={t('Your server knows nothing with this name.')}
      {...(clears && { clearLabel: t('Clear {title}', { title }) })}
      onValueChange={(next) => set(next, known.names(next))}
    />
  );
}

export function NamedControl(props: ControlProps<NamedField>) {
  const { field, names, set } = props;
  return (
    <NameInput
      {...attributes(props)}
      of={field.of}
      title={field.title}
      value={typing(props).value}
      names={names}
      clears={field.optional}
      set={(next, found) => set(next === '' && field.optional ? null : next, found)}
    />
  );
}
