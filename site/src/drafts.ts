import type { Moved } from './by-hand.ts';
import { kindOf } from './fields/register.ts';
import type { Unadded } from './fields/unadded.tsx';
import { isOrder, NEW, REMOVED } from './fields/objects.ts';
import { placements } from './order.ts';
import type { Field, Names, Place, Value } from './protocol.ts';
import { isField, NOT_THERE } from './protocol.ts';
import { readPlace } from './read/answers.ts';
import { readItem } from './read/page.ts';
import { at, given, isFields, map, maps, text } from './read/parts.ts';
import { arrangement, keyOf, record } from './values.ts';
import type { Fields } from './wire/news.ts';

/** A change nobody has saved yet. It carries what it needs to be read without its page. */
export type Draft = {
  readonly place: Place;
  /** The page that brings the values of `place`. */
  readonly home: Place;
  /** Where it is, in words: "spawn", "Settings". */
  readonly where: string;
  readonly field: Field;
  readonly was: Value;
  readonly version: string;
  readonly value: Value;
  /** Of ids that are new in the value. */
  readonly names?: Names;
  /** What was typed for it and not added. Until that is decided, nothing of it is saved. */
  readonly unadded?: Unadded;
  /** Set if it came from moving an object in its table, instead of typing. */
  readonly move?: Moved;
  /** Why the owner did not take it. */
  readonly refused?: string;
  /** Why there is no such field any more. */
  readonly lost?: string;
};

export type Drafts = ReadonlyMap<string, Draft>;

const placeFields = ({ plugin, page, object }: Place) => given({ plugin, page, object });

/** What was typed into forms that were not sent yet, by their place and block. */
export type Forms = Readonly<Record<string, Form>>;

export type Form = {
  readonly values: Fields;
  /** Those of secrets, which this browser does not keep. */
  readonly hidden: Fields;
  /** Of ids that were chosen. */
  readonly names?: Names;
  /** What was typed and not added, by the path of its field. */
  readonly unadded?: Readonly<Record<string, Unadded>>;
};

const readNames = (raw: Fields, name: string): Names | undefined => {
  const names = Object.entries(map(raw, name) ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return names.length > 0 ? new Map(names) : undefined;
};

const readUnadded = (raw: Fields | undefined): Unadded | undefined => {
  const all = Object.entries(raw ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return all.length > 0 ? Object.fromEntries(all) : undefined;
};

const readFormUnadded = (kept: Fields, key: string): Form['unadded'] => {
  const all = Object.entries(map(map(kept, 'form-unadded') ?? {}, key) ?? {}).flatMap(
    ([path, raw]): [string, Unadded][] => {
      const unadded = isFields(raw) ? readUnadded(raw) : undefined;
      return unadded ? [[path, unadded]] : [];
    },
  );
  return all.length > 0 ? Object.fromEntries(all) : undefined;
};

export const readForms = (kept: Fields): Forms => {
  const names = readNames(kept, 'form-names');
  return Object.fromEntries(
    Object.entries(map(kept, 'forms') ?? {}).flatMap(([key, form]) =>
      isFields(form)
        ? [
            [
              key,
              {
                values: form,
                hidden: {},
                ...given({ names, unadded: readFormUnadded(kept, key) }),
              },
            ],
          ]
        : [],
    ),
  );
};

/** For the browser's sealed store. Secrets are left out. */
export function writeDrafts(drafts: Drafts, forms: Forms = {}): Fields | null {
  const list = [...drafts.values()].filter(({ field }) => !kindOf(field)?.secret);
  const hasForms = Object.keys(forms).length > 0;
  if (!list.length && !hasForms) return null;
  return {
    ...(hasForms && {
      forms: Object.fromEntries(Object.entries(forms).map(([key, { values }]) => [key, values])),
      'form-names': Object.fromEntries(
        Object.values(forms).flatMap(({ names }) => [...(names ?? [])]),
      ),
      'form-unadded': Object.fromEntries(
        Object.entries(forms).map(([key, { unadded = {}, hidden }]) => [
          key,
          Object.fromEntries(Object.entries(unadded).filter(([path]) => !(path in hidden))),
        ]),
      ),
    }),
    drafts: list.map(
      ({ place, home, where, field, was, version, value, names, move, unadded }) => ({
        place: placeFields(place),
        home: placeFields(home),
        where,
        field: field.raw,
        was,
        version,
        value,
        ...(names && { names: Object.fromEntries(names) }),
        ...(move && { move }),
        ...(unadded && { unadded }),
      }),
    ),
  };
}

export function readDrafts(kept: Fields): Drafts {
  return new Map(
    maps(kept, 'drafts').flatMap((one): [string, Draft][] => {
      const [place, home, field] = [map(one, 'place'), map(one, 'home'), map(one, 'field')];
      const item = field && readItem(field);
      if (!place || !home || !item || !isField(item)) return [];
      const stands = readPlace(place);
      const draft: Draft = {
        place: stands,
        home: readPlace(home),
        where: text(one, 'where') ?? '',
        field: item,
        was: at(one, 'was') ?? null,
        version: text(one, 'version') ?? NOT_THERE,
        value: at(one, 'value') ?? null,
        ...given({
          names: readNames(one, 'names'),
          move: readMove(map(one, 'move')),
          unadded: readUnadded(map(one, 'unadded')),
        }),
      };
      return [[keyOf(stands, item.path), draft]];
    }),
  );
}

function readMove(kept: Fields | undefined): Moved | undefined {
  const kind = (['moved', 'group', 'shifted'] as const).find((one) => one === kept?.kind);
  if (!kept || !kind) return undefined;
  return { kind, was: text(kept, 'was') ?? '', now: text(kept, 'now') ?? '' };
}

/** Changes as they are sent, and which draft each of them came from. */
export type Order = {
  readonly changes: readonly Fields[];
  /** The key of the draft that a reason belongs to. */
  readonly keyFor: (change: number, path?: string) => string | undefined;
};

/**
 * What to do, in this order: values, places of old and new objects, removals. `version` gives the one
 * an object had when it was shown, so that none is removed unseen.
 */
export function orderOf(drafts: Drafts, version: (place: Place) => string): Order {
  const all = [...drafts];
  const removed = new Set(
    all.flatMap(([, { field, place }]) => (field.path === REMOVED ? [keyOf(place)] : [])),
  );
  const steps: { change: Fields; keys: ReadonlyMap<string, string>; first: string }[] = [];

  const values = Map.groupBy(
    all.filter(
      ([, { field, place }]) =>
        !isOrder(field) && !field.path.startsWith('@') && !removed.has(keyOf(place)),
    ),
    ([, { place }]) => keyOf(place),
  );
  for (const list of values.values()) {
    const set: Record<string, Value> = {};
    const unset: Record<string, Value> = {};
    const add: Record<string, Value> = {};
    const take: Record<string, Value> = {};
    const keys = new Map<string, string>();
    for (const [key, { field, was, value, version: seen }] of list) {
      keys.set(field.path, key);
      const parts = kindOf(field)?.parts?.(was, value);
      if (parts) {
        if (parts.add.length) add[field.path] = parts.add;
        if (parts.take.length) take[field.path] = parts.take;
      } else if (value === null) unset[field.path] = seen;
      else set[field.path] = { value, version: seen };
    }
    const [head] = list;
    if (!head) continue;
    const change = { ...placeFields(head[1].place), ...filled({ set, unset, add, take }) };
    steps.push({ change, keys, first: head[0] });
  }

  // New objects stand in the order of their page as soon as anything in it was moved.
  const made = new Map(all.filter(([, { field }]) => field.path === NEW));
  const making = (key: string, draft: Draft, where: Fields) => {
    const { group, ...own } = record(draft.value);
    const values = Object.entries(own).filter(([, value]) => value !== null);
    const change = {
      ...placeFields(draft.place),
      make: Object.fromEntries(values),
      ...(group !== undefined && { move: { group, ...where } }),
    };
    steps.push({ change, keys: new Map(), first: key });
    made.delete(key);
  };
  for (const [key, { field, place, was, value }] of all) {
    if (!isOrder(field)) continue;
    for (const { id, from, to, behind } of placements(arrangement(was), arrangement(value))) {
      const object = { ...place, object: id };
      const own = keyOf(object, NEW);
      const draft = made.get(own);
      if (draft) making(own, draft, { group: to.group, behind });
      else if (from) {
        const change = {
          ...placeFields(object),
          move: { from: from.group, group: to.group, behind },
        };
        steps.push({ change, keys: new Map(), first: key });
      }
    }
  }
  for (const [key, draft] of made) making(key, draft, {});

  for (const [key, { field, place }] of all) {
    if (field.path !== REMOVED) continue;
    const change = { ...placeFields(place), remove: version(place) };
    steps.push({ change, keys: new Map(), first: key });
  }
  return {
    changes: steps.map(({ change }) => change),
    keyFor: (change, path) => {
      const step = steps[change];
      return (path === undefined ? undefined : step?.keys.get(path)) ?? step?.first;
    },
  };
}

const filled = (parts: Readonly<Record<string, Fields | undefined>>): Fields =>
  Object.fromEntries(
    Object.entries(parts).flatMap(([name, part]) =>
      isFields(part) && Object.keys(part).length ? [[name, part]] : [],
    ),
  );
