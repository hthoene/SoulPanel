import { type PointerEvent, useEffect, useRef, useState } from 'react';

/** Where something would land: behind a row, or at the end of another group. */
export type Drop = { readonly group?: string; readonly behind: string | null };

export type Drag = { readonly ids: readonly string[]; readonly drop: Drop | undefined };

type Options = {
  readonly rows: () => readonly { readonly id: string; readonly element: HTMLElement }[];
  /** What moves along when somebody takes this row. */
  readonly take: (id: string) => readonly string[];
  readonly onDrop: (ids: readonly string[], drop: Drop) => void;
};

/** A hand trembles: below this many pixels it is a press, not a drag. */
const TREMBLE = 4;
const EDGE = 56;

/**
 * Drags rows by a handle, with mouse, pen and finger. Elements with `data-drop-group` take them
 * into that group. Escape, or letting go elsewhere, puts everything back.
 */
export function useDrag({ rows, take, onDrop }: Options) {
  const [drag, setDrag] = useState<Drag>();
  const ghost = useRef<HTMLDivElement>(null);
  const active = useRef<{ stop: () => void }>(undefined);
  useEffect(() => () => active.current?.stop(), []);

  function find(x: number, y: number, ids: readonly string[]): Drop | undefined {
    const group = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-group]')
      ?.dataset.dropGroup;
    if (group !== undefined) return { group, behind: null };
    const all = rows().map(({ id, element }) => ({ id, box: element.getBoundingClientRect() }));
    const [first, last] = [all[0], all.at(-1)];
    if (!first || !last) return undefined;
    if (x < first.box.left - EDGE || x > first.box.right + EDGE) return undefined;
    if (y < first.box.top - EDGE || y > last.box.bottom + EDGE) return undefined;
    const behind = all.findLast(({ box }) => box.top + box.height / 2 < y)?.id ?? null;
    // Next to itself nothing would change.
    const index = all.findIndex(({ id }) => id === behind);
    const near = [behind, all[index + 1]?.id];
    return ids.length === 1 && near.some((id) => id === ids[0]) ? undefined : { behind };
  }

  function start(event: PointerEvent<HTMLElement>, id: string) {
    if (event.button || active.current) return;
    const handle = event.currentTarget;
    const { pointerId } = event;
    const from = { x: event.clientX, y: event.clientY };
    const at = { ...from };
    const ids = take(id);
    const scroller = handle.closest<HTMLElement>('main') ?? document.documentElement;
    let moving = false;
    let drop: Drop | undefined;
    let frame = 0;

    const look = () => {
      const next = find(at.x, at.y, ids);
      if (next?.group !== drop?.group || next?.behind !== drop?.behind || !next !== !drop) {
        drop = next;
        setDrag({ ids, drop });
      }
      ghost.current?.style.setProperty('translate', `${at.x + 12}px ${at.y + 8}px`);
    };
    const scroll = () => {
      const box = scroller.getBoundingClientRect();
      const [above, below] = [box.top + EDGE - at.y, at.y - (box.bottom - EDGE)];
      const by = above > 0 ? -above / 5 : below > 0 ? below / 5 : 0;
      if (by) {
        scroller.scrollBy({ top: Math.max(-14, Math.min(14, by)), behavior: 'instant' });
        look();
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      at.x = next.clientX;
      at.y = next.clientY;
      if (!moving) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < TREMBLE) return;
        moving = true;
        setDrag({ ids, drop });
        frame = requestAnimationFrame(scroll);
      }
      look();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', stop);
      removeEventListener('keydown', key, true);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      active.current = undefined;
      setDrag(undefined);
    };
    const up = () => {
      stop();
      if (moving && drop) onDrop(ids, drop);
    };
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape' || !moving) return;
      pressed.preventDefault();
      pressed.stopPropagation();
      stop();
    };
    handle.setPointerCapture(pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', stop);
    addEventListener('keydown', key, true);
    active.current = { stop };
  }

  return { drag, ghost, start };
}
