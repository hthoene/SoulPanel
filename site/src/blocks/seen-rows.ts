import type { Place, Rows } from '../protocol.ts';
import { keyOf } from '../values.ts';

/** What was there last, so that Back shows the list at once and where it was left. */
export const seen = new Map<string, Rows>();
const MOST_SEEN = 20;

export function remember(key: string, rows: Rows): void {
  seen.delete(key);
  seen.set(key, rows);
  const [oldest] = seen.keys();
  if (seen.size > MOST_SEEN && oldest !== undefined) seen.delete(oldest);
}

/** What was deleted is not shown again while the list is asked for. */
export function forgetRow({ object, ...list }: Place): void {
  for (const [key, rows] of seen) {
    if (key.startsWith(`${keyOf(list)}\n`)) seen.set(key, without(rows, object));
  }
}

export const without = (rows: Rows, object: string | undefined): Rows => ({
  ...rows,
  rows: rows.rows.filter(({ id }) => id !== object),
});
