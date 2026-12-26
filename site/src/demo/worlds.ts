import type { Place, Value } from '../protocol.ts';
import { given, text } from '../read/parts.ts';
import { textOf } from '../values.ts';
import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';
import { type Described, field, type Sketch } from './describe.ts';

/**
 * A made-up plugin for many worlds. It shows what the others do not: cards, a list that stays
 * beside its object, steps, buttons, work that goes on, and numbers that live.
 */

export const WORLDS = 'worlds';
const GROUPS = 'groups';
export const WORLD_COLUMNS = ['state', 'group', 'players', 'size'];
export const GROUP_COLUMNS = ['limit', 'pvp'];

const looks = [
  { value: 'normal', label: 'Like the overworld', help: 'Hills, caves and villages.' },
  { value: 'flat', label: 'Flat', help: 'Grass as far as the eye reaches, for building.' },
  { value: 'empty', label: 'Empty', help: 'Nothing but one block to stand on.' },
];
const difficulties = ['peaceful', 'easy', 'normal', 'hard'].map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

const rules: readonly Sketch[] = [
  { kind: 'switch', path: 'pvp', title: 'Players can hurt each other' },
  { kind: 'choice', path: 'difficulty', title: 'Difficulty', options: difficulties },
  {
    kind: 'number',
    path: 'limit',
    title: 'Players at the same time',
    from: 1,
    to: 500,
    unit: 'players',
  },
];

const groupWords = [
  { value: 'survival', label: 'Survival' },
  { value: 'minigames', label: 'Minigames' },
  { value: 'events', label: 'Events' },
];
const groupField: Sketch = {
  kind: 'choice',
  path: 'group',
  title: 'Group',
  help: 'What the world does not say itself, its group says.',
  options: groupWords,
};

export const fieldsOfWorlds = (page: string): readonly Sketch[] =>
  page === GROUPS ? rules : [groupField, ...rules];

type Named = { readonly id: string; readonly name: string };
export type Start = Named & { readonly values: Readonly<Record<string, Cbor>> };

export const startsOf: Readonly<Record<string, readonly Start[]>> = {
  worlds: [
    { id: 'overworld', name: 'Overworld', values: { group: 'survival' } },
    { id: 'nether', name: 'The Nether', values: { group: 'survival', difficulty: 'hard' } },
    { id: 'arena', name: 'Arena', values: { group: 'minigames', limit: 24 } },
    { id: 'summer', name: 'Summer event 2027', values: { group: 'events' } },
  ],
  groups: [
    { id: 'survival', name: 'Survival', values: { pvp: false, difficulty: 'normal', limit: 80 } },
    { id: 'minigames', name: 'Minigames', values: { pvp: true, difficulty: 'easy', limit: 40 } },
    { id: 'events', name: 'Events', values: { pvp: false, difficulty: 'peaceful', limit: 200 } },
  ],
};

/** What the other parts of the made-up server do for this plugin. */
export type Around = {
  /** The own value of an object, `null` if it has none. */
  readonly value: (page: string, object: string, path: string) => Value;
  readonly all: (page: string) => readonly Named[];
  readonly make: (page: string, one: Start) => void;
  /** Something is different: whoever has the pages open asks again. */
  readonly changed: () => void;
};

type Order = {
  readonly id: string;
  readonly title: string;
  readonly unit: string;
  readonly parts: number;
  readonly since: number;
  readonly seconds: number;
  readonly place: Place;
  readonly after: () => void;
  /** What there is to say about it afterwards. */
  readonly answer?: Fields;
  end?: 'done' | 'refused' | 'part';
  share: number;
};

const seconds = () => Date.now() / 1000;
const HOUR = 3600;
export const slug = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
const refused = (why: string, path?: string): Fields =>
  given({
    refused: 'plugin',
    text: why,
    at: path === undefined ? undefined : [{ path, text: why }],
  });

export class Worlds {
  readonly #around: Around;
  readonly #orders: Order[] = [];
  readonly #out = new Set<string>(['summer']);
  readonly #drawn = new Map<string, number>([['overworld', seconds() - 26 * HOUR]]);

  constructor(around: Around) {
    this.#around = around;
  }

  #title = (page: string, id: string) =>
    this.#around.all(page).find((one) => one.id === id)?.name ?? id;

  /** What a world takes from its group. */
  above({ page, object }: Place, path: string): Value | undefined {
    if (page !== WORLDS || object === undefined || path === 'group') return undefined;
    const group = this.#around.value(WORLDS, object, 'group');
    return typeof group === 'string' ? this.#around.value(GROUPS, group, path) : undefined;
  }

  rows(page: string): readonly { readonly id: string; readonly cells: Fields }[] {
    return this.#around.all(page).map(({ id, name }) => {
      const own = (path: string) => this.#around.value(page, id, path);
      const cells: Fields =
        page === GROUPS
          ? { limit: own('limit'), pvp: own('pvp') }
          : {
              state: this.#out.has(id) ? 'out' : 'loaded',
              group: own('group'),
              players: this.#players(id),
              size: `${(((id.length * 37) % 90) / 10 + 0.4).toFixed(1)} GB`,
            };
      return { id, cells: { name, ...cells } };
    });
  }

  #players(id: string): number {
    if (this.#out.has(id)) return 0;
    const wave = Math.sin(seconds() / 9 + id.length);
    return Math.round(id === 'overworld' ? 31 + 4 * wave : 6 + 3 * wave);
  }

  /** What the blocks of a page show. */
  shown({ page, object }: Place, others: Fields = {}): Fields {
    if (page === 'today') return this.#today();
    if (object === undefined) return {};
    if (page === GROUPS) {
      const isTyped = Object.hasOwn(others, 'limit');
      const limit = isTyped ? others.limit : this.#around.value(GROUPS, object, 'limit');
      const inside = this.#around
        .all(WORLDS)
        .filter(({ id }) => this.#around.value(WORLDS, id, 'group') === object);
      const taking = inside.filter(({ id }) => this.#around.value(WORLDS, id, 'limit') === null);
      return {
        effect: {
          facts: [
            { title: 'Worlds in this group', value: inside.length },
            {
              title: 'That take its limit',
              value: taking.map(({ name }) => name).join(', ') || 'none',
            },
            { title: 'Room in them', value: taking.length * Number(limit ?? 0), unit: 'players' },
          ],
        },
      };
    }
    const drawn = this.#drawn.get(object);
    return {
      state: this.#out.has(object)
        ? { value: 'Not loaded', tone: 'info' }
        : { value: 'Loaded', tone: 'good' },
      players: { value: this.#players(object) },
      about: {
        facts: [
          { title: 'Name on the disk', value: `worlds/${object}` },
          {
            title: 'Map drawn',
            value: drawn ? new Date(drawn * 1000).toLocaleString('en') : 'never',
          },
        ],
      },
    };
  }

  #today(): Fields {
    const now = Math.floor(seconds());
    const players = this.#around.all(WORLDS).reduce((sum, { id }) => sum + this.#players(id), 0);
    const course = Array.from({ length: 24 }, (_, hour) =>
      Math.round(22 + 16 * Math.sin((hour - 6) / 3.8) + (hour % 5)),
    );
    return {
      now: { value: players, course: [...course.slice(-9), players] },
      memory: {
        value: Math.round(51 + players / 4) / 10,
        good: { from: 0, to: 7, title: 'Enough room' },
      },
      course: {
        times: course.map((_, index) => now - (24 - index) * HOUR),
        series: [{ title: 'Players', values: course }],
      },
      events: {
        entries: [
          { at: now - 340, text: 'Arena was reset', detail: 'by its own timer' },
          { at: now - 3 * HOUR, text: 'Mia entered Summer event 2027 for the first time' },
          { at: now - 9 * HOUR, text: 'The Nether was saved', detail: '212 regions in 1.4 s' },
        ],
      },
    };
  }

  orders(): Fields {
    for (const order of this.#orders) {
      if (order.end) continue;
      order.share = Math.min((seconds() - order.since) / order.seconds, 1);
      if (order.share < 1) continue;
      order.end = 'done';
      order.after();
      this.#around.changed();
    }
    return {
      orders: this.#orders.slice(0, 20).map((order) =>
        given({
          id: order.id,
          ...order.place,
          title: order.title,
          by: 'You',
          since: Math.floor(order.since),
          share: order.share,
          text: `${Math.floor(order.share * order.parts).toLocaleString('en')} of ${order.parts.toLocaleString('en')} ${order.unit}`,
          end: order.end,
          answer: order.end === 'done' ? order.answer : undefined,
          cancel: order.end ? undefined : true,
        }),
      ),
    };
  }

  cancel(id: string): Fields {
    const order = this.#orders.find((one) => one.id === id && !one.end);
    if (!order) return { refused: 'not-found' };
    order.end = 'part';
    return {};
  }

  #begin(id: string, order: Omit<Order, 'id' | 'since' | 'share'>): Fields {
    this.#orders.unshift({ ...order, id, since: seconds(), share: 0 });
    return { order: id };
  }

  /** Work at several stalls at once. */
  repair(id: string, place: Place, objects: readonly Fields[]): Fields {
    return this.#begin(id, {
      title: 'Repairing stalls',
      unit: 'blocks',
      parts: objects.length * 512,
      seconds: 5,
      place,
      after: () => undefined,
      answer: { done: { text: 'They look like new.', objects } },
    });
  }

  /** Somebody has pressed a button. `id` is that of the question. */
  press(id: string, { page, object }: Place, button: string, sent: Fields): Fields {
    const values = (sent.values ?? {}) as Fields;
    if (button === 'create') return this.#create(id, values, text(sent, 'step'));
    if (page !== WORLDS || object === undefined) return { refused: 'not-found' };
    const title = this.#title(WORLDS, object);
    const place = { plugin: WORLDS, page, object };
    switch (button) {
      case 'draw':
        if (this.#orders.some((one) => !one.end && one.place.object === object)) {
          return refused(`Something is going on in ${title} already.`);
        }
        return this.#begin(id, {
          title: `Drawing the map of ${title}`,
          unit: 'regions',
          parts: 212,
          seconds: 14,
          place,
          after: () => this.#drawn.set(object, seconds()),
        });
      case 'unload': {
        const count = this.#players(object);
        if (count && sent.asked !== true) {
          return { ask: 'sure', text: `${count} players are in it. They are taken to the spawn.` };
        }
        if (this.#out.has(object)) this.#out.delete(object);
        else this.#out.add(object);
        this.#around.changed();
        return {
          done: {
            text: `${title} is ${this.#out.has(object) ? 'not loaded any more' : 'loaded'}.`,
          },
        };
      }
      case 'quiet':
        return {
          done: {
            text: 'These values keep a world quiet.',
            values: { pvp: false, difficulty: 'peaceful' },
          },
        };
      case 'reset':
        return this.#begin(id, {
          title: `Resetting ${title}`,
          unit: 'regions',
          parts: 212,
          seconds: 8,
          place,
          after: () => this.#drawn.delete(object),
        });
      default:
        return { refused: 'not-found' };
    }
  }

  #create(id: string, values: Fields, step: string | undefined): Fields {
    const name = textOf(values['new-name'] ?? null).trim();
    const object = slug(name);
    if (this.#around.all(WORLDS).some((one) => one.id === object)) {
      return refused(`There is a world “${name}” already.`, 'new-name');
    }
    if (step !== undefined) return { done: {} };
    return this.#begin(id, {
      title: `Creating ${name}`,
      unit: 'chunks around the spawn',
      parts: 1089,
      seconds: 9,
      place: { plugin: WORLDS, page: WORLDS },
      after: () =>
        this.#around.make(WORLDS, {
          id: object,
          name,
          values: Object.fromEntries(
            ['group', 'pvp'].flatMap((path) => {
              const value = values[`new-${path}`] ?? null;
              return value === null ? [] : [[path, value]];
            }),
          ),
        }),
    });
  }
}

const noun = { one: 'world', many: 'worlds' };
const word = (options: readonly { value: string; label: string }[]) => ({
  kind: 'word',
  words: options.map(({ value, label }) => ({ value, title: label })),
});

/** What somebody without the right sees is the same; the buttons say what is missing. */
export function worldsPage(page: string, missing?: string): Described | undefined {
  const button = (id: string, title: string, more: Fields = {}): Fields =>
    given({ kind: 'button', id, title, mark: 'normal', missing, ...more });
  switch (page) {
    case WORLDS:
      return {
        title: 'Worlds',
        help: 'Each world of the server, and what counts in it.',
        description: {
          blocks: [
            {
              kind: 'steps',
              id: 'create',
              title: 'Create world',
              help: 'It is made in the background. Players notice nothing of it.',
              mark: 'normal',
              ...given({ missing }),
              blocks: [
                {
                  kind: 'section',
                  id: 'land',
                  title: 'Land',
                  blocks: [
                    {
                      ...field({
                        kind: 'text',
                        path: 'new-name',
                        title: 'Name',
                        default: '',
                        most: 32,
                      }),
                      shape: { kind: 'text', least: 1, most: 32 },
                    },
                    field({
                      kind: 'choice',
                      path: 'new-look',
                      title: 'What it looks like',
                      default: 'normal',
                      options: looks,
                    }),
                  ],
                },
                {
                  kind: 'section',
                  id: 'rules',
                  title: 'Rules',
                  help: 'All of it can be changed later.',
                  blocks: [
                    field({ ...groupField, path: 'new-group', default: 'survival' }),
                    field({ ...rules[0], path: 'new-pvp', default: false } as Sketch),
                  ],
                },
              ],
            },
            {
              kind: 'cards',
              id: WORLDS,
              noun,
              columns: [
                {
                  path: 'state',
                  title: 'State',
                  shape: word([
                    { value: 'loaded', label: 'Loaded' },
                    { value: 'out', label: 'Not loaded' },
                  ]),
                },
                { path: 'group', title: 'Group', shape: word(groupWords) },
                { path: 'players', title: 'Players', shape: { kind: 'whole' } },
                { path: 'size', title: 'On the disk', shape: { kind: 'text' } },
              ],
              filters: ['state', 'group'],
            },
            { kind: 'progress', id: 'going-on', title: 'Going on' },
          ],
          object: [
            {
              kind: 'columns',
              id: 'top',
              weights: [2, 1],
              blocks: [
                {
                  kind: 'section',
                  id: 'counts',
                  title: 'What counts here',
                  blocks: fieldsOfWorlds(WORLDS).map((one) => ({
                    ...field(one, missing),
                    ...(one.path !== 'group' && { 'above-title': 'its group' }),
                  })),
                },
                {
                  kind: 'section',
                  id: 'now',
                  title: 'Now',
                  blocks: [
                    { kind: 'badge', id: 'state', title: 'State', content: 'state' },
                    {
                      kind: 'metric',
                      id: 'players',
                      title: 'Players',
                      content: 'players',
                      live: 5,
                    },
                    { kind: 'facts', id: 'about', title: 'About', content: 'about' },
                  ],
                },
              ],
            },
            {
              kind: 'section',
              id: 'do',
              title: 'Actions',
              blocks: [
                button('draw', 'Draw the map', { help: 'Players can go on playing.' }),
                button('unload', 'Load or unload', { help: 'What is not loaded needs no memory.' }),
                button('quiet', 'Propose quiet rules', {
                  help: 'You look at them before they are saved.',
                }),
                button('reset', 'Reset world', {
                  help: 'Everything built in it is gone. This cannot be undone.',
                  mark: 'careful',
                  'type-to-confirm': 'reset',
                }),
                { kind: 'progress', id: 'going-on', title: 'Going on' },
              ],
            },
          ],
        },
      };
    case GROUPS:
      return {
        title: 'Groups',
        help: 'Rules that several worlds share.',
        description: {
          blocks: [
            {
              kind: 'master-detail',
              id: GROUPS,
              noun: { one: 'group', many: 'groups' },
              columns: [
                { path: 'limit', title: 'Players', shape: { kind: 'whole' }, narrow: true },
                { path: 'pvp', title: 'Fighting', shape: { kind: 'yes-no' } },
              ],
            },
          ],
          object: [
            {
              kind: 'section',
              id: 'rules',
              title: 'Rules',
              blocks: rules.map((one) => ({ ...field(one, missing), optional: false })),
            },
            {
              kind: 'facts',
              id: 'effect',
              title: 'What this means',
              content: 'effect',
              ask: true,
              with: ['limit'],
            },
          ],
        },
      };
    case 'today':
      return {
        title: 'Today',
        help: 'How the worlds are doing.',
        description: {
          blocks: [
            {
              kind: 'columns',
              id: 'numbers',
              blocks: [
                { kind: 'metric', id: 'now', title: 'Players', content: 'now', live: 5 },
                {
                  kind: 'meter',
                  id: 'memory',
                  title: 'Memory',
                  content: 'memory',
                  from: 0,
                  to: 8,
                  unit: 'GB',
                  live: 5,
                },
              ],
            },
            { kind: 'chart', id: 'course', title: 'Players over the day', content: 'course' },
            { kind: 'log', id: 'events', title: 'What happened', content: 'events' },
          ],
        },
      };
    default:
      return undefined;
  }
}
