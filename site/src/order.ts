import type { Arrangement } from './protocol.ts';

/** One object that stands somewhere else. Places are counted from 1. */
export type Move = {
  readonly id: string;
  readonly from: { readonly group: string; readonly place: number };
  readonly to: { readonly group: string; readonly place: number };
  /** The object it stands behind now, or `null` at the start of the group. */
  readonly behind: string | null;
};

export function placeOf(order: Arrangement, id: string): Move['from'] | undefined {
  for (const [group, ids] of Object.entries(order)) {
    const index = ids.indexOf(id);
    if (index >= 0) return { group, place: index + 1 };
  }
  return undefined;
}

/** Puts `ids`, in the order given, behind `behind` in `group`, or at its start. */
export function move(
  order: Arrangement,
  ids: readonly string[],
  group: string,
  behind: string | null,
): Arrangement {
  const moving = new Set(ids);
  // What it should stand behind may move as well: then the last one before it that stays.
  let anchor = behind;
  if (anchor !== null && moving.has(anchor)) {
    const before = (order[group] ?? []).slice(0, (order[group] ?? []).indexOf(anchor));
    anchor = before.findLast((id) => !moving.has(id)) ?? null;
  }
  return Object.fromEntries(
    Object.entries(order).map(([name, all]) => {
      const rest = all.filter((id) => !moving.has(id));
      if (name === group) {
        rest.splice(anchor === null ? 0 : rest.indexOf(anchor) + 1, 0, ...ids);
      }
      return [name, rest];
    }),
  );
}

/** The longest run of `ids` that already stands in the order of `before`: it did not move. */
function unmoved(before: readonly string[], ids: readonly string[]): Set<string> {
  const places = new Map(before.map((id, index) => [id, index]));
  // For each length the run that ends earliest, as a chain back to its start.
  type Link = { id: string; place: number; previous: Link | undefined };
  const runs: Link[] = [];
  for (const id of ids) {
    const place = places.get(id);
    if (place === undefined) continue;
    let length = runs.findIndex((run) => run.place > place);
    if (length < 0) length = runs.length;
    runs[length] = { id, place, previous: runs[length - 1] };
  }
  const kept = new Set<string>();
  for (let link = runs.at(-1); link; link = link.previous) kept.add(link.id);
  return kept;
}

/** The fewest moves that lead from one order to the other. */
export function moves(before: Arrangement, after: Arrangement): Move[] {
  return Object.entries(after).flatMap(([group, ids]) => {
    const kept = unmoved(before[group] ?? [], ids);
    return ids.flatMap((id, index) => {
      const from = placeOf(before, id);
      if (kept.has(id) || !from) return [];
      return [{ id, from, to: { group, place: index + 1 }, behind: ids[index - 1] ?? null }];
    });
  });
}

/** One step of a new order: a known object that moves, or a new one, which has no `from`. */
export type Placement = Omit<Move, 'from'> & { readonly from?: Move['from'] };

/**
 * The same with the objects that are new in `after`, in an order in which each can be put behind its
 * neighbour. The neighbour is there by then.
 */
export function placements(before: Arrangement, after: Arrangement): Placement[] {
  const moved = new Map(moves(before, after).map((one) => [one.id, one]));
  return Object.entries(after).flatMap(([group, ids]) =>
    ids.flatMap((id, index): Placement[] => {
      const known = moved.get(id);
      if (known) return [known];
      if (placeOf(before, id)) return [];
      return [{ id, to: { group, place: index + 1 }, behind: ids[index - 1] ?? null }];
    }),
  );
}

/** Repeats the moves on an order somebody else has changed meanwhile. */
export function rebase(before: Arrangement, after: Arrangement, now: Arrangement): Arrangement {
  return moves(before, after).reduce((order, { id, to, behind }) => {
    if (!placeOf(order, id) || !order[to.group]) return order;
    const known = behind !== null && placeOf(order, behind)?.group === to.group;
    return move(order, [id], to.group, known ? behind : (order[to.group]?.[to.place - 2] ?? null));
  }, now);
}

/** Takes one move back and leaves the others. */
export function undoMove(before: Arrangement, after: Arrangement, id: string): Arrangement {
  const home = placeOf(before, id);
  if (!home) return after;
  const earlier = (before[home.group] ?? []).slice(0, home.place - 1);
  const behind = earlier.findLast((other) => placeOf(after, other)?.group === home.group) ?? null;
  return move(after, [id], home.group, behind);
}
