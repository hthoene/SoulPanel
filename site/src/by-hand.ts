import type { Draft, Drafts } from './drafts.ts';
import type { NumberField } from './fields/number.tsx';
import { show } from './fields/register.ts';
import { placeOf } from './order.ts';
import { movedOf, numbersFor } from './places.ts';
import type { Arrangement, Field, Noun, Option, Place, Value, Values } from './protocol.ts';
import { count, keyOf, same, textOf } from './values.ts';
import { number as write, t } from './text.ts';

/**
 * The objects of a table that people put in order: each has a number, and maybe a group with an
 * order of its own. A move becomes changes of these values, which are kept, saved and undone like
 * any other.
 */
export type ByHand = {
  /** The page of the table. */
  readonly place: Place;
  readonly noun: Noun;
  readonly number: NumberField;
  readonly within?: Field;
  /** Groups that are known even while nothing is in them. */
  readonly groups: readonly Option[];
  /** All objects, as the server lists them. */
  readonly rows: readonly { readonly id: string; readonly title: string }[];
};

/** What a change has to do with a move. */
export type Moved = {
  /**
   * `moved`: it says where the object went. `group`: the new group of an object whose number says so.
   * `shifted`: a new number that only makes room for others.
   */
  readonly kind: 'moved' | 'group' | 'shifted';
  /** Places in words, for `moved`. */
  readonly was: string;
  readonly now: string;
};

/** Changes one request can hold for certain. */
const MOST_CHANGES = 100;

type Has = {
  readonly drafts: Drafts;
  readonly values: Readonly<Record<string, Values>>;
};

export const objectOf = ({ place }: ByHand, id: string): Place => ({ ...place, object: id });

/** The name of a group in an arrangement. Never one that looks like a number, which would sort it. */
export const groupKey = (value: Value): string => (value === null ? '' : `=${textOf(value)}`);

const plain = (value: Value | undefined): number | null =>
  typeof value === 'number' || typeof value === 'bigint' ? Number(value) : null;

const stored = ({ values }: Has, place: Place, path: string): Value =>
  values[keyOf(place)]?.get(path)?.value ?? null;

const wanted = (has: Has, place: Place, path: string): Value => {
  const draft = has.drafts.get(keyOf(place, path));
  return draft ? draft.value : stored(has, place, path);
};

/** What the group of a key is as a value. */
function groupValues(list: ByHand, has: Has): ReadonlyMap<string, Value> {
  const { within } = list;
  if (!within) return new Map([['', null]]);
  const all = (read: typeof stored) =>
    list.rows.map(({ id }) => read(has, objectOf(list, id), within.path));
  // As the server lists them; what is only here comes last, so that no group jumps.
  const known = [...all(stored), ...list.groups.map(({ value }) => value), ...all(wanted)];
  return new Map(known.map((value) => [groupKey(value), value]));
}

export type Arranged = {
  /** As the server has it, and with what is not saved yet. Both name the same groups. */
  readonly before: Arrangement;
  readonly after: Arrangement;
  readonly groups: ReadonlyMap<string, Value>;
};

export function arranged(list: ByHand, has: Has): Arranged {
  const groups = groupValues(list, has);
  const sorted = (read: typeof stored): Arrangement => {
    const all = list.rows.map(({ id }, index) => {
      const place = objectOf(list, id);
      const group = list.within ? groupKey(read(has, place, list.within.path)) : '';
      // What somebody is just typing may be no number yet.
      const number =
        plain(read(has, place, list.number.path)) ?? plain(stored(has, place, list.number.path));
      return { id, index, group, number: number ?? Infinity };
    });
    all.sort((a, b) => (a.number === b.number ? a.index - b.index : a.number - b.number));
    const parts = Map.groupBy(all, ({ group }) => group);
    return Object.fromEntries(
      [...groups.keys()].map((key) => [key, (parts.get(key) ?? []).map(({ id }) => id)]),
    );
  };
  return { before: sorted(stored), after: sorted(wanted), groups };
}

/** Where an object stands, in words. */
export function placeWords(list: ByHand, { groups }: Arranged, order: Arrangement, id: string) {
  const at = placeOf(order, id);
  if (!at) return t('another place');
  return list.within
    ? t('{place} in {group}', {
        place: at.place,
        group: groupName(list, groups.get(at.group) ?? null),
      })
    : write(at.place);
}

export function groupName({ within, groups }: ByHand, value: Value): string {
  if (!within) return '';
  if (value === null)
    return within.noneTitle ?? t('no {group}', { group: within.title.toLowerCase() });
  return groups.find((one) => one.value === value)?.label ?? show(within, value);
}

export type Change = Pick<Draft, 'place' | 'home' | 'where' | 'field' | 'value' | 'move'>;

/** The changes that lead to the order `next`, or why it is not possible. `ids` are moved right now. */
export function changesFor(
  list: ByHand,
  has: Has,
  next: Arrangement,
  ids: readonly string[],
): readonly Change[] | string {
  const { number, within } = list;
  const now = arranged(list, has);
  const { before, after, groups } = now;
  const draftOf = (id: string, path: string) => has.drafts.get(keyOf(objectOf(list, id), path));
  const late = new Set([
    ...ids,
    ...list.rows.flatMap(({ id }) =>
      draftOf(id, number.path)?.move?.kind === 'moved' ? [id] : [],
    ),
  ]);

  const wantedNumbers = new Map<string, number | null>();
  const changed = new Set<string>();
  for (const [group, all] of Object.entries(next)) {
    if (same([...all], [...(after[group] ?? [])])) continue;
    const places = new Map((before[group] ?? []).map((id, index) => [id, index]));
    const slots = all.map((id) => {
      const draft = draftOf(id, number.path);
      // What somebody has typed stays, as long as it fits.
      const typed = draft && !draft.move ? plain(draft.value) : null;
      const own = typed ?? plain(stored(has, objectOf(list, id), number.path));
      return { number: own, place: places.get(id), moved: late.has(id) };
    });
    const given = numbersFor(slots, number);
    if (!given) {
      const { from, to } = number;
      const range = [from, to].map((one) => (one === undefined ? '…' : write(one)));
      return t('“{title}” has no room for another {one} between {from} and {to}.', {
        title: number.title,
        one: list.noun.one,
        from: range[0],
        to: range[1],
      });
    }
    all.forEach((id, index) => {
      const value = given[index] ?? null;
      wantedNumbers.set(id, value);
      const isMoved = placeOf(before, id)?.group !== group;
      if (isMoved || value !== (slots[index]?.number ?? null)) changed.add(id);
    });
  }
  if (changed.size > MOST_CHANGES) {
    return t('This needs new numbers for {things}, and {most} can be saved at once.', {
      things: count(changed.size, list.noun),
      most: MOST_CHANGES,
    });
  }

  const moved = movedOf(before, next, changed, late);
  const titles = new Map(list.rows.map(({ id, title }) => [id, title]));
  return [...wantedNumbers].flatMap(([id, value]): Change[] => {
    const place = objectOf(list, id);
    const base = { place, home: list.place, where: titles.get(id) ?? id };
    const draft = draftOf(id, number.path);
    const isTyped = draft !== undefined && !draft.move && same(draft.value, value);
    const isNew = value !== plain(stored(has, place, number.path));
    const own: Moved = moved.has(id)
      ? {
          kind: 'moved',
          was: placeWords(list, now, before, id),
          now: placeWords(list, now, next, id),
        }
      : { kind: 'shifted', was: '', now: '' };
    const changes: Change[] = [];
    if (!isTyped && (isNew || draft)) {
      const same = value === null ? null : stored(has, place, number.path);
      changes.push({ ...base, field: number, value: isNew ? value : same, move: own });
    }
    if (within) {
      const group = groups.get(placeOf(next, id)?.group ?? '') ?? null;
      const isOther = !same(group, stored(has, place, within.path));
      if (isOther || draftOf(id, within.path)) {
        const move: Moved =
          isNew && !isTyped ? { ...own, kind: 'group' } : { ...own, kind: 'moved' };
        changes.push({ ...base, field: within, value: group, move });
      }
    }
    return changes;
  });
}
