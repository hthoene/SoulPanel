import { useEffect } from 'react';
import type { Followed } from '../following.ts';
import { usePanel, usePart } from '../panel.ts';
import type { Place } from '../protocol.ts';
import { at, texts } from '../read/parts.ts';
import { keyOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';

const NONE: readonly string[] = [];

/** The values this one is worked out of. With proposals they are those the choices depend on. */
export const needsOf = (raw: Fields): readonly string[] =>
  at(raw, 'with') === undefined || at(raw, 'options') !== undefined ? NONE : texts(raw, 'with');

/** What a value would be with what is typed on its page. `undefined`: as it is saved. */
export function useFollowed(
  place: Place,
  path: string | undefined,
  needs: readonly string[],
): Followed | undefined {
  const panel = usePanel();
  const on = path !== undefined && needs.length > 0 && panel.connection.can.has('read-2');
  const names = needs.join('\n');
  const where = keyOf(place);
  useEffect(
    () => (on ? panel.following.watch(place, path, needs) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `where` and `names` say all of `place` and `needs`
    [panel, on, where, path, names],
  );
  return usePart(({ followed }) => (on ? followed[keyOf(place, path)] : undefined));
}
