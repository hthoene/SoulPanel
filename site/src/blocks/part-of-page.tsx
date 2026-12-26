import { createContext, use, useEffect, useMemo } from 'react';
import { usePanel, usePart } from '../panel.ts';
import type { Item, Page } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { map, text } from '../read/parts.ts';
import { keyOf } from '../values.ts';
import { Items } from './item.tsx';
import type { BlockProps } from './kind.ts';
import { targetOf } from './link-view.tsx';
import { blockKinds } from './register.ts';

/** A borrowed block cannot borrow others, so that two pages never call each other for ever. */
const Borrowed = createContext(false);

function find(items: readonly Item[], id: string): Item | undefined {
  for (const item of items) {
    if ((isField(item) ? item.path : item.id) === id) return item;
    const inner = isField(item)
      ? undefined
      : find(blockKinds.get(item.kind)?.items?.(item) ?? [], id);
    if (inner) return inner;
  }
  return undefined;
}

const partsOf = ({ items, aside }: Pick<Page, 'items' | 'aside'>) => [...items, ...aside];

/** A block of another page, also of another plugin, with the rights and values of that page. */
export function PartOfPage({ block, place: here }: BlockProps) {
  const panel = usePanel();
  const isBorrowed = use(Borrowed);
  const to = map(block.raw, 'of');
  const id = to && text(to, 'block');
  const place = useMemo(() => targetOf(map(block.raw, 'of') ?? {}, here), [block.raw, here]);
  const { page, object } = place;
  const isUsed = !isBorrowed && page !== '';
  useEffect(() => (isUsed ? panel.visit(place) : undefined), [panel, place, isUsed]);
  const loaded = usePart((state) => state.pages[keyOf(place)]);
  // If the plugin is not there or it may not be seen, neither is this.
  if (!isUsed || loaded?.state !== 'ready') return null;
  const { answer } = loaded;
  const all = partsOf(object === undefined ? answer.page : (answer.page.object ?? answer.page));
  const item = id === undefined ? undefined : find(all, id);
  const items = item ? [item] : id === undefined ? all : [];
  return (
    <Borrowed value={true}>
      <Items
        items={items}
        can={answer.can}
        place={place}
        home={place}
        where={answer.head.title ?? object ?? page}
      />
    </Borrowed>
  );
}
