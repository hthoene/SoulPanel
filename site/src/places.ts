import type { Arrangement } from './protocol.ts';

/**
 * Objects that stand in an order because each has a number, the lowest first. Finds the fewest
 * numbers that have to change for another order.
 */

export type Bounds = { readonly from?: number; readonly to?: number; readonly decimals: number };

/** One object in the wanted order. */
export type Slot = {
  /** What it has on the server. */
  readonly number: number | null;
  /** Where it stands in the same group on the server. */
  readonly place: number | undefined;
  /** Somebody has moved it, so it is the one to get a new number if there is a choice. */
  readonly moved: boolean;
};

/** Room that is left between two numbers where nothing limits it. */
const GAP = 10;

/** The numbers in the order of `slots`, or `null` if there are not enough between the bounds. */
export function numbersFor(
  slots: readonly Slot[],
  { from = -Infinity, to = Infinity, decimals }: Bounds,
): readonly (number | null)[] | null {
  // Counted in the smallest steps. What has no number stands behind all that have one.
  const scale = 10 ** Math.min(decimals, 6);
  const [least, most] = [Math.ceil(from * scale), Math.floor(to * scale)];
  const at = slots.map(({ number }) => (number === null ? Infinity : number * scale));
  const last = slots.length - 1;
  const kept = keep(slots, at, least, most);

  const all = [...at];
  let i = 0;
  while (i <= last) {
    if (kept.has(i)) {
      i++;
      continue;
    }
    let end = i;
    while (end <= last && !kept.has(end)) end++;
    const count = end - i;
    const low = i > 0 ? (all[i - 1] ?? 0) : undefined;
    const high = end <= last && at[end] !== Infinity ? at[end] : undefined;
    const fill = between(count, low, high, least, most, scale);
    if (!fill) return null;
    all.splice(i, count, ...fill);
    i = end;
  }
  return all.map((value, index) => {
    if (kept.has(index)) return slots[index]?.number ?? null;
    return Number((value / scale).toFixed(Math.min(decimals, 6)));
  });
}

/** The largest part that can stay as it is, with enough room for the others around it. */
function keep(slots: readonly Slot[], at: readonly number[], least: number, most: number) {
  type Chain = { readonly score: number; readonly before: number };
  const chains: (Chain | undefined)[] = [];
  const last = slots.length - 1;
  let best: { score: number; end: number } | undefined;
  for (const [j, slot] of slots.entries()) {
    const number = at[j] ?? Infinity;
    // Below 1, so that one more that stays always counts for more.
    const own = slot.moved ? 1 : 1 + 1 / (slots.length + 1);
    let chain: Chain | undefined =
      j === 0 || number - least >= j ? { score: own, before: -1 } : undefined;
    for (let i = j - 1; i >= 0; i--) {
      const before = chains[i];
      if (!before || before.score + own <= (chain?.score ?? 0)) continue;
      const other = at[i] ?? Infinity;
      const fits = number - other >= j - i;
      // Two with the same number stay in the order in which the server has them.
      const places = [slots[i]?.place, slot.place] as const;
      const isSame =
        i === j - 1 &&
        number === other &&
        places[0] !== undefined &&
        places[1] !== undefined &&
        places[0] < places[1];
      if (fits || isSame) chain = { score: before.score + own, before: i };
    }
    chains[j] = chain;
    if (chain && (j === last || most - number >= last - j) && chain.score > (best?.score ?? 0)) {
      best = { score: chain.score, end: j };
    }
  }
  const kept = new Set<number>();
  for (let i = best?.end ?? -1; i >= 0; i = chains[i]?.before ?? -1) kept.add(i);
  return kept;
}

/** So many numbers above `low` and below `high`, evenly spread. */
function between(
  count: number,
  low: number | undefined,
  high: number | undefined,
  least: number,
  most: number,
  scale: number,
): readonly number[] | null {
  const spread = (start: number, step: number) =>
    Array.from({ length: count }, (_, index) => Math.floor(start + step * (index + 1)));
  // In front of a bound there stays room as well, as long as there is any.
  const stepIn = (room: number) =>
    room < count ? null : Math.min(GAP * scale, Math.max(1, Math.floor(room / (count + 1))));
  if (high !== undefined) {
    if (low !== undefined) return spread(low, (high - low) / (count + 1));
    const step = stepIn(high - least);
    return step === null ? null : spread(high - step * (count + 1), step);
  }
  let start = low ?? Math.max(0, least - 1);
  if (low === undefined && most - start < count) {
    start = Number.isFinite(least) ? least - 1 : most - count;
  }
  const step = stepIn(most - start);
  return step === null ? null : spread(start, step);
}

/**
 * Which of the changed objects have really moved. The others only make room: they still stand as
 * before to each other and to all that stayed. `late` are those somebody has moved.
 */
export function movedOf(
  before: Arrangement,
  after: Arrangement,
  changed: ReadonlySet<string>,
  late: ReadonlySet<string>,
): ReadonlySet<string> {
  const moved = new Set<string>();
  for (const [group, ids] of Object.entries(after)) {
    const old = new Map((before[group] ?? []).map((id, index) => [id, index]));
    const now = new Map(ids.map((id, index) => [id, index]));
    const steady = ids.filter((id) => !changed.has(id) && old.has(id));
    const open = ids.filter((id) => changed.has(id));
    for (const id of [
      ...open.filter((one) => !late.has(one)),
      ...open.filter((one) => late.has(one)),
    ]) {
      const [was, is] = [old.get(id), now.get(id) ?? 0];
      const holds = (other: string) =>
        (old.get(other) ?? 0) < (was ?? 0) === (now.get(other) ?? 0) < is;
      if (was !== undefined && steady.every(holds)) steady.push(id);
      else moved.add(id);
    }
  }
  return moved;
}
