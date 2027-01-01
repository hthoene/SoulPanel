import type { Field, Names, Place, Stamped, Value } from '../protocol.ts';
import { type Draft, type Entry, useEntry, usePanel, usePart } from '../panel.ts';
import { keyOf } from '../values.ts';
import type { Unadded } from './unadded.tsx';

/** Where a field stands: its values, the page that brings them, and how to name it. */
export type Where = Pick<Draft, 'place' | 'home' | 'where'>;

export type FieldState = {
  readonly key: string;
  readonly value: Value;
  readonly now: Stamped | undefined;
  readonly draft: Draft | undefined;
  /** The unsaved change, if there is one. */
  readonly entry: Entry | undefined;
  readonly set: (value: Value, names?: Names, unadded?: Unadded) => void;
  readonly note: (unadded: Unadded) => void;
};

export function useField({ place, home, where }: Where, field: Field): FieldState {
  const panel = usePanel();
  const key = keyOf(place, field.path);
  const now = usePart((state) => state.values[keyOf(place)]?.get(field.path));
  const draft = usePart((state) => state.drafts.get(key));
  return {
    key,
    value: draft ? draft.value : (now?.value ?? null),
    now,
    draft,
    entry: useEntry(key),
    set: (value, names, unadded) =>
      panel.change({
        place,
        home,
        where,
        field,
        value,
        ...(names?.size && { names }),
        ...(unadded && { unadded }),
      }),
    note: (unadded) => panel.note({ place, home, where, field }, unadded),
  };
}

/** The id of the element that shows a field, so that others can lead to it. */
export function anchorOf(place: Place, path: string): string {
  return `field:${keyOf(place, path).replaceAll('\n', ':')}`;
}

/** What takes the keys in the row of a field: of several parts the one with something to do. */
export function controlOf(id: string): HTMLElement | null | undefined {
  const row = document.getElementById(`${id}-row`)?.querySelector('.s2g-setting-row-control');
  return (
    row?.querySelector<HTMLElement>(':is(input, textarea, select)[aria-invalid="true"]') ??
    row?.querySelector<HTMLElement>('[data-unadded] input') ??
    row?.querySelector<HTMLElement>(':is(input, textarea, select, button)')
  );
}

/** The id of the handle that moves an object in its table. */
export const gripId = (object: string): string => `grip:${object}`;
