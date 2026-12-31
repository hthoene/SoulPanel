import type {
  Done,
  Fate,
  Hit,
  LogEntry,
  Names,
  Option,
  PageAnswer,
  Place,
  Row,
  Rows,
  Saved,
  SaveResult,
  SaveStep,
  Stamped,
  Start,
  Value,
  Values,
  Verb,
  Work,
} from '../protocol.ts';
import { NOT_THERE, UNKNOWN } from '../protocol.ts';
import type { Fields } from '../wire/news.ts';
import {
  at,
  flag,
  given,
  isFields,
  isList,
  list,
  map,
  maps,
  readCounts,
  number,
  text,
  texts,
  readOptions,
} from './parts.ts';

/** Reads the answers and news of the game server. Unknown parts are passed over. */

export function readPlace(from: Fields): Place {
  return {
    plugin: text(from, 'plugin') ?? '',
    page: text(from, 'page') ?? '',
    ...given({ object: text(from, 'object') }),
  };
}

/** The place of one of several, where it stands as `place`. */
const placeOf = (one: Fields): Place => readPlace(map(one, 'place') ?? {});

export function readStart(from: Fields): Start {
  const files = map(from, 'files');
  return {
    server: text(from, 'server') ?? 'your server',
    person: text(from, 'person') ?? '',
    role: text(from, 'role') ?? '',
    may: new Set(texts(from, 'may')),
    plugins: maps(from, 'plugins').map((plugin) => ({
      id: text(plugin, 'id') ?? '',
      title: text(plugin, 'title') ?? text(plugin, 'id') ?? '',
      version: text(plugin, 'version') ?? '',
      ...given({ help: text(plugin, 'help'), state: text(plugin, 'state') }),
      pages: maps(plugin, 'pages').map((page) => ({
        id: text(page, 'id') ?? '',
        title: text(page, 'title') ?? text(page, 'id') ?? '',
        ...given({ count: number(page, 'count') }),
      })),
      settings: new Set(texts(plugin, 'settings')),
    })),
    waiting: maps(from, 'waiting').map((one) => ({
      place: placeOf(one),
      path: text(one, 'path') ?? '',
      text: text(one, 'text') ?? text(one, 'path') ?? '',
    })),
    ...(files && {
      files: {
        most: number(files, 'most') ?? 0,
        piece: Math.max(number(files, 'piece') ?? PIECE, 1),
      },
    }),
  };
}

/** Of a file, if the server does not say how large. */
const PIECE = 64 << 10;

export const readLog = (from: Fields): readonly LogEntry[] =>
  maps(from, 'log').map((one, index) => ({
    id: text(one, 'id') ?? String(index),
    at: number(one, 'at') ?? 0,
    text: text(one, 'text') ?? '',
    ...given({ person: text(one, 'person'), detail: text(one, 'detail') }),
  }));

/** Whether there is a secret, will be one, and what of it is not known. */
function readSecret(from: Fields): Pick<Stamped, 'until' | 'isSet' | 'isUnclear'> & {
  readonly stored?: Value;
} {
  const isSet = flag(from, 'set');
  const counts = at(from, 'counts');
  if (at(from, 'set-stored') === undefined) {
    // An owner that knows no better word says only when a change counts.
    const waits = counts !== undefined && readCounts(counts) !== 'now';
    return waits ? { isSet, isUnclear: true, stored: true } : { isSet };
  }
  const willBe = flag(from, 'set-stored');
  if (!isSet && !willBe) return { isSet };
  return { isSet, stored: willBe || null, until: isSet || null };
}

export function readStamped(from: Fields): Stamped {
  const secret = at(from, 'set') === undefined ? undefined : readSecret(from);
  const isAbove = text(from, 'from') === 'above';
  // What comes from above is not its own: setting the same here is a change.
  const live = isAbove ? null : (at(from, 'value') ?? (secret?.isSet ? true : null));
  const stored = at(from, 'stored');
  const by = map(from, 'by');
  const names = map(from, 'names');
  const counts = at(from, 'counts');
  return {
    value: secret?.stored !== undefined && !isAbove ? secret.stored : (stored ?? live),
    version: text(from, 'version') ?? NOT_THERE,
    ...given({
      until: stored === undefined || secret ? secret?.until : live,
      isSet: secret?.isSet,
      isUnclear: secret?.isUnclear,
      above: isAbove ? at(from, 'value') : at(from, 'above'),
      names: names && namesIn(names),
      counts: counts === undefined ? undefined : readCounts(counts),
      by: by && {
        name: text(by, 'name') ?? 'Somebody',
        how: text(by, 'how') ?? '',
        ...given({ at: number(by, 'at') }),
      },
      state: text(from, 'text'),
    }),
  };
}

export const namesIn = (from: Fields): Names =>
  new Map(
    Object.entries(from).flatMap(([id, name]) => (typeof name === 'string' ? [[id, name]] : [])),
  );

export function readValues(from: Fields | undefined): Values {
  return new Map(
    Object.entries(from ?? {}).flatMap(([path, one]) =>
      isFields(one) ? [[path, readStamped(one)]] : [],
    ),
  );
}

const VERBS: readonly Verb[] = ['change', 'make', 'remove'];

const PROPOSED = { change: 'propose', make: 'propose-make', remove: 'propose-remove' } as const;

/** What the person can do here, and what of it only as a proposal. Other words allow nothing. */
export function readCan(from: Fields): Pick<PageAnswer, 'can' | 'proposes'> {
  const said = new Set(texts(from, 'can'));
  const proposes = VERBS.filter((verb) => !said.has(verb) && said.has(PROPOSED[verb]));
  return {
    can: new Set([...VERBS.filter((verb) => said.has(verb)), ...proposes]),
    proposes: new Set(proposes),
  };
}

/**
 * Rows name their columns once: `paths`, then for each row `[id, title, cells, more]`. In `more` are
 * the versions of the cells, if they can be changed in the row, that of the whole object, a help text
 * and a colour.
 */
export function readRows(from: Fields): Rows {
  const paths = texts(from, 'paths');
  const named = map(from, 'names');
  const names = named && namesIn(named);
  const rows = list(from, 'rows').flatMap((row): Row[] => {
    if (!isList(row)) return [];
    const [id, title, cells, rest] = row;
    if (typeof id !== 'string') return [];
    const more = isFields(rest) ? rest : {};
    const versions = list(more, 'versions');
    const colour = text(more, 'colour');
    return [
      {
        id,
        title: typeof title === 'string' ? title : id,
        ...given({
          help: text(more, 'help'),
          version: text(more, 'version'),
          colour: /^#[0-9a-f]{6}$/i.test(colour ?? '') ? colour : undefined,
        }),
        cells: new Map(
          paths.map((path, index) => {
            const version = versions[index];
            return [
              path,
              {
                value: (isList(cells) ? cells[index] : undefined) ?? null,
                version: typeof version === 'string' ? version : UNKNOWN,
                ...given({ names }),
              },
            ];
          }),
        ),
      },
    ];
  });
  return {
    rows,
    more: flag(from, 'more'),
    ...given({ total: number(from, 'total'), all: number(from, 'all') }),
  };
}

export const readAllRows = (from: Fields | undefined): ReadonlyMap<string, Rows> =>
  new Map(
    Object.entries(from ?? {}).flatMap(([id, rows]) =>
      isFields(rows) ? [[id, readRows(rows)]] : [],
    ),
  );

export const readChoices = (from: Fields): readonly Option[] => readOptions(from, 'options');

/** As choices, and for blocks with their properties. */
export const readNames = (from: Fields): readonly Option[] =>
  maps(from, 'names').flatMap((one) => {
    const [option] = readOptions({ all: [one] }, 'all');
    const properties = map(one, 'properties');
    if (!option) return [];
    const each: Record<string, readonly string[]> = {};
    for (const name of Object.keys(properties ?? {})) each[name] = texts(properties ?? {}, name);
    return [{ ...option, ...(properties && { properties: each }) }];
  });

export const readHits = (from: Fields): readonly Hit[] =>
  maps(from, 'hits').map((one) => ({
    place: placeOf(one),
    title: text(one, 'title') ?? '',
    group: text(one, 'group') ?? '',
    ...given({ path: text(one, 'path'), help: text(one, 'help') }),
  }));

export function readStep(from: Fields): SaveStep | null {
  const step = text(from, 'step');
  if (step === 'checking' || step === 'asked' || step === 'saving') return { step };
  if (step === 'in-force') return { step, plugin: text(from, 'plugin') ?? '' };
  return null;
}

const readEach = (from: Fields): readonly Fate[] =>
  maps(from, 'objects').flatMap((one) => {
    const object = text(one, 'object');
    if (object === undefined) return [];
    // Whatever else it is, a refusal is none that it was done.
    const refused = at(one, 'refused') === undefined ? undefined : (text(one, 'refused') ?? '');
    return [
      { object, ...given({ refused, text: text(one, 'text'), version: text(one, 'version') }) },
    ];
  });

/** An answer to a button, but for the blocks in it. `null`: it does not say that anything was done. */
export function readDone(
  from: Fields,
): Exclude<Done, { kind: 'done' }> | Omit<DoneFor, 'items'> | null {
  const id = text(from, 'order');
  if (id !== undefined) return { kind: 'work', id, each: readEach(from) };
  if (text(from, 'ask') !== undefined) return { kind: 'ask', text: text(from, 'text') ?? '' };
  const done = map(from, 'done');
  if (!done) return null;
  const link = map(done, 'link');
  return {
    kind: 'done',
    values: map(done, 'values') ?? {},
    each: readEach(done),
    ...given({
      text: text(done, 'text'),
      link: link && { ...readPlace(link), ...given({ path: text(link, 'block') }) },
    }),
  };
}

type DoneFor = Extract<Done, { kind: 'done' }>;

const ENDS = ['done', 'unsaved', 'refused'] as const;

export const readWork = (from: Fields): readonly Work[] =>
  maps(from, 'orders').flatMap((one): Work[] => {
    const id = text(one, 'id');
    if (id === undefined) return [];
    const place = readPlace(one);
    const end = text(one, 'end');
    const share = number(one, 'share');
    const answer = map(one, 'answer') ?? {};
    const done = map(answer, 'done');
    const over: Work['end'] =
      end === undefined ? undefined : (ENDS.find((known) => known === end) ?? 'other');
    return [
      {
        id,
        plugin: place.plugin,
        title: text(one, 'title') ?? '',
        canStop: flag(one, 'cancel'),
        each: done ? readEach(done) : [],
        ...(place.page && { place }),
        ...given({
          by: text(one, 'by'),
          since: number(one, 'since'),
          share: share === undefined ? undefined : Math.min(Math.max(share, 0), 1),
          text: text(one, 'text'),
          end: over,
          said: text(done ?? answer, 'text'),
        }),
      },
    ];
  });

/** What is wrong with single values of a request. */
export const readFaults = (from: Fields): ReadonlyMap<string, string> =>
  new Map(
    maps(from, 'at').flatMap((one) => {
      const [path, why] = [text(one, 'path'), text(one, 'text')];
      return path === undefined || why === undefined ? [] : [[path, why]];
    }),
  );

const RESULTS = ['saved', 'in-force', 'refused', 'conflict', 'unknown'] as const;

export const readResults = (from: Fields): readonly SaveResult[] =>
  maps(from, 'plugins').map((one) => {
    const word = text(one, 'result');
    return {
      plugin: text(one, 'plugin') ?? '',
      // Whatever a newer server means by another word, it did not say "saved".
      result: RESULTS.find((known) => known === word) ?? 'unknown',
      ...given({ text: text(one, 'text') }),
      made: new Map(
        maps(one, 'made').flatMap((made) => {
          const [change, object] = [number(made, 'change'), text(made, 'object')];
          return change === undefined || object === undefined ? [] : [[change, object]];
        }),
      ),
      at: maps(one, 'at').map((part) => {
        const now = map(part, 'now');
        return {
          change: number(part, 'change') ?? -1,
          ...given({
            path: text(part, 'path'),
            text: text(part, 'text'),
            now: now && readStamped(now),
          }),
        };
      }),
    };
  });

export const readSaved = (from: Fields): Saved => ({
  results: readResults(from),
  isProposed: at(from, 'proposal') !== undefined,
});
