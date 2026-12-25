import type { Cbor } from '../wire/cbor.ts';
import type { Choice, Sketch } from './describe.ts';
import { type Region, words } from './pages.ts';

/** Regions, people and items of the made-up server. The same at each start. */

const FULL: [number, number] = [-64, 319];

const region = (
  world: string,
  name: string,
  [x1, z1, x2, z2]: [number, number, number, number],
  [y1, y2] = FULL,
): Region => ({ id: `${world}/${name}`, name, world, from: [x1, y1, z1], to: [x2, y2, z2] });

const towns = [
  'aldbury',
  'birchfield',
  'cliffside',
  'dunmore',
  'eastmarsh',
  'fernhill',
  'greywater',
];

export const regions: readonly Region[] = [
  region('world', 'spawn', [-64, -48, 63, 47]),
  region('world', 'shops', [8, -20, 47, 11], [60, 90]),
  region('world', 'arena', [-52, 12, -21, 39], [50, 120]),
  region('world', 'harbour', [70, -90, 150, 20]),
  region('world_nether', 'nether_hub', [-32, -32, 31, 31], [0, 127]),
  region('creative', 'event_winter', [0, 0, 255, 255]),
  region('creative', 'event_races', [300, 0, 811, 127]),
  ...towns.flatMap((town, t) =>
    Array.from({ length: 29 }, (_, i) => {
      const x = 400 * (t - 3) + (i % 6) * 40;
      const z = 600 + Math.floor(i / 6) * 40;
      return i === 0
        ? region('world', town, [x, z, x + 239, z + 199])
        : region('world', `${town}_${String(i).padStart(2, '0')}`, [x, z, x + 31, z + 31]);
    }),
  ),
  region(
    'world',
    'old_mine_with_the_long_tunnel_below_the_mountains',
    [900, 200, 1400, 260],
    [-60, 40],
  ),
  region('world', 'lighthouse', [160, -120, 190, -90]),
  region('world_the_end', 'end_portal', [-10, -10, 10, 10], [50, 80]),
  region('creative', 'plots_border', [-500, -500, -480, 500]),
];

const names = [
  'Alex',
  'Steve',
  'Mia',
  'Lena',
  'Nova',
  'Robin',
  'Kai',
  'Juno',
  'Sasha',
  'Emre',
  'Ida',
  'Tomasz',
];

export const people: readonly Choice[] = [
  ...['admin', 'builder', 'moderator', 'default'].map((name) => ({
    value: `group:${name}`,
    label: `Group ${name}`,
    help: 'Everybody in this group',
  })),
  ...names.map((name) => ({ value: `player:${name}`, label: name, help: 'Player' })),
];

export function regionValues({ name }: Region, index: number): Record<string, Cbor> {
  if (name === 'spawn') {
    return {
      owners: ['player:Alex', 'group:admin'],
      members: ['player:Steve', 'player:Mia', 'group:builder'],
      priority: 10,
      build: 'deny',
      pvp: 'deny',
      'mob-spawning': 'deny',
      greeting: 'Welcome!',
      'deny-spawn': ['phantom', 'wither'],
    };
  }
  const owner = `player:${names[index % names.length] ?? 'Alex'}`;
  const member = `player:${names[(index * 5 + 3) % names.length] ?? 'Mia'}`;
  return {
    owners: [owner],
    members: index % 3 && member !== owner ? [member] : [],
    priority: name === 'shops' ? 20 : 0,
    ...(name === 'shops' && { parent: 'world/spawn', 'chest-access': 'deny' }),
    ...(name === 'arena' && { parent: 'world/spawn', pvp: 'allow', priority: 15 }),
    ...(index % 4 === 0 && { pvp: 'deny' }),
    ...(index % 7 === 0 && { greeting: `Welcome to ${words(name)}` }),
  };
}

type Item = [name: string, colour: string, buy: number, sell: number, limit?: number];

const items: Readonly<Record<string, readonly Item[]>> = {
  ores: [
    ['diamond', '#5cdbd5', 120, 90, 64],
    ['gold_ingot', '#faee4d', 30, 24],
    ['redstone', '#ff0000', 2, 1.2, 256],
    ['iron_ingot', '#d8d8d8', 12, 8],
    ['copper_ingot', '#d87f33', 4, 2.5],
    ['coal', '#191919', 1.5, 0.8],
    ['lapis_lazuli', '#4a80ff', 3, 2, 256],
    ['emerald', '#00d93a', 80, 60, 64],
    ['netherite_scrap', '#5c191d', 900, 650, 8],
  ],
  wood: ['oak', 'birch', 'spruce', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry'].map(
    (wood, i): Item => [
      `${wood}_log`,
      ['#8f7748', '#f7e9a3', '#815631', '#976d4d', '#d87f33', '#664c33', '#993333', '#d1b1a1'][i] ??
        '#8f7748',
      1.5 + i / 2,
      0.8 + i / 4,
    ],
  ),
  food: [
    ['bread', '#d8af93', 3, 1.5],
    ['cooked_beef', '#8e3c2e', 6, 3.5],
    ['golden_carrot', '#faee4d', 9, 5],
    ['apple', '#ff0000', 2, 1],
    ['cooked_salmon', '#d87f33', 5, 3],
    ['pumpkin_pie', '#d87f33', 7, 4],
    ['cookie', '#a0522d', 1, 0.4],
    ['melon_slice', '#7fcc19', 1, 0.3],
    ['honey_bottle', '#e5e533', 12, 7],
    ['enchanted_golden_apple_that_nobody_can_craft_any_more', '#faee4d', 25_000, 12_500, 1],
  ],
  redstone: [
    ['piston', '#707070', 14, 9],
    ['observer', '#707070', 18, 11],
    ['hopper', '#4c4c4c', 60, 40, 32],
    ['repeater', '#a7a7a7', 6, 4],
  ],
};

export const groups: readonly Choice[] = Object.keys(items).map((id) => ({
  value: id,
  label: words(id),
}));

export type ItemRow = {
  readonly id: string;
  readonly title: string;
  readonly help: string;
  readonly colour: string;
};

export const itemRows: readonly (ItemRow & {
  readonly group: string;
  readonly start: Record<string, Cbor>;
})[] = Object.entries(items).flatMap(([group, list]) =>
  list.map(([name, colour, buy, sell, limit]) => ({
    id: name,
    group,
    title: words(name),
    help: `minecraft:${name}`,
    colour,
    start: { buy, sell, limit: limit ?? 0 },
  })),
);

export const knownItems: readonly Choice[] = [
  'amethyst_shard',
  'arrow',
  'bookshelf',
  'bucket',
  'cake',
  'dispenser',
  'ender_pearl',
  'glass',
  'lantern',
  'name_tag',
  'quartz',
  'saddle',
  'shield',
  'slime_ball',
  'torch',
].map((name) => ({ value: name, label: words(name), help: `minecraft:${name}` }));

const price = (path: string, title: string, help: string): Sketch => ({
  kind: 'number',
  path,
  title,
  help,
  from: 0,
  to: 1_000_000,
  decimals: 2,
  unit: 'coins',
});

export const itemFields: readonly Sketch[] = [
  price('buy', 'Buy', 'What a player pays.'),
  price('sell', 'Sell', 'What a player gets.'),
  {
    kind: 'number',
    path: 'limit',
    title: 'Per day',
    help: 'How many a player can sell in a day.',
    from: 0,
    to: 10_000,
    none: 0,
    noneTitle: 'No limit',
  },
];
