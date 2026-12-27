import { useEffect, useLayoutEffect, useRef } from 'react';

type Held = { readonly of: string | undefined; readonly heads: readonly Element[]; width: number };

/**
 * Holds the columns of a table at the widths its first rows gave them, so that rows that come later
 * do not move what somebody already reads. They are measured anew when the table answers another
 * question, has other columns or another width.
 *
 * `of`: the question the rows answer; `undefined` while they are still those of the one before.
 * The answer goes on what the table stands in.
 */
export function useStillColumns(of: string | undefined) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<Held>(undefined);

  // After each drawing: only then it shows which columns there are.
  useLayoutEffect(() => {
    held.current = hold(box.current, held.current, of);
  });
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(() => {
      held.current = hold(box.current, held.current, undefined);
    });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  return box;
}

function hold(
  box: HTMLElement | null,
  held: Held | undefined,
  of: string | undefined,
): Held | undefined {
  const table = box?.querySelector('table');
  if (!box || !table) return undefined;
  const heads = Array.from(table.tHead?.rows[0]?.cells ?? []);
  const width = box.clientWidth;
  const isSame =
    held?.width === width &&
    (of === undefined || of === held.of) &&
    heads.length === held.heads.length &&
    heads.every((head, at) => head === held.heads[at]);
  if (isSame) return held;

  delete table.dataset.still;
  for (const head of heads) head.style.inlineSize = '';
  const widths = heads.map((head) => head.getBoundingClientRect().width);
  // On a phone some have no headings, and each object is a card.
  if (widths.some(Boolean)) {
    table.dataset.still = '';
    // What is hidden on a narrow screen has none.
    for (const [at, head] of heads.entries()) {
      if (widths[at]) head.style.inlineSize = `${widths[at]}px`;
    }
  }
  return { of: of ?? held?.of, heads, width };
}
