import { Select } from '@slop2gether/react/select';
import { TextField as Line } from '@slop2gether/react/text-field';
import { useEffect, useState } from 'react';
import { usePanel } from '../panel.ts';
import type { Option } from '../protocol.ts';
import { t } from '../text.ts';
import { type BlockState, readState, writeState } from './block.ts';
import { attributes, type ControlProps } from './kind.ts';
import { NameInput } from './named-view.tsx';
import { typing } from './text-view.tsx';

export default function BlockControl(props: ControlProps) {
  const { field, value, set } = props;
  const state = readState(value);
  const known = useProperties(state?.name ?? '');
  if (!state) {
    return (
      <div className="sp-number">
        <Line {...typing(props)} />
        <p className="sp-help">{t('A pattern of several blocks is typed.')}</p>
      </div>
    );
  }
  const own = new Map(state.properties);
  const change = (next: BlockState) => {
    const text = writeState(next);
    set(text === '' && field.optional ? null : text);
  };
  return (
    <div className="sp-number">
      <NameInput
        {...attributes(props)}
        of="block"
        title={field.title}
        value={state.name}
        clears={field.optional}
        // Another block has other properties.
        set={(name) => change({ name, properties: [] })}
      />
      {Object.entries(known).map(([name, values]) => (
        <label key={name} className="sp-part" data-row="">
          <span>{name}</span>
          <Select
            value={own.get(name) ?? ''}
            onChange={({ currentTarget }) => {
              const next = new Map(own);
              if (currentTarget.value) next.set(name, currentTarget.value);
              else next.delete(name);
              change({ name: state.name, properties: [...next] });
            }}
          >
            <option value="">{t('as placed')}</option>
            {values.map((one) => (
              <option key={one}>{one}</option>
            ))}
          </Select>
        </label>
      ))}
    </div>
  );
}

const NONE: NonNullable<Option['properties']> = {};

/** What can be chosen about a block. Without the question for names it is typed behind the name. */
function useProperties(name: string) {
  const { connection } = usePanel();
  const [known, setKnown] = useState({ name: '', properties: NONE });
  useEffect(() => {
    if (!name || !connection.can.has('names-1')) return;
    const stop = new AbortController();
    connection.names('block', name, stop.signal).then(
      (options) => {
        const full = name.includes(':') ? name : `minecraft:${name}`;
        const block = options.find(({ value }) => value === full);
        setKnown({ name, properties: block?.properties ?? NONE });
      },
      // Without it the block is still what it is.
      () => undefined,
    );
    return () => stop.abort();
  }, [connection, name]);
  return known.name === name ? known.properties : NONE;
}
