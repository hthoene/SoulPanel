import type { Block, Item } from '../protocol.ts';
import { list } from '../read/parts.ts';
import { blockKind, light } from './kind.ts';

/** Blocks that only arrange others. */
export type HoldingBlock = Block & { readonly items: readonly Item[] };

/** What belongs together, with its title. It can be folded, and stand in another one. */
export const section = blockKind<HoldingBlock>({
  read: (raw, base, read) => ({ ...base, items: read(raw, 'blocks') }),
  items: ({ items }) => items,
  ...light((all) => all.SectionView),
});

/** Each block in it is a tab with its title. */
export const tabs = blockKind<HoldingBlock>({
  read: (raw, base, read) => {
    const items = read(raw, 'blocks');
    return items.length ? { ...base, items } : null;
  },
  items: ({ items }) => items,
  apart: true,
  ...light((all) => all.TabsView),
});

export type ColumnsBlock = HoldingBlock & { readonly weights: readonly number[] };

/** Up to three blocks beside each other where there is room. `weights` says how wide each is. */
export const columns = blockKind<ColumnsBlock>({
  read: (raw, base, read) => ({
    ...base,
    items: read(raw, 'blocks'),
    weights: list(raw, 'weights').map((one) =>
      typeof one === 'number' ? Math.min(Math.max(one, 1), 4) : 1,
    ),
  }),
  items: ({ items }) => items,
  apart: true,
  ...light((all) => all.ColumnsView),
});
