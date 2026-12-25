import type { Field, Place, Stamped, Value } from '../protocol.ts';
import { type Draft, type Entry, useEntries, usePanel, usePart } from '../panel.ts';
import { keyOf } from '../values.ts';

/** Where a field stands: its values, the page that brings them, and how to name it. */
export type Where = Pick<Draft, 'place' | 'home' | 'where'>;

export type FieldState = {
  readonly key: string;
  readonly value: Value;
  readonly now: Stamped | undefined;
  /** The unsaved change, if there is one. */
  readonly entry: Entry | undefined;
  readonly set: (value: Value) => void;
};

export function useField({ place, home, where }: Where, field: Field): FieldState {
  const panel = usePanel();
  const key = keyOf(place, field.path);
  const now = usePart((state) => state.values[keyOf(place)]?.[field.path]);
  const draft = usePart((state) => state.drafts.get(key));
  const entry = useEntries().find((one) => one.key === key);
  return {
    key,
    value: draft ? draft.value : (now?.value ?? null),
    now,
    entry,
    set: (value) => panel.change({ place, home, where, field, value }),
  };
}

/** The id of the element that shows a field, so that others can lead to it. */
export function anchorOf(place: Place, path: string): string {
  return `field:${keyOf(place, path).replaceAll('\n', ':')}`;
}
