import { Tabs } from '@slop2gether/react/tabs';
import type { CSSProperties } from 'react';
import { useState } from 'react';
import { type State, usePart } from '../panel.ts';
import { type Block, isField, type Item, type Place } from '../protocol.ts';
import { keyOf } from '../values.ts';
import { Items } from './item.tsx';
import type { BlockProps } from './kind.ts';
import type { ColumnsBlock, HoldingBlock } from './layout.ts';
import { fieldsIn } from './register.ts';

/** Which one was open, for whoever comes back to the page. */
const open = new Map<string, string>();

export function TabsView({ block, can, ...where }: BlockProps<HoldingBlock>) {
  const key = `${keyOf(where.place)}\n${block.id}`;
  const [value, setValue] = useState(() => open.get(key));
  const changed = usePart((state) => changedIn(state, block.items, where.place));
  return (
    <Tabs
      id={block.id}
      className="sp-tabs"
      label={block.title}
      {...(value !== undefined && { defaultValue: value })}
      onValueChange={(next) => {
        open.set(key, next);
        setValue(next);
      }}
      items={block.items.map((item, index) => ({
        value: String(index),
        label: item.title,
        dirty: changed[index] === '1',
        panel: (
          <div className="sp-blocks">
            <Items items={[isField(item) ? item : untitled(item)]} can={can} {...where} />
          </div>
        ),
      }))}
    />
  );
}

/** The tab says the title already. */
const untitled = (block: Block): Block => ({ ...block, title: '' });

/** For each block a 1 if something in it is not saved. */
const changedIn = ({ drafts }: State, items: readonly Item[], place: Place): string =>
  items
    .map((item) =>
      (isField(item) ? [item] : fieldsIn(item)).some(({ path }) => drafts.has(keyOf(place, path)))
        ? '1'
        : '0',
    )
    .join('');

const MOST_COLUMNS = 3;

export function ColumnsView({ block, can, ...where }: BlockProps<ColumnsBlock>) {
  const wide = block.items
    .slice(0, MOST_COLUMNS)
    .map((_, index) => `minmax(0, ${block.weights[index] ?? 1}fr)`)
    .join(' ');
  return (
    <div id={block.id} className="sp-beside">
      <div style={{ '--sp-beside': wide } as CSSProperties}>
        {block.items.map((item, index) => (
          <div key={index} className="sp-blocks">
            <Items items={[item]} can={can} {...where} />
          </div>
        ))}
      </div>
    </div>
  );
}
