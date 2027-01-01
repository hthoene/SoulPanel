import type { Cbor } from '../../wire/cbor.ts';
import type { Fields } from '../../wire/news.ts';

/** The `content` is made up if it does not matter. */
export type ExampleFile = {
  readonly name: string;
  readonly bytes?: number;
  readonly content?: Uint8Array;
  /** What the plugin says it would do. */
  readonly preview?: Fields;
};

/** One kind of field or block as a plugin would describe it, with values to show it with. */
export type Example = {
  /** Its name in the register, and what to call it if there are several of it. */
  readonly kind: string;
  readonly also?: string;
  /** What it is for, in one sentence. */
  readonly use: string;
  readonly block: Fields;
  /** Of a field: what it has, what somebody types, and what somebody else makes of it meanwhile. */
  readonly value?: Cbor;
  readonly typed?: Cbor;
  readonly theirs?: Cbor;
  /** Something the site finds wrong by itself. */
  readonly wrong?: Cbor;
  /** Of a block: what its button answers, what it works on, its objects, and one of them. */
  readonly answer?: Fields;
  readonly work?: Fields;
  readonly rows?: Fields;
  readonly object?: readonly Fields[];
  /** What goes into a block for files, or comes out of it. */
  readonly file?: ExampleFile;
  /** What it shows while there is nothing. */
  readonly none?: Cbor;
  /** Another field, from which this one follows as twelve times as much. */
  readonly beside?: Fields;
  /** Other values of the page. */
  readonly around?: Fields;
  readonly names?: Readonly<Record<string, string>>;
};

const words = (...all: readonly (readonly [string, string, string?])[]) =>
  all.map(([value, title, help]) => ({ value, title, ...(help !== undefined && { help }) }));

const field = (title: string, shape: Fields, more: Fields = {}): Fields => ({
  kind: 'field',
  path: 'example',
  id: 'example',
  title,
  mark: 'normal',
  shape,
  ...more,
});

const NEVER = { none: -1, 'none-title': 'Never' };
const ALEX = '11111111-1111-4111-8111-111111111111';
const MIA = '22222222-2222-4222-8222-222222222222';
const PEOPLE = { [ALEX]: 'Alex', [MIA]: 'Mia', 'g:builders': 'builders' };

export const fields: readonly Example[] = [
  {
    kind: 'switch',
    use: 'On or off.',
    block: field(
      'Announce sales',
      { kind: 'yes-no' },
      { help: 'In the chat, for everybody.', default: true },
    ),
    value: true,
    typed: false,
  },
  {
    kind: 'three-way',
    use: 'Not set, allowed or denied.',
    block: field(
      'Use doors',
      { kind: 'word', words: words(['allow', 'Allow'], ['deny', 'Deny']) },
      { kind: 'three-way', optional: true, help: 'Not set: as the region above says.' },
    ),
    value: 'allow',
    typed: 'deny',
    theirs: null,
  },
  {
    kind: 'number',
    use: 'A quantity, with its unit and a value that means “none”.',
    block: field(
      'Blocks in one edit',
      { kind: 'whole', from: -1, to: 1_000_000_000 },
      { unit: 'blocks', none: -1, 'none-title': 'No limit', default: 10_000_000 },
    ),
    value: 5_000_000,
    typed: 50_000_000,
    theirs: 1_000_000,
    wrong: 'many',
  },
  {
    kind: 'number',
    also: 'short',
    use: 'The plugin says how much room it needs: short, for a few letters.',
    block: field('Days open', { kind: 'whole', from: 1, to: 7 }, { size: 'short', unit: 'days' }),
    value: 5,
    typed: 6,
    theirs: 7,
    wrong: 9,
  },
  {
    kind: 'text',
    also: 'full',
    use: 'The plugin says that it needs the whole width.',
    block: field('Words above the door', { kind: 'text', most: 120 }, { size: 'full' }),
    value: 'Fresh bread every morning, and cake on Sundays',
    typed: 'Fresh bread every morning, cake on Sundays, and soup in winter',
    theirs: 'Closed',
    wrong: 'x'.repeat(121),
  },
  {
    kind: 'number',
    also: 'follows from others',
    use: 'Worked out of others. While those are typed it says what it would be.',
    block: field(
      'Price of a dozen',
      { kind: 'whole', from: 12, to: 12_000 },
      { mark: 'locked', with: ['price'], unit: 'coins', size: 'half' },
    ),
    value: 120,
    beside: field(
      'Price of an egg',
      { kind: 'whole', from: 1, to: 1000 },
      { path: 'price', id: 'price', unit: 'coins', size: 'half' },
    ),
    around: { price: { value: 10, version: '1' } },
  },
  {
    kind: 'number',
    also: 'money',
    use: 'Money: always two decimals.',
    block: field('Rent', { kind: 'decimal', from: 0, to: 10_000, decimals: 2 }, { unit: 'coins' }),
    value: 12.5,
    typed: 14.99,
    theirs: 11,
    wrong: 14.999,
  },
  {
    kind: 'slider',
    use: 'A number where the feeling counts more than the digits.',
    block: field(
      'Volume of the bell',
      { kind: 'whole', from: 0, to: 100 },
      { kind: 'slider', unit: '%', marks: [25, 50, 75], default: 70 },
    ),
    value: 70,
    typed: 40,
    theirs: 90,
    wrong: 400,
  },
  {
    kind: 'range',
    use: 'From one number to another.',
    block: field(
      'Height for ore',
      {
        kind: 'record',
        fields: [
          { name: 'from', shape: { kind: 'whole', from: -64, to: 320 } },
          { name: 'to', shape: { kind: 'whole', from: -64, to: 320 } },
        ],
      },
      { kind: 'range', least: 8, help: 'Diamonds are only found between these.' },
    ),
    value: { from: -60, to: 16 },
    typed: { from: -60, to: 40 },
    theirs: { from: 0, to: 64 },
    wrong: { from: 40, to: 0 },
  },
  {
    kind: 'duration',
    use: 'How long something takes. It counts in what the owner counts in.',
    block: field(
      'Rest between two sales',
      { kind: 'whole', from: -1, to: 2_592_000 },
      { kind: 'duration', ...NEVER, 'none-title': 'No rest', default: 60 },
    ),
    value: 5400,
    typed: 604_800,
    theirs: 30,
    wrong: 9_000_000,
  },
  {
    kind: 'date',
    use: 'A day.',
    block: field(
      'Opens on',
      { kind: 'text' },
      { kind: 'date', from: '2027-01-01', optional: true },
    ),
    value: '2027-03-21',
    typed: '2027-04-01',
    theirs: '2027-05-01',
    wrong: '2026-01-01',
  },
  {
    kind: 'time',
    use: 'A time of day.',
    block: field(
      'Closes at',
      { kind: 'text' },
      { kind: 'time', zone: 'Europe/Berlin, as the server' },
    ),
    value: '22:00',
    typed: '23:30',
    theirs: '20:00',
    wrong: '25:00',
  },
  {
    kind: 'date-time',
    use: 'An instant.',
    block: field(
      'Sale ends',
      { kind: 'text' },
      { kind: 'date-time', zone: 'Europe/Berlin', optional: true },
    ),
    value: '2027-03-21T18:00',
    typed: '2027-03-22T06:00',
    theirs: '2027-03-20T18:00',
    wrong: '2027-03-21T',
  },
  {
    kind: 'choice',
    use: 'One of two or three words, all of them visible.',
    block: field(
      'Sorted by',
      { kind: 'word', words: words(['name', 'Name'], ['price', 'Price']) },
      { default: 'name' },
    ),
    value: 'name',
    typed: 'price',
  },
  {
    kind: 'choice',
    also: 'explained',
    use: 'Few words that need a sentence each.',
    block: field(
      'Who may sell',
      {
        kind: 'word',
        words: words(
          ['everybody', 'Everybody', 'Also somebody who has just joined.'],
          ['members', 'Members', 'Whoever has played for ten hours.'],
          ['nobody', 'Nobody', 'Only the shop itself sells.'],
        ),
      },
      { default: 'members' },
    ),
    value: 'members',
    typed: 'everybody',
    theirs: 'nobody',
  },
  {
    kind: 'choice',
    also: 'menu',
    use: 'One of up to twelve words, in a menu.',
    block: field(
      'Weather at the start',
      {
        kind: 'word',
        words: words(
          ['clear', 'Clear'],
          ['rain', 'Rain'],
          ['thunder', 'Thunder'],
          ['snow', 'Snow'],
        ),
      },
      { optional: true, 'none-title': 'As it is' },
    ),
    value: 'rain',
    typed: 'clear',
    theirs: null,
  },
  {
    kind: 'choice',
    also: 'asked',
    use: 'One of many, which the owner proposes while somebody types.',
    block: field(
      'Goes to',
      { kind: 'text' },
      { options: true, optional: true, 'none-title': 'Nowhere' },
    ),
    value: 'market',
    typed: 'harbour',
    theirs: 'arena',
    names: { market: 'Market', harbour: 'Harbour', arena: 'Arena' },
  },
  {
    kind: 'choices',
    use: 'Several of a few words.',
    block: field('Open on', {
      kind: 'list',
      of: { kind: 'word', words: words(['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']) },
    }),
    value: ['fri', 'sat'],
    typed: ['sat', 'sun'],
    theirs: [],
  },
  {
    kind: 'choices',
    also: 'many',
    use: 'Several of many words, found by typing.',
    block: field('Forbidden blocks', {
      kind: 'list',
      of: {
        kind: 'word',
        words: ['tnt', 'lava', 'fire', 'bedrock', 'spawner', 'water', 'end_portal', 'barrier'].map(
          (value) => ({ value, title: value.replace('_', ' ') }),
        ),
      },
    }),
    value: ['tnt', 'lava'],
    typed: ['tnt', 'lava', 'fire'],
    theirs: ['tnt'],
  },
  {
    kind: 'people',
    use: 'Players and groups. Two people can add one each at the same time.',
    block: field(
      'Owners',
      { kind: 'list', of: { kind: 'player', groups: true } },
      { options: true, mark: 'private' },
    ),
    value: [ALEX, 'g:builders'],
    typed: [ALEX, 'g:builders', MIA],
    names: PEOPLE,
  },
  {
    kind: 'area',
    use: 'A part of a world.',
    block: field('Area', { kind: 'area' }),
    value: 'cuboid minecraft:overworld -64,60,-48 63,120,47',
    typed: 'cuboid minecraft:overworld -64,60,-48 80,120,47',
    theirs: 'cuboid minecraft:overworld 0,60,0 63,120,47',
    wrong: 'cuboid minecraft:overworld ,60,-48 63,120,47',
  },
  {
    kind: 'position',
    use: 'A place in a world, taken from the game or typed.',
    block: field(
      'Entrance',
      { kind: 'position' },
      { turned: true, optional: true, help: 'Where somebody appears.' },
    ),
    value: { x: 12.5, y: 64, z: -8.5, world: 'minecraft:overworld', yaw: 90, pitch: 0 },
    typed: { x: 40, y: 70, z: 2.5, world: 'minecraft:overworld', yaw: 90, pitch: 0 },
    theirs: { x: 0, y: 64, z: 0, world: 'minecraft:the_nether' },
    wrong: { x: 12.5, y: 'high', z: -8.5, world: 'minecraft:overworld' },
  },
  {
    kind: 'color',
    use: 'A colour of the chat.',
    block: field('Colour of the shop', { kind: 'color', bold: true }, { default: 'gold' }),
    value: 'gold',
    typed: '#e6b04a bold',
    theirs: 'red',
    wrong: 'goldish',
  },
  {
    kind: 'mc-text',
    use: 'A text of the game with colours, and what players will see.',
    block: field(
      'Greeting',
      { kind: 'text', most: 120, markup: 'minimessage' },
      {
        placeholders: words(['%player%', 'Name of the player'], ['%shop%', 'Name of the shop']),
        help: 'For everybody who comes in.',
      },
    ),
    value: '<gold>Welcome</gold>, <bold>%player%</bold>!',
    typed: '<green>Good to see you</green>, <bold>%player%</bold>!',
    theirs: '<red>Closed today',
    wrong: 'x'.repeat(130),
  },
  {
    kind: 'mc-text',
    also: 'lines',
    use: 'Several lines with the old signs for colours, as on a sign.',
    block: field(
      'Sign at the door',
      { kind: 'text', markup: 'legacy' },
      { kind: 'long-text', look: 'sign' },
    ),
    value: '&6Market\n&7open until\n&f&l22:00',
    typed: '&6Market\n&7open until\n&f&l23:30',
    theirs: '&cclosed',
  },
  {
    kind: 'text',
    use: 'One line of text.',
    block: field('Name', { kind: 'text', least: 1, most: 32 }, { default: 'Market' }),
    value: 'Market',
    typed: 'Old market',
    theirs: 'New market',
    wrong: '',
  },
  {
    kind: 'long-text',
    use: 'Several lines of text.',
    block: field('Rules', { kind: 'text', most: 400 }, { kind: 'long-text', optional: true }),
    value: 'No shouting.\nNo pushing.',
    typed: 'No shouting.\nNo pushing.\nNo running.',
    theirs: 'Be nice.',
  },
  {
    kind: 'code',
    use: 'Many lines that a program reads. What is wrong with it stands at its line.',
    block: field('Prices', { kind: 'text' }, { kind: 'code', language: 'yaml' }),
    value: 'bread: 2.50\napple: 1.00\ndiamond: 120.00\n',
    typed: 'bread: 2.50\napple: cheap\ndiamond: 120.00\n',
    theirs: 'bread: 3.00\n',
  },
  {
    kind: 'secret',
    use: 'A password. It is never shown and can only be replaced or taken away.',
    block: field(
      'Key of the payment service',
      { kind: 'text', least: 8, most: 256 },
      { secret: true, optional: true, mark: 'power' },
    ),
    value: true,
    typed: 'correct horse battery',
    wrong: 'short',
  },
  {
    kind: 'secret-parts',
    use: 'A secret made of several values. It is never shown and is typed anew as a whole.',
    block: field(
      'Keys of the partners',
      { kind: 'map', most: 20, of: { kind: 'text', least: 8 } },
      { secret: true, optional: true, mark: 'power' },
    ),
    value: true,
    typed: { Harbor: 'correct horse battery' },
    theirs: true,
    wrong: { Harbor: 'short' },
  },
  {
    kind: 'block',
    use: 'A block of the game with its properties.',
    block: field('Floor', { kind: 'checked' }, { kind: 'block' }),
    value: 'minecraft:oak_stairs[facing=north]',
    typed: 'minecraft:oak_stairs[facing=north,half=top]',
    theirs: 'minecraft:stone',
    wrong: '',
  },
  {
    kind: 'named',
    use: 'Something the game knows by a name, such as an item.',
    block: field('Wand', { kind: 'id', registry: 'item' }, { default: 'minecraft:wooden_axe' }),
    value: 'minecraft:wooden_axe',
    typed: 'minecraft:stick',
    theirs: 'minecraft:bone',
    wrong: 'Wooden Axe',
  },
  {
    kind: 'named',
    also: 'player',
    use: 'One player.',
    block: field('Boss', { kind: 'player' }, { optional: true, mark: 'private' }),
    value: ALEX,
    typed: MIA,
    theirs: null,
    names: PEOPLE,
  },
  {
    kind: 'rules',
    use: 'If all of these are true, or one of them.',
    block: field(
      'Who may enter',
      {
        kind: 'record',
        fields: [
          { name: 'match', shape: { kind: 'word', words: words(['all', 'All'], ['any', 'Any']) } },
          { name: 'rules', shape: { kind: 'list', of: { kind: 'text' } } },
        ],
      },
      {
        kind: 'rules',
        subjects: [
          {
            value: 'level',
            title: 'Level',
            type: 'number',
            comparisons: words(['at-least', 'is at least'], ['below', 'is below']),
          },
          {
            value: 'group',
            title: 'Group',
            comparisons: words(['is', 'is'], ['is-not', 'is not']),
            words: words(['builder', 'Builder'], ['guest', 'Guest']),
          },
        ],
      },
    ),
    value: { match: 'all', rules: [{ field: 'level', is: 'at-least', value: 10 }] },
    typed: {
      match: 'all',
      rules: [
        { field: 'level', is: 'at-least', value: 10 },
        { field: 'group', is: 'is-not', value: 'guest' },
      ],
    },
    theirs: { match: 'any', rules: [] },
    wrong: { match: 'all', rules: [{ field: 'level', is: 'at-least', value: '' }] },
  },
  {
    kind: 'list',
    use: 'Short texts side by side.',
    block: field('Other names', {
      kind: 'list',
      of: { kind: 'text', least: 2, most: 24 },
      most: 5,
    }),
    value: ['bazaar', 'fair'],
    typed: ['bazaar', 'fair', 'market hall'],
    theirs: [],
    wrong: ['bazaar', 'x'],
  },
  {
    kind: 'list',
    also: 'rows',
    use: 'Longer texts in rows, in the order somebody gives them.',
    block: field(
      'Commands after a purchase',
      { kind: 'list', of: { kind: 'text', least: 1, most: 200 }, most: 10 },
      { mark: 'power' },
    ),
    value: ['give %player% bread', 'say %player% has bought bread'],
    typed: ['say %player% has bought bread', 'give %player% bread'],
    theirs: ['give %player% bread'],
    wrong: ['give %player% bread', ''],
  },
  {
    kind: 'list',
    also: 'records',
    use: 'Small records, each of which unfolds.',
    block: field('Discounts', {
      kind: 'list',
      of: {
        kind: 'record',
        fields: [
          { name: 'name', title: 'Name', shape: { kind: 'text', least: 1, most: 20 } },
          {
            name: 'percent',
            title: 'Discount',
            unit: '%',
            shape: { kind: 'whole', from: 1, to: 90 },
            default: 10,
          },
          { name: 'members', title: 'Only for members', shape: { kind: 'yes-no' } },
        ],
      },
    }),
    value: [
      { name: 'Spring', percent: 10, members: false },
      { name: 'Friends', percent: 25, members: true },
    ],
    typed: [
      { name: 'Spring', percent: 15, members: false },
      { name: 'Friends', percent: 25, members: true },
    ],
    theirs: [{ name: 'Spring', percent: 10, members: false }],
    wrong: [{ name: 'Spring', percent: 95, members: false }],
  },
  {
    kind: 'record',
    use: 'One value made of several, such as an item and how many of it.',
    block: field('Welcome gift', {
      kind: 'record',
      fields: [
        { name: 'item', title: 'Item', shape: { kind: 'id', registry: 'item' } },
        {
          name: 'amount',
          title: 'How many',
          shape: { kind: 'whole', from: 1, to: 64 },
          default: 1,
        },
      ],
    }),
    value: { item: 'minecraft:bread', amount: 8, engraving: 'kept by the site' },
    typed: { item: 'minecraft:bread', amount: 16, engraving: 'kept by the site' },
    theirs: { item: 'minecraft:apple', amount: 8 },
    wrong: { item: 'minecraft:bread', amount: 99 },
  },
  {
    kind: 'table-of-values',
    use: 'Names somebody chooses, each with a value: a limit for each group.',
    block: field(
      'Stalls for each group',
      { kind: 'map', of: { kind: 'whole', from: 0, to: 100 }, most: 20 },
      { 'name-title': 'Group', unit: 'stalls' },
    ),
    value: { default: 1, builder: 5 },
    typed: { default: 1, builder: 5, admin: 100 },
    theirs: { default: 2 },
    wrong: { default: 1000 },
  },
];
