import type { Cbor } from '../wire/cbor.ts';
import type { Described, Settings, Sketch } from './describe.ts';
import { words } from './pages.ts';

/** A large server: 100 plugins with 5 pages of 50 settings each, and a table of 10,000 rows. */

export const PLUGINS = 100;
const PAGES = ['general', 'messages', 'limits', 'worlds', 'rewards'];
const SETTINGS = 50;
export const ROWS = 10_000;

const kinds = [
  'Chat',
  'Homes',
  'Jobs',
  'Quests',
  'Votes',
  'Pets',
  'Kits',
  'Warps',
  'Mail',
  'Ranks',
];
const kindsBefore = [
  '',
  'Better',
  'Simple',
  'Ultra',
  'My',
  'Fast',
  'Super',
  'Magic',
  'Royal',
  'Tiny',
];
const things = ['delay', 'limit', 'radius', 'price', 'message', 'sound', 'world', 'reward'];
const parts = ['join', 'leave', 'death', 'trade', 'claim', 'teleport', 'login', 'season'];

export type CrowdPlugin = { readonly id: string; readonly title: string };

export const crowd: readonly CrowdPlugin[] = Array.from({ length: PLUGINS }, (_, index) => {
  const title = `${kindsBefore[Math.floor(index / 10)] ?? ''}${kinds[index % 10] ?? ''}`;
  return { id: title.toLowerCase(), title };
});

export const crowdPages = PAGES.map((id) => ({ id, title: words(id) }));

function setting(index: number): Sketch {
  const part = parts[index % parts.length] ?? '';
  const thing = things[Math.floor(index / parts.length) % things.length] ?? '';
  const path = `${part}.${thing}`;
  const title = words(`${part} ${thing}`);
  const help = `What the ${thing} is when it comes to a ${part}, for everybody on this server.`;
  switch (index % 4) {
    case 0:
      return { kind: 'switch', path, title, help, default: index % 8 === 0 };
    case 1:
      return { kind: 'number', path, title, help, default: index, from: 0, to: 1000, unit: 's' };
    case 2:
      return { kind: 'text', path, title, help, default: `The ${part} of %player%`, most: 200 };
    default:
      return {
        kind: 'choice',
        path,
        title,
        help,
        default: 'some',
        options: ['none', 'some', 'most', 'all'].map((value) => ({ value, label: words(value) })),
      };
  }
}

const all = Array.from({ length: SETTINGS }, (_, index) => setting(index));

export const crowdSettings = (plugin: string, page: string): Settings => ({
  title: words(page),
  help: `The ${page} of ${crowd.find(({ id }) => id === plugin)?.title ?? plugin}. This plugin is made up to fill the server.`,
  sections: parts.slice(0, 5).map((part, index) => ({
    id: part,
    title: words(part),
    fields: all.slice(index * 10, index * 10 + 10),
  })),
});

const TEXT = { kind: 'text' };
const PRICE = { kind: 'decimal', from: 0, decimals: 2 };

/** The page with the long table belongs to the first plugin. */
export const entriesPage: Described = {
  title: 'Entries',
  help: 'A long list, to see how it feels.',
  description: {
    blocks: [
      {
        kind: 'table',
        id: 'entries',
        noun: { one: 'entry', many: 'entries' },
        columns: [
          { path: 'name', title: 'Name', shape: TEXT, sort: true, search: true, narrow: true },
          { path: 'world', title: 'World', shape: { kind: 'world' }, sort: true },
          { path: 'owner', title: 'Owner', shape: TEXT, sort: true, search: true },
          { path: 'price', title: 'Price', shape: PRICE, sort: true, unit: 'coins' },
          { path: 'visits', title: 'Visits', shape: { kind: 'whole', from: 0 }, sort: true },
          { path: 'since', title: 'Since', shape: TEXT },
        ],
      },
    ],
  },
};

export type EntryRow = { readonly id: string; readonly cells: Readonly<Record<string, Cbor>> };

let rows: readonly EntryRow[] | undefined;

export function entries(): readonly EntryRow[] {
  let seed = 11;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const pick = (list: readonly string[]) => list[random(list.length)] ?? '';
  rows ??= Array.from({ length: ROWS }, (_, index) => ({
    id: `entry-${index}`,
    cells: {
      name: `${pick(parts)}_${pick(things)}_${index}`,
      world: pick(['world', 'world_nether', 'world_the_end', 'creative']),
      owner: pick(['Alex', 'Steve', 'Mia', 'Lena', 'Nova', 'Robin', 'Kai', 'Juno', 'Sasha']),
      price: random(100_000) / 100,
      visits: random(50_000),
      since: `2026-${String(1 + random(12)).padStart(2, '0')}-${String(1 + random(28)).padStart(2, '0')}`,
    },
  }));
  return rows;
}
