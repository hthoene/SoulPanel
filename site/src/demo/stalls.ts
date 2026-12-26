import type { Cbor } from '../wire/cbor.ts';
import { type Described, field, type Sketch } from './describe.ts';
import { fileBlocks } from './files.ts';
import { given } from '../read/parts.ts';
import { words } from './pages.ts';

/** A market whose stalls stand in an order people give, each with its area. */

const streets = ['food', 'tools', 'blocks', 'rare', 'seasonal'].map((value) => ({
  value,
  label: words(value),
}));

const names = {
  food: ['Bakery', 'Fishmonger', 'Fruit cart', 'Honey corner', 'Soup kitchen', 'Butcher'],
  tools: ['Smithy', 'Old anvil', 'Rods and hooks', 'Shears and shovels'],
  blocks: [
    'Quarry',
    'Sawmill',
    'Glassworks',
    'Wool and carpets',
    'Clay pit',
    'The lamp shop with everything that glows in the dark',
    ...Array.from({ length: 16 }, (_, index) => `Depot ${index + 1}`),
  ],
  rare: ['Curiosities', 'Music discs', 'Maps and compasses'],
};

export const stallFields: readonly Sketch[] = [
  {
    kind: 'choice',
    path: 'street',
    title: 'Street',
    help: 'Stalls of one street stand together.',
    default: 'food',
    options: streets,
  },
  {
    kind: 'number',
    path: 'place',
    title: 'Number',
    help: 'The lowest number comes first in its street.',
    default: 10,
    from: 0,
    to: 10_000,
  },
  {
    kind: 'number',
    path: 'rent',
    title: 'Rent',
    default: 5,
    from: 0,
    to: 10_000,
    decimals: 2,
    unit: 'coins a day',
  },
  {
    kind: 'area',
    path: 'area',
    title: 'Area',
    help: 'Whoever rents the stall can build here.',
  },
];

export type Stall = { readonly id: string; readonly name: string };
export const stalls: (Stall & { readonly values: Readonly<Record<string, Cbor>> })[] =
  Object.entries(names).flatMap(([street, all], row) =>
    all.map((name, index) => {
      const [x, z] = [index * 12, row * 16];
      const box = `cuboid minecraft:overworld ${x},64,${z} ${x + 9},70,${z + 11}`;
      const round = `poly2d minecraft:overworld 64 72 ${x},${z} ${x + 9},${z} ${x + 12},${z + 6} ${x},${z + 11}`;
      return {
        id: name.toLowerCase().replaceAll(' ', '-'),
        name,
        values: {
          street,
          // The street with the tools has no gaps between its numbers.
          place: street === 'tools' ? index + 1 : (index + 1) * 10,
          rent: ((index * 7 + row * 3) % 12) + 2.5,
          area: name === 'Curiosities' ? round : name === 'Bakery' ? null : box,
        },
      };
    }),
  );

export const stallsPage = (missing?: string): Described => ({
  title: 'Stalls',
  help: 'The stalls of the market, in the order in which they stand in their street.',
  description: {
    blocks: [
      {
        kind: 'table',
        id: 'stalls',
        noun: { one: 'stall', many: 'stalls' },
        columns: [
          {
            path: 'street',
            title: 'Street',
            shape: {
              kind: 'word',
              words: streets.map(({ value, label }) => ({ value, title: label })),
            },
            sort: true,
          },
          {
            path: 'rent',
            title: 'Rent',
            shape: { kind: 'decimal', from: 0, decimals: 2 },
            unit: 'coins a day',
            sort: true,
            edit: true,
            narrow: true,
          },
          { path: 'area', title: 'Area', shape: { kind: 'area' } },
        ],
        filters: ['street', 'rent'],
        order: { path: 'place', within: 'street' },
        chosen: [
          given({
            kind: 'button',
            id: 'collect',
            title: 'Collect rent',
            help: 'Takes the rent of today from whoever has the stall.',
            mark: 'normal',
            missing: missing && 'soulpanel.do.shop.stalls.collect',
          }),
          given({
            kind: 'button',
            id: 'repair',
            title: 'Repair',
            help: 'Builds each stall again as it was. This takes a while.',
            mark: 'careful',
            missing: missing && 'soulpanel.do.shop.stalls.repair',
          }),
        ],
      },
      fileBlocks(missing),
    ],
    object: [
      {
        kind: 'section',
        id: 'stall',
        title: 'Stall',
        blocks: stallFields.map((one) => field(one, missing)),
      },
    ],
    making: { title: 'Name of the stall', help: 'Players read it above the entrance.' },
    removal: 'The stall is closed. What stands in it stays.',
  },
});
