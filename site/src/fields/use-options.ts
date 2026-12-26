import { useCallback, useRef } from 'react';
import { usePanel } from '../panel.ts';
import type { Fields } from '../wire/news.ts';
import { texts } from '../read/parts.ts';
import type { Field, Names, Option, Place, Value } from '../protocol.ts';

/** Asks the owner for choices, and remembers their names for the ones that are taken. */
export function useOptions(
  { plugin, page, object }: Place,
  { path, raw }: Pick<Field, 'path'> & Partial<Pick<Field, 'raw'>>,
  set: (value: Value, names?: Names) => void,
) {
  const panel = usePanel();
  const found = useRef(new Map<string, Option>());
  const load = useCallback(
    async (text: string, signal: AbortSignal) => {
      const place = { plugin, page, ...(object !== undefined && { object }) };
      // Choices can depend on what other fields hold, saved or not.
      const others = texts(raw ?? {}, 'with').map((other) => [other, panel.valueOf(place, other)]);
      const options = await panel.connection.options(
        place,
        path,
        text,
        signal,
        others.length ? (Object.fromEntries(others) as Fields) : undefined,
      );
      for (const option of options) found.current.set(option.value, option);
      return options.map(({ help, ...option }) => ({
        ...option,
        ...(help !== undefined && { description: help }),
      }));
    },
    // The parts of the place, since it is made anew each time.
    [panel, plugin, page, object, path, raw],
  );
  return {
    load,
    option: (id: string) => found.current.get(id),
    choose: (value: Value, ...ids: readonly string[]) =>
      set(
        value,
        new Map(
          ids.flatMap((id) => {
            const option = found.current.get(id);
            return option ? [[id, option.label] as const] : [];
          }),
        ),
      ),
  };
}
