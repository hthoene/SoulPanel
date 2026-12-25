import type { Block, Field, Option, PageDescription, Shape, Value } from '../protocol.ts';

/** Settings pages and flags of the made-up plugins. Names and defaults are close to the real ones. */

type Section = { id: string; title: string; help?: string; fields: Field[] };

const section = (id: string, title: string, fields: Field[], help?: string): Section & Block => ({
  kind: 'section',
  id,
  title,
  ...(help && { help }),
  fields,
});

export const souledit: PageDescription = {
  title: 'Settings',
  help: 'How SoulEdit behaves for everybody on this server.',
  blocks: [
    section('editing', 'Editing', [
      {
        kind: 'text',
        path: 'wand.item',
        title: 'Wand',
        help: 'The item that marks both corners of a selection.',
        default: 'minecraft:wooden_axe',
        most: 80,
        pattern: {
          source: '^[a-z0-9_.-]+:[a-z0-9_./-]+$',
          words: 'an item name such as minecraft:wooden_axe',
        },
      },
      {
        kind: 'number',
        path: 'history.steps',
        title: 'Steps to undo',
        help: 'How many edits each player can take back.',
        default: 100,
        from: 1,
        to: 1000,
      },
      {
        kind: 'number',
        path: 'history.keep-days',
        title: 'Keep history',
        help: 'How long edits can still be undone after a player has left.',
        default: 7,
        from: 0,
        to: 365,
        unit: 'days',
        special: { value: 0, label: 'Until they leave' },
      },
      {
        kind: 'switch',
        path: 'messages.summary',
        title: 'Say what an edit has changed',
        help: 'One line in the chat with the number of blocks and the time.',
        default: true,
      },
    ]),
    section(
      'limits',
      'Limits for everybody',
      [
        {
          kind: 'number',
          path: 'limits.max-blocks',
          title: 'Blocks in one edit',
          help: 'A larger edit is refused before it starts.',
          default: 10_000_000,
          from: -1,
          to: 1_000_000_000,
          unit: 'blocks',
          special: { value: -1, label: 'No limit' },
        },
        {
          kind: 'number',
          path: 'limits.brush-radius',
          title: 'Largest brush',
          help: 'The radius a brush can have.',
          default: 6,
          from: 1,
          to: 100,
          unit: 'blocks',
        },
        {
          kind: 'choices',
          path: 'limits.disallowed',
          title: 'Forbidden blocks',
          help: 'Nobody can place them with an edit, unless they have the right for it.',
          default: ['minecraft:tnt', 'minecraft:lava'],
          options: [
            'bedrock',
            'command_block',
            'end_portal',
            'fire',
            'lava',
            'spawner',
            'structure_block',
            'tnt',
            'water',
          ].map((name) => ({ value: `minecraft:${name}`, label: words(name) })),
        },
      ],
      'Groups can have limits of their own. Those count before these.',
    ),
    section('speed', 'Speed and memory', [
      {
        kind: 'number',
        path: 'performance.tick-budget',
        title: 'Time in each tick',
        help: 'How long edits may hold up a world in each tick. More makes edits faster and the game less smooth.',
        default: 8,
        from: 1,
        to: 40,
        unit: 'ms',
        counts: 'restart',
      },
      {
        kind: 'number',
        path: 'clipboard.memory',
        title: 'Memory for clipboards',
        help: 'For all players together. What does not fit goes to the disk.',
        default: 64,
        from: 16,
        to: 8192,
        unit: 'MB',
        counts: 'restart',
      },
      {
        kind: 'choice',
        path: 'performance.light',
        title: 'Light after an edit',
        help: 'When the light of changed blocks is worked out.',
        default: 'background',
        options: [
          { value: 'background', label: 'In the background' },
          { value: 'at-once', label: 'At once' },
          { value: 'never', label: 'Never' },
        ],
      },
    ]),
    section('schematics', 'Schematics', [
      {
        kind: 'choice',
        path: 'schematics.format',
        title: 'Format for saving',
        help: 'All formats can be read, whatever is chosen here.',
        default: 'sponge-3',
        options: [
          { value: 'sponge-3', label: 'Sponge 3' },
          { value: 'sponge-2', label: 'Sponge 2' },
          { value: 'structure', label: 'Structure' },
        ],
      },
      {
        kind: 'switch',
        path: 'schematics.own-folder',
        title: 'A folder for each player',
        help: 'Players only see what they have saved themselves.',
        default: false,
      },
      {
        kind: 'switch',
        path: 'schematics.download',
        title: 'Load from the web',
        help: 'Lets players with the right load schematics from an address.',
        default: false,
        mark: 'power',
      },
    ]),
  ],
};

export const soulguardSettings: PageDescription = {
  title: 'Settings',
  help: 'What holds in all worlds. Regions decide before these settings.',
  blocks: [
    section('protection', 'Protection', [
      {
        kind: 'switch',
        path: 'op-permissions',
        title: 'Operators may do everything',
        help: 'Operators have all rights of SoulGuard, without a permission plugin.',
        default: true,
        counts: 'restart',
        mark: 'power',
      },
      {
        kind: 'switch',
        path: 'protection.item-durability',
        title: 'Items wear out',
        default: true,
      },
      {
        kind: 'switch',
        path: 'ignition.block-tnt',
        title: 'Stop TNT everywhere',
        help: 'TNT does not explode, also outside of regions.',
        default: false,
      },
      {
        kind: 'choice',
        path: 'mobs.creeper',
        title: 'Creepers',
        help: 'What an explosion of a creeper may do outside of regions.',
        default: 'all',
        options: [
          { value: 'all', label: 'Everything' },
          { value: 'players', label: 'Hurt only' },
          { value: 'nothing', label: 'Nothing' },
        ],
      },
    ]),
    section('regions', 'Regions', [
      {
        kind: 'number',
        path: 'regions.max-per-player',
        title: 'Regions for each player',
        help: 'How many a player can claim without a right for more.',
        default: 7,
        from: 0,
        to: 1000,
      },
      {
        kind: 'number',
        path: 'regions.max-claim-volume',
        title: 'Largest claim',
        default: 30_000,
        from: 1,
        to: 100_000_000,
        unit: 'blocks',
      },
    ]),
  ],
};

export const shopSettings: PageDescription = {
  title: 'Settings',
  help: 'Money and texts of the shop.',
  blocks: [
    section('shop', 'Shop', [
      { kind: 'text', path: 'title', title: 'Title of the menu', default: 'Shop', most: 32 },
      {
        kind: 'number',
        path: 'tax',
        title: 'Tax on sales',
        help: 'Is taken off what players get for their items.',
        default: 0,
        from: 0,
        to: 100,
        decimals: 1,
        unit: '%',
      },
      {
        kind: 'secret',
        path: 'payments.token',
        title: 'Key of the payment service',
        help: 'It is never shown. Type a new one to replace it.',
        mark: 'power',
      },
    ]),
  ],
};

const threeWay = (path: string, help: string, mark?: Field['mark']): Field => ({
  kind: 'three-way',
  path,
  title: path,
  help,
  ...(mark && { mark }),
});
const text = (path: string, help: string, mark?: Field['mark']): Field => ({
  kind: 'text',
  path,
  title: path,
  help,
  most: 256,
  long: true,
  ...(mark && { mark }),
});
const number = (path: string, help: string, unit: string): Field => ({
  kind: 'number',
  path,
  title: path,
  help,
  from: 0,
  to: 3600,
  unit,
});

const mobs = ['creeper', 'enderman', 'phantom', 'skeleton', 'spider', 'witch', 'wither', 'zombie'];

export const flags: readonly Field[] = [
  threeWay('build', 'Placing and breaking blocks, and everything else that changes something.'),
  threeWay('pvp', 'Players can hurt each other here.'),
  threeWay('mob-spawning', 'Monsters and animals appear here.'),
  text('greeting', 'A line in the chat for whoever comes in.'),
  text('farewell', 'A line in the chat for whoever leaves.'),
  threeWay('use', 'Doors, buttons, tables and the like.'),
  threeWay('chest-access', 'Opening chests and other containers.'),
  threeWay('entry', 'Coming in at all.'),
  text('entry-deny-message', 'What is said to whoever may not come in.'),
  threeWay('tnt', 'Lighting TNT, its explosion and its damage.'),
  threeWay('creeper-explosion', 'Explosions of creepers.'),
  threeWay('fire-spread', 'Fire spreads and burns blocks away.'),
  threeWay('water-flow', 'Water flows here.'),
  threeWay('lava-flow', 'Lava flows here.'),
  threeWay('item-pickup', 'Picking up items.'),
  threeWay('item-drop', 'Dropping items.'),
  threeWay('enderpearl', 'Throwing ender pearls.'),
  threeWay('leaf-decay', 'Leaves fall when their tree is gone.'),
  threeWay('firework-damage', 'Fireworks hurt.'),
  number('heal-delay', 'Time between two steps of healing.', 's'),
  number('feed-delay', 'Time between two steps of feeding.', 's'),
  {
    kind: 'choice',
    path: 'game-mode',
    title: 'game-mode',
    help: 'The game mode of players while they are inside.',
    options: ['survival', 'creative', 'adventure', 'spectator'].map((value) => ({
      value,
      label: words(value),
    })),
  },
  {
    kind: 'choices',
    path: 'deny-spawn',
    title: 'deny-spawn',
    help: 'These beings never appear here.',
    options: mobs.map((name) => ({ value: name, label: words(name) })),
  },
  text('command-on-entry', 'Whoever comes in runs this command, with their own rights.', 'power'),
  text(
    'console-command-on-entry',
    'The console runs this command when somebody comes in.',
    'power',
  ),
];

export function words(name: string): string {
  const text = name.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type Region = {
  id: string;
  name: string;
  world: string;
  from: [number, number, number];
  to: [number, number, number];
};

export function regionPage(
  region: Region,
  all: readonly Region[],
  missing?: string,
): PageDescription {
  const { from, to, world } = region;
  const near: Shape[] = all
    .filter((other) => {
      const margin = Math.max(to[0] - from[0], to[2] - from[2]);
      return (
        other.world === world &&
        other.from[0] < to[0] + margin &&
        other.to[0] > from[0] - margin &&
        other.from[2] < to[2] + margin &&
        other.to[2] > from[2] - margin
      );
    })
    .map((other) => ({
      id: other.id,
      title: other.name,
      from: [other.from[0], other.from[2]],
      to: [other.to[0] + 1, other.to[2] + 1],
    }));
  const parents: Option[] = all
    .filter((other) => other.world === world && other !== region)
    .map((other) => ({ value: other.id, label: other.name }));
  const lock = <T extends Field>(field: T): T => (missing ? { ...field, missing } : field);
  const size = [0, 1, 2].map((axis) => (to[axis] ?? 0) - (from[axis] ?? 0) + 1);
  const height = size[1] === 384 ? 'full height' : `${size[1] ?? 0} high`;
  return {
    title: region.name,
    help: `Region in ${world}, ${size[0] ?? 0} × ${size[2] ?? 0} blocks, ${height}`,
    blocks: [{ kind: 'flags', id: 'flags', title: 'Flags', fields: flags.map(lock) }],
    aside: [
      section('people', 'People', [
        lock({
          kind: 'people',
          path: 'owners',
          title: 'Owners',
          help: 'May change the region with commands and do what members may.',
        }),
        lock({ kind: 'people', path: 'members', title: 'Members', help: 'May build here.' }),
      ]),
      section('order', 'If regions overlap', [
        lock({
          kind: 'number',
          path: 'priority',
          title: 'Priority',
          help: 'The region with the higher number decides.',
          from: -1000,
          to: 1000,
        }),
        lock({
          kind: 'choice',
          path: 'parent',
          title: 'Parent',
          help: 'What is not set here comes from it.',
          options: parents,
          none: 'No parent',
        }),
      ]),
      {
        kind: 'map',
        id: 'map',
        title: 'Place',
        shapes: near,
        facts: [
          { title: 'From', text: from.join(', ') },
          { title: 'To', text: to.join(', ') },
        ],
      },
    ],
  };
}

/** Values that are not the default, so that the pages look like those of a real server. */
export const settingsValues: Readonly<Record<string, Readonly<Record<string, Value>>>> = {
  souledit: {
    'limits.max-blocks': 50_000_000,
    'limits.disallowed': ['minecraft:tnt', 'minecraft:lava', 'minecraft:bedrock'],
  },
  soulguard: { 'regions.max-per-player': 3 },
  shop: { title: 'Market', tax: 2.5, 'payments.token': 'set' },
};
