import type { BlockKind } from './kind.ts';
import { flags } from './flags.tsx';
import { map } from './map.ts';
import { orderedTable } from './ordered-table.ts';
import { section } from './section.tsx';
import { table } from './table.ts';

/** All kinds of blocks. A new one is a file and a line here. */
export const blockKinds: ReadonlyMap<string, BlockKind> = new Map([
  ['section', section],
  ['flags', flags],
  ['map', map],
  ['table', table],
  ['ordered-table', orderedTable],
]);

/** Fetches the heavy parts while nobody waits for them. Without a connection the page asks again. */
export function loadAhead(): void {
  for (const { load } of blockKinds.values()) void load?.().catch(() => undefined);
}
