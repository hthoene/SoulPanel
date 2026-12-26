import type { Place, Value } from '../protocol.ts';
import { readPlace } from '../read/answers.ts';
import { at, flag, given, isFields, list, map, maps, number, text } from '../read/parts.ts';
import { same } from '../values.ts';
import type { Fields } from '../wire/news.ts';

/**
 * What the made-up server knows about people: proposals, the log, sessions and guests. As in the
 * real one, a proposal is only a list of changes until somebody agrees.
 */

export type Line = {
  readonly id: string;
  readonly at: number;
  readonly kind: string;
  readonly person: string;
  readonly by?: string;
  readonly browser?: string;
  readonly plugin?: string;
  readonly text: string;
  readonly detail?: string;
  readonly why?: string;
  /** What it was before, for taking it back. */
  readonly back?: readonly Back[];
  readonly isBack?: boolean;
};
type Back = {
  readonly place: Place;
  readonly path: string;
  readonly was: Value;
  readonly value: Value;
};

type Part = {
  readonly place: Place;
  readonly verb: string;
  readonly path?: string;
  readonly value?: Value;
  readonly was?: Value;
  readonly isOver?: boolean;
};
export type Proposal = {
  readonly id: number;
  readonly person: string;
  readonly by?: string;
  readonly at: number;
  readonly why?: string;
  readonly own?: boolean;
  readonly parts: readonly Part[];
};
export type PeopleData = {
  readonly proposals: readonly Proposal[];
  readonly log: readonly Line[];
  readonly ended: readonly string[];
};

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

/** What the other parts of the made-up server do for this one. */
export type Around = {
  readonly data: () => PeopleData;
  readonly keep: (data: PeopleData) => void;
  readonly value: (place: Place, path: string) => Value;
  readonly versionOf: (value: Value) => string;
  readonly version: (place: Place) => string;
  /** The field as a plugin describes it, and the name of its place. */
  readonly field: (place: Place, path: string) => Fields | undefined;
  readonly where: (place: Place) => string;
  readonly namesIn: (value: Value) => Fields | undefined;
  readonly save: (id: string, changes: readonly Fields[]) => Promise<Fields>;
  readonly tell: (news: string) => void;
};

const settings = (plugin: string): Place => ({ plugin, page: 'settings' });
const region = (name: string): Place => ({
  plugin: 'soulguard',
  page: 'regions',
  object: `world/${name}`,
});

export function beginning(mia: string): PeopleData {
  const line = (id: string, minutes: number, one: Omit<Line, 'id' | 'at'>): Line => ({
    ...one,
    id,
    at: now() - minutes * 60,
  });
  return {
    ended: [],
    proposals: [
      {
        id: 12,
        person: 'Mia',
        at: now() - 130 * 60,
        why: 'Many ask for longer undo, and the arena is too quiet.',
        parts: [
          { place: settings('souledit'), verb: 'set', path: 'history.steps', value: 200, was: 100 },
          { place: region('arena'), verb: 'set', path: 'greeting', value: 'Fight!', was: null },
          { place: region('arena'), verb: 'set', path: 'priority', value: 20, was: 10 },
          { place: region('arena'), verb: 'add', path: 'members', value: [mia] },
          {
            place: region('spawn'),
            verb: 'set',
            path: 'console-command-on-entry',
            value: 'give %player% bread',
            was: null,
          },
        ],
      },
      {
        id: 9,
        person: 'Leo',
        by: 'Alex',
        at: now() - 26 * 3600,
        parts: [
          {
            place: { plugin: 'shop', page: 'stalls', object: 'bakery' },
            verb: 'set',
            path: 'rent',
            value: 1.5,
            was: 2.5,
          },
        ],
      },
    ],
    log: [
      line('c', 12, {
        kind: 'change',
        person: 'Mia',
        browser: 'Firefox on Linux',
        plugin: 'shop',
        text: 'Shop: 3 values saved',
        detail:
          'Items · bread · Buy: 2 → 3\nItems · apple · Buy: 1 → 2\nItems · apple · Sell: 0.5 → 1',
      }),
      line('b', 95, {
        kind: 'question',
        person: 'Alex',
        text: 'Asked in the game: yes, from Steve',
        detail: 'SoulGuard · Regions · spawn · Command for the console',
      }),
      line('a', 26 * 60, {
        kind: 'proposal',
        person: 'Leo',
        by: 'Alex',
        browser: 'Safari on iPhone',
        plugin: 'shop',
        text: 'Shop: proposal 9',
      }),
      line('9', 27 * 60, {
        kind: 'guest',
        person: 'Alex',
        text: 'Leo: invited as moderator',
      }),
      line('8', 28 * 60, {
        kind: 'refusal',
        person: 'Mia',
        browser: 'Firefox on Linux',
        plugin: 'souledit',
        text: 'SoulEdit: refused',
        detail: 'Settings · Blocks in one edit',
        why: 'The right soulpanel.edit.souledit.settings is missing.',
      }),
      ...Array.from({ length: 70 }, (_, index) =>
        line(`old-${index}`, (3 + index) * 24 * 60, {
          kind: 'session',
          person: index % 3 ? 'Mia' : 'Alex',
          browser: index % 3 ? 'Firefox on Linux' : 'Chrome on Windows',
          text: `Session ${90 - index}: opened`,
        }),
      ),
    ],
  };
}

const guests = () => [
  { id: 'g1', name: 'Leo', by: 'Alex', role: 'moderator', until: now() + 5 * DAY, state: 'away' },
  { id: 'g2', name: 'Ada', by: 'Steve', role: 'viewer', until: now() + DAY, state: 'open' },
  { id: 'g3', name: 'Tom', by: 'Alex', role: 'builder', until: now() + 2 * DAY, state: 'closed' },
];

const sessions = (): readonly (Fields & { readonly id: string })[] => [
  {
    id: '31',
    person: 'Alex',
    kind: 'player',
    browser: 'This browser',
    sign: 'KTRE',
    since: now() - 240,
    here: true,
    this: true,
    'can-end': true,
  },
  {
    id: '30',
    person: 'Mia',
    kind: 'player',
    browser: 'Firefox on Linux',
    sign: 'WQBN',
    since: now() - 5400,
    here: true,
    'can-end': true,
  },
  {
    id: '28',
    person: 'Leo',
    kind: 'guest',
    by: 'Alex',
    browser: 'Safari on iPhone',
    sign: 'MZPA',
    since: now() - 9000,
    here: false,
    'can-end': true,
  },
  {
    id: '27',
    person: 'Console',
    kind: 'console',
    since: now() - 9400,
    here: false,
    'can-end': true,
  },
];

export class People {
  readonly #around: Around;

  constructor(around: Around) {
    this.#around = around;
  }

  #change(part: Partial<PeopleData>): void {
    this.#around.keep({ ...this.#around.data(), ...part });
  }

  note(line: Omit<Line, 'id' | 'at'>): void {
    const { log } = this.#around.data();
    this.#change({ log: [{ ...line, id: `${now()}-${log.length}`, at: now() }, ...log] });
  }

  /** `undefined`: the question is about something else. */
  async answer(id: string, question: Fields): Promise<Fields | undefined> {
    switch (text(question, 'ask')) {
      case 'log':
        return this.#log(question);
      case 'sessions': {
        const { ended } = this.#around.data();
        return { sessions: sessions().filter((one) => !ended.includes(one.id)) };
      }
      case 'end-session':
        this.#change({
          ended: [...this.#around.data().ended, text(question, 'session') ?? ''],
        });
        this.#around.tell('sessions');
        return {};
      case 'guests':
        return { guests: guests() };
      case 'proposals':
        return { proposals: this.#around.data().proposals.map((one) => this.#head(one)) };
      case 'proposal':
        return this.#shown(number(question, 'proposal'));
      case 'propose':
        return this.#propose(question);
      case 'decide':
        return this.#decide(id, question);
      case 'undo':
        return this.#undo(id, question);
      default:
        return undefined;
    }
  }

  #log(question: Fields): Fields {
    const where = map(question, 'where') ?? {};
    const search = (text(question, 'search') ?? '').toLowerCase();
    const is = (name: 'plugin' | 'kind' | 'person', one: Line) =>
      [undefined, one[name], name === 'person' ? one.by : undefined].includes(text(where, name));
    const all = this.#around.data().log;
    const from = all.findIndex(({ id }) => id === text(question, 'before')) + 1;
    const fits = all
      .slice(from)
      .filter(
        (one) =>
          is('plugin', one) &&
          is('kind', one) &&
          is('person', one) &&
          one.at >= (number(where, 'from') ?? 0) &&
          `${one.person} ${one.text} ${one.detail ?? ''}`.toLowerCase().includes(search),
      );
    const lines = fits.slice(0, number(question, 'count') ?? 8);
    return {
      log: lines.map(({ back, isBack, ...line }) =>
        given({
          ...line,
          undo: back && (isBack ? 'done' : 'yes'),
          number: back && all.length - all.findIndex((one) => one.id === line.id),
        }),
      ),
      ...(fits.length > lines.length && { more: lines.at(-1)?.id ?? '' }),
    };
  }

  #head({ id, person, by, at: when, why, own, parts }: Proposal): Fields {
    const open = parts.filter(({ isOver }) => !isOver);
    const places = new Map(open.map(({ place }) => [this.#around.where(place), place]));
    return given({
      id,
      person,
      by,
      at: when,
      until: when + 30 * DAY,
      why,
      own,
      count: open.length,
      places: [...places].map(([title, place]) => ({ ...place, title })),
    });
  }

  #shown(id: number | undefined): Fields {
    const one = this.#around.data().proposals.find((other) => other.id === id);
    if (!one) return { refused: 'not-found' };
    const changes = one.parts.flatMap((part, index) => {
      if (part.isOver) return [];
      const { place, verb, path, value, was } = part;
      const field = path === undefined ? undefined : this.#around.field(place, path);
      const present = path === undefined ? undefined : this.#around.value(place, path);
      const isList = verb === 'add' || verb === 'take';
      const state =
        isList || present === undefined
          ? 'same'
          : same(present, value ?? null)
            ? 'done'
            : same(present, was ?? null)
              ? 'same'
              : 'changed';
      return [
        given({
          index,
          ...place,
          where: this.#around.where(place),
          title: (field && text(field, 'title')) ?? path ?? verb,
          verb,
          path,
          was,
          value,
          now: present,
          version:
            present === undefined
              ? verb === 'remove'
                ? this.#around.version(place)
                : undefined
              : this.#around.versionOf(present),
          shape: field && map(field, 'shape'),
          mark: (field && text(field, 'mark')) ?? 'normal',
          names: this.#around.namesIn(value ?? null),
          state,
          ...(one.own
            ? { missing: 'Somebody else has to agree to what you have proposed yourself.' }
            : { can: true }),
        }),
      ];
    });
    return { ...this.#head(one), changes };
  }

  #propose(question: Fields): Fields {
    const { proposals } = this.#around.data();
    const id = Math.max(12, ...proposals.map((one) => one.id)) + 1;
    const parts = maps(question, 'changes').flatMap((change): Part[] => {
      const place = readPlace(change);
      const was = (path: string) => this.#around.value(place, path);
      const lists = (['add', 'take'] as const).flatMap((verb) =>
        Object.entries(map(change, verb) ?? {}).map(([path, value]) => ({
          place,
          verb,
          path,
          value,
        })),
      );
      const making = map(change, 'make');
      return [
        ...Object.entries(map(change, 'set') ?? {}).map(([path, one]) => ({
          place,
          verb: 'set',
          path,
          value: isFields(one) ? (at(one, 'value') ?? null) : null,
          was: was(path),
        })),
        ...Object.keys(map(change, 'unset') ?? {}).map((path) => ({
          place,
          verb: 'unset',
          path,
          was: was(path),
        })),
        ...lists,
        ...(making ? [{ place, verb: 'make', value: making }] : []),
        ...(at(change, 'remove') === undefined ? [] : [{ place, verb: 'remove' }]),
      ];
    });
    const why = text(question, 'why');
    const one: Proposal = {
      id,
      person: 'Alex',
      at: now(),
      own: true,
      ...(why !== undefined && { why }),
      parts,
    };
    this.#change({ proposals: [one, ...proposals] });
    this.note({
      kind: 'proposal',
      person: 'Alex',
      browser: 'This browser',
      text: `Proposal ${id}`,
    });
    this.#around.tell('proposals');
    return { proposal: id };
  }

  async #decide(id: string, question: Fields): Promise<Fields> {
    const nr = number(question, 'proposal');
    const one = this.#around.data().proposals.find((other) => other.id === nr);
    if (!one) return { refused: 'not-found' };
    const yes = maps(question, 'yes');
    const over = new Set(list(question, 'no').map(Number));
    let answer: Fields = { plugins: [] };
    if (yes.length) {
      const changes = yes.flatMap((said) => {
        const part = one.parts[number(said, 'index') ?? -1];
        return part ? [changeOf(part, text(said, 'version') ?? 'none')] : [];
      });
      answer = await this.#around.save(id, changes);
      const good = maps(answer, 'plugins').filter((part) =>
        ['saved', 'in-force'].includes(text(part, 'result') ?? ''),
      );
      for (const said of yes) {
        const index = number(said, 'index') ?? -1;
        if (good.some(({ plugin }) => plugin === one.parts[index]?.place.plugin)) over.add(index);
      }
    }
    const parts = one.parts.map((part, index) =>
      over.has(index) ? { ...part, isOver: true } : part,
    );
    const rest = this.#around.data().proposals.filter((other) => other.id !== nr);
    const isOver = parts.every((part) => part.isOver);
    this.#change({ proposals: isOver ? rest : [{ ...one, parts }, ...rest] });
    this.#around.tell('proposals');
    return answer;
  }

  async #undo(id: string, question: Fields): Promise<Fields> {
    const { log } = this.#around.data();
    const line = log[log.length - Number(list(question, 'numbers')[0])];
    if (!line?.back || line.isBack) {
      return { refused: 'not-found', text: 'This was taken back already.' };
    }
    const changed = line.back.find(
      ({ place, path, value }) => !same(this.#around.value(place, path), value),
    );
    if (changed) {
      const why = 'Somebody has changed it since.';
      return { plugins: [{ plugin: changed.place.plugin, result: 'conflict', text: why }] };
    }
    const changes = line.back.map(({ place, path, was, value }) => ({
      ...place,
      ...(was === null
        ? { unset: { [path]: this.#around.versionOf(value) } }
        : { set: { [path]: { value: was, version: this.#around.versionOf(value) } } }),
    }));
    const answer = await this.#around.save(id, changes);
    if (maps(answer, 'plugins').every(({ result }) => result === 'saved')) {
      const { log: lines } = this.#around.data();
      this.#change({
        log: lines.map((one) => (one.id === line.id ? { ...one, isBack: true } : one)),
      });
    }
    return answer;
  }
}

function changeOf({ place, verb, path = '', value = null }: Part, version: string): Fields {
  const where = given({ ...place });
  switch (verb) {
    case 'set':
      return { ...where, set: { [path]: { value, version } } };
    case 'unset':
      return { ...where, unset: { [path]: version } };
    case 'remove':
      return { ...where, remove: version };
    case 'make':
      return { ...where, make: value };
    default:
      return { ...where, [verb]: { [path]: value } };
  }
}

/** The description as somebody gets it who may only propose. */
export function proposing(from: Fields): Fields {
  const deep = (value: Value): Value => {
    if (Array.isArray(value)) return (value as readonly Value[]).map(deep);
    if (!isFields(value)) return value;
    const all = Object.fromEntries(Object.entries(value).map(([name, one]) => [name, deep(one)]));
    const isField = at(all, 'path') !== undefined && at(all, 'mark') !== undefined;
    return isField && !flag(all, 'missing') ? { ...all, proposes: true } : all;
  };
  return deep(from) as Fields;
}
