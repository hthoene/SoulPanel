import { useCallback, useRef } from 'react';
import { usePanel } from '../panel.ts';
import type { Names, Option, Place, Value } from '../protocol.ts';

/** Asks the owner for choices, and remembers their names for the ones that are taken. */
export function useOptions(
  { plugin, page, object }: Place,
  path: string,
  set: (value: Value, names?: Names) => void,
) {
  const { connection } = usePanel();
  const found = useRef(new Map<string, Option>());
  const load = useCallback(
    async (text: string, signal: AbortSignal) => {
      const place = { plugin, page, ...(object !== undefined && { object }) };
      const options = await connection.options(place, path, text, signal);
      for (const option of options) found.current.set(option.value, option);
      return options.map(({ help, ...option }) => ({
        ...option,
        ...(help !== undefined && { description: help }),
      }));
    },
    // The parts of the place, since it is made anew each time.
    [connection, plugin, page, object, path],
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
