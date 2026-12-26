import type { Fields } from '../../wire/news.ts';
import type { Example } from './examples.ts';

/** One picture of 24 by 16, made here so that nothing has to be fetched. */
const PICTURE = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAIAAACDRijCAAAAKElEQVR42mNkYGhgoAZgYqASGDVo1KBRg0YNGjVo1KBRg0YNGjVoBBsEAFfVAR9lZ8bRAAAAAElFTkSuQmCC',
  ),
  (sign) => sign.charCodeAt(0),
);

const switchField = (path: string, title: string): Fields => ({
  kind: 'field',
  id: path,
  path,
  title,
  mark: 'normal',
  shape: { kind: 'yes-no' },
});
const numberField = (path: string, title: string, more: Fields = {}): Fields => ({
  kind: 'field',
  id: path,
  path,
  title,
  mark: 'normal',
  shape: { kind: 'whole', from: 0, to: 100 },
  ...more,
});

const values = (all: Fields): Fields =>
  Object.fromEntries(Object.entries(all).map(([path, value]) => [path, { value, version: '1' }]));

const HOUR = 3600;
const now = Math.floor(Date.now() / 1000);

const world = { kind: 'word', words: ['farm', 'arena', 'event'].map((value) => ({ value })) };
const columns: readonly Fields[] = [
  { path: 'players', title: 'Players', shape: { kind: 'whole' }, narrow: true },
  { path: 'kind', title: 'Kind', shape: world },
];
const rows: Fields = {
  paths: ['players', 'kind', 'parent'],
  rows: [
    [
      'overworld',
      'Overworld',
      [12, 'farm', null],
      { help: 'Where everybody begins.', versions: ['1', '1', '1'] },
    ],
    ['arena', 'Arena', [3, 'arena', 'overworld'], { versions: ['1', '1', '1'] }],
    ['ring', 'Inner ring', [0, 'arena', 'arena'], { versions: ['1', '1', '1'] }],
    ['summer', 'Summer event 2027', [0, 'event', null], { versions: ['1', '1', '1'] }],
  ],
  total: 4,
  all: 4,
};
const parent: Fields = {
  kind: 'field',
  id: 'parent',
  path: 'parent',
  title: 'Stands below',
  mark: 'normal',
  shape: { kind: 'text' },
  optional: true,
};
const noun = { one: 'world', many: 'worlds' };

const facts: readonly Fields[] = [
  { title: 'Owner', value: 'Alex' },
  { title: 'Claimed', value: '12 May 2027' },
  { title: 'Size', value: 12288, unit: 'blocks', help: '128 × 96' },
  { title: 'Merged', value: false },
];

export const blocks: readonly Example[] = [
  {
    kind: 'section',
    use: 'What belongs together. Fields, texts and buttons stand in the order of the plugin; one can stand in another.',
    block: {
      kind: 'section',
      id: 'market',
      title: 'Market',
      help: 'Where players buy and sell.',
      blocks: [
        switchField('open', 'Open'),
        {
          kind: 'notice',
          id: 'careful',
          title: 'Prices are looked at each hour',
          text: 'A new price counts from the next hour on.',
          tone: 'info',
        },
        numberField('tax', 'Tax', { unit: '%' }),
        {
          kind: 'section',
          id: 'inner',
          title: 'For new players',
          blocks: [numberField('days', 'Days without tax', { unit: 'days' })],
        },
        {
          kind: 'section',
          id: 'rare',
          title: 'Rarely needed',
          folded: true,
          blocks: [switchField('log', 'Write down each sale')],
        },
      ],
    },
    around: values({ open: true, tax: 5, days: 7, log: false }),
  },
  {
    kind: 'tabs',
    use: 'Large parts of a page that nobody needs at the same time.',
    block: {
      kind: 'tabs',
      id: 'parts',
      title: 'Parts of the shop',
      blocks: [
        {
          kind: 'section',
          id: 'one',
          title: 'Prices',
          blocks: [numberField('tax', 'Tax', { unit: '%' })],
        },
        {
          kind: 'section',
          id: 'two',
          title: 'Opening hours',
          blocks: [switchField('open', 'Open')],
        },
      ],
    },
    around: values({ open: true, tax: 5 }),
  },
  {
    kind: 'columns',
    use: 'Up to three blocks beside each other where there is room.',
    block: {
      kind: 'columns',
      id: 'beside',
      weights: [2, 1],
      blocks: [
        {
          kind: 'section',
          id: 'one',
          title: 'Prices',
          blocks: [numberField('tax', 'Tax', { unit: '%' })],
        },
        { kind: 'facts', id: 'two', title: 'Today', facts: facts.slice(0, 2) },
      ],
    },
    around: values({ tax: 5 }),
  },
  {
    kind: 'flags',
    use: 'Many settings of which few are set. One can say for whom another holds.',
    block: {
      kind: 'flags',
      id: 'flags',
      title: 'Flags',
      noun: { one: 'flag', many: 'flags' },
      blocks: [
        {
          ...switchField('pvp', 'pvp'),
          kind: 'three-way',
          optional: true,
          shape: { kind: 'word', words: [{ value: 'allow' }, { value: 'deny' }] },
        },
        {
          ...switchField('pvp-group', 'pvp holds for'),
          of: 'pvp',
          optional: true,
          shape: { kind: 'word', words: [{ value: 'members' }, { value: 'owners' }] },
          'none-title': 'Everybody',
        },
        { ...switchField('tnt', 'tnt'), optional: true },
      ],
    },
    around: values({ pvp: 'deny' }),
  },
  {
    kind: 'cards',
    use: 'Few objects of which each says more, such as worlds.',
    block: { kind: 'cards', id: 'all', noun, columns },
    rows,
  },
  {
    kind: 'tree',
    use: 'Objects below each other. They are moved by the list beside it.',
    block: { kind: 'tree', id: 'all', noun, parent: 'parent' },
    object: [parent],
    rows,
  },
  {
    kind: 'table',
    use: 'Objects of a plugin, which searches, sorts and filters itself.',
    block: { kind: 'table', id: 'all', noun, columns, filters: ['kind'] },
    rows,
  },
  {
    kind: 'table',
    also: 'buttons for several',
    use: 'A button of the plugin for all objects somebody has selected. It says of each what became of it.',
    block: {
      kind: 'table',
      id: 'animals',
      noun: { one: 'animal', many: 'animals' },
      columns: [{ path: 'weight', title: 'Weight', shape: { kind: 'whole' }, unit: 'kg' }],
      chosen: [
        {
          kind: 'button',
          id: 'feed',
          title: 'Feed',
          help: 'Each gains a kilogram.',
          mark: 'normal',
        },
        {
          kind: 'button',
          id: 'sell',
          title: 'Sell',
          help: 'They leave the zoo for good.',
          mark: 'careful',
          blocks: [numberField('price', 'Price of each', { unit: 'coins', size: 'short' })],
        },
        { kind: 'button', id: 'free', title: 'Set free', help: 'Opens their cages.' },
      ],
    },
    rows: {
      paths: ['weight'],
      rows: [
        ['max', 'Max the lion', [190], { version: '1' }],
        ['eve', 'Eve', [34], { version: '1' }],
        ['tom', 'Tom', [9000], { version: '1' }],
        ['ida', 'Ida', [260], { version: '1' }],
      ],
      total: 4,
      all: 4,
    },
    answer: {
      done: {
        text: '1 was fed.',
        objects: [
          { object: 'max', version: '2' },
          { object: 'eve', refused: 'conflict', version: '3' },
          { object: 'tom', refused: 'invalid', text: 'It cannot get any heavier.' },
          { object: 'ida', refused: 'not-found' },
        ],
      },
    },
    work: {
      orders: [
        {
          id: 'feeding',
          plugin: 'zoo',
          title: 'Feeding 4 animals',
          share: 0.5,
          text: '2 of 4 animals',
          since: now - 5,
          cancel: true,
        },
      ],
    },
  },
  {
    kind: 'facts',
    also: 'follows from others',
    use: 'Any block that shows something can follow from what is typed.',
    block: { kind: 'facts', id: 'means', title: 'What this means', with: ['price'] },
    beside: numberField('price', 'Price of an egg', { unit: 'coins' }),
    value: { facts: [{ title: 'A dozen', value: 120, unit: 'coins' }] },
    around: values({ price: 10 }),
  },
  {
    kind: 'master-detail',
    use: 'The same. On a wide screen the list stays beside the object that is open.',
    block: { kind: 'master-detail', id: 'all', noun, columns },
    rows,
  },
  {
    kind: 'button',
    use: 'An action of the plugin. The title says what happens.',
    block: {
      kind: 'button',
      id: 'count',
      title: 'Count the stock',
      help: 'Looks into every chest of the shop.',
      mark: 'normal',
    },
    answer: {
      done: {
        text: '212 items in 18 chests.',
        blocks: [
          {
            kind: 'facts',
            id: 'found',
            title: 'Fewest left',
            facts: [
              { title: 'Bread', value: 3 },
              { title: 'Oak planks', value: 12 },
            ],
          },
        ],
      },
    },
  },
  {
    kind: 'button',
    also: 'with a form',
    use: 'Asks for something first. A name has to be typed where much is gone.',
    block: {
      kind: 'button',
      id: 'clear',
      title: 'Clear plot',
      help: 'Everything built on it is gone. This cannot be undone.',
      mark: 'careful',
      'type-to-confirm': 'market-12',
      blocks: [
        switchField('keep', 'Keep the road'),
        numberField('height', 'New height of the ground'),
      ],
    },
    answer: { order: 'clearing' },
    work: {
      orders: [
        {
          id: 'clearing',
          plugin: 'plots',
          title: 'Clearing market-12',
          share: 0.4,
          text: '4,800 of 12,000 blocks',
          since: now - 20,
          cancel: false,
        },
      ],
    },
  },
  {
    kind: 'steps',
    use: 'Something with several decisions. The plugin checks each step; nothing happens before the last.',
    block: {
      kind: 'steps',
      id: 'new-world',
      title: 'Create world',
      help: 'It is made in the background, and players notice nothing of it.',
      mark: 'normal',
      blocks: [
        {
          kind: 'section',
          id: 'kind',
          title: 'Kind',
          blocks: [
            { ...switchField('name', 'Name'), shape: { kind: 'text', least: 1, most: 32 } },
            {
              ...switchField('look', 'What it looks like'),
              shape: {
                kind: 'word',
                words: [
                  {
                    value: 'normal',
                    title: 'Like the overworld',
                    help: 'Hills, caves and villages.',
                  },
                  { value: 'flat', title: 'Flat', help: 'For building.' },
                ],
              },
            },
          ],
        },
        {
          kind: 'section',
          id: 'rules',
          title: 'Rules',
          blocks: [{ ...switchField('pvp', 'Players can hurt each other'), default: false }],
        },
      ],
    },
    answer: { done: { text: 'The world is there.' } },
  },
  {
    kind: 'import',
    use: 'Takes a file. The plugin says what it would do, and only a yes does it.',
    block: {
      kind: 'import',
      id: 'bring',
      title: 'Import animals',
      help: 'Lines of name,kind,weight. Animals that are not in it stay.',
      mark: 'careful',
      kinds: ['csv'],
      most: 256 << 10,
    },
    answer: { done: { text: '212 animals are there.' } },
    file: {
      name: 'animals.csv',
      bytes: 180_000,
      preview: { text: '212 animals, 4 new, 30 change', mark: 'careful' },
    },
  },
  {
    kind: 'import',
    also: 'of pictures, several',
    use: 'Each goes its own way, one after the other. Only PNG and JPEG are shown.',
    block: {
      kind: 'import',
      id: 'pictures',
      title: 'Add pictures',
      mark: 'normal',
      kinds: ['png', 'jpg', 'jpeg'],
      most: 2 << 20,
      several: true,
    },
    answer: { done: { text: 'The picture hangs in the gallery.' } },
    file: {
      name: 'A very long name for a picture of the harbour in the evening, seen from the lighthouse.png',
      content: PICTURE,
      preview: {
        text: '24 × 16 dots, hung as one map',
        mark: 'power',
        blocks: [
          {
            kind: 'facts',
            id: 'about',
            title: 'Where it hangs',
            facts: [{ title: 'Wall', value: 'Gallery, north' }],
          },
        ],
      },
    },
  },
  {
    kind: 'export',
    use: 'Gives a file. It is saved once all of it is there and right.',
    block: {
      kind: 'export',
      id: 'take',
      title: 'Export animals',
      help: 'All animals as a list.',
      mark: 'normal',
    },
    file: { name: 'animals.csv', bytes: 180_000 },
  },
  {
    kind: 'progress',
    use: 'How far something is that takes longer.',
    block: { kind: 'progress', id: 'pre', title: 'Drawing the map' },
    value: { share: 0.62, text: '62 of 100 regions, about 3 minutes left' },
  },
  {
    kind: 'text',
    use: 'An explanation: headings, lists, bold, code and links. HTML stays the text it is.',
    block: { kind: 'text', id: 'about', title: 'How groups work' },
    value:
      'A player has the **largest** limit of all their groups.\n\n# In this order\n1. their own limit\n2. that of their groups\n3. the one for `default`\n\n- <b>This is no HTML</b>\n- [The documentation](https://example.org/limits)',
  },
  {
    kind: 'notice',
    use: 'Something that must be seen.',
    block: { kind: 'notice', id: 'full', title: 'The disk is almost full', tone: 'warning' },
    value: '1.2 GB are left. Old copies can be deleted under **Storage**.',
  },
  {
    kind: 'facts',
    use: 'Names and values that cannot be changed here.',
    block: { kind: 'facts', id: 'plot', title: 'This plot' },
    value: { facts },
    none: { facts: [] },
  },
  {
    kind: 'link',
    use: 'A way to another page, or out of the panel. An outside address is there in full before anybody opens it.',
    block: {
      kind: 'link',
      id: 'docs',
      title: 'Read the manual',
      help: 'All commands with examples.',
      address: 'https://example.org/soulplots/manual?chapter=merging',
    },
  },
  {
    kind: 'badge',
    use: 'In what state something is.',
    block: { kind: 'badge', id: 'state', title: 'World', tone: 'good' },
    value: { value: 'Loaded', tone: 'good' },
  },
  {
    kind: 'metric',
    use: 'A number that lives, with its course.',
    block: { kind: 'metric', id: 'edits', title: 'Edits today', help: 'Since midnight.' },
    value: {
      value: 1284,
      compare: { text: '212 more than yesterday', direction: 'up' },
      course: [3, 5, 4, 9, 12, 8, 15, 22, 18, 25],
    },
  },
  {
    kind: 'meter',
    use: 'How full something is.',
    block: {
      kind: 'meter',
      id: 'memory',
      title: 'Memory for clipboards',
      from: 0,
      to: 512,
      unit: 'MB',
    },
    value: { value: 384, good: { from: 0, to: 400, title: 'Room for more' } },
  },
  {
    kind: 'chart',
    also: 'lines',
    use: 'A course of up to 5 series with 500 points.',
    block: { kind: 'chart', id: 'sales', title: 'Sales', unit: 'coins' },
    value: {
      times: Array.from({ length: 12 }, (_, index) => now - (12 - index) * HOUR),
      series: [
        { title: 'Food', values: [12, 18, 9, 22, 31, 28, 40, 38, 35, 52, 47, 60] },
        { title: 'Blocks', values: [30, 28, 26, null, 22, 25, 24, 30, 33, 31, 36, 34] },
      ],
    },
  },
  {
    kind: 'chart',
    also: 'bars',
    use: 'A comparison.',
    block: { kind: 'chart', id: 'sold', title: 'Sold this week', look: 'bars' },
    value: {
      labels: ['Bread', 'Oak planks', 'Torches', 'Diamonds'],
      series: [{ title: 'Pieces', values: [420, 310, 128, 6] }],
    },
  },
  {
    kind: 'chart',
    also: 'heatmap',
    use: 'Values by two things, such as day and hour.',
    block: {
      kind: 'chart',
      id: 'when',
      title: 'Players by day and time',
      look: 'heatmap',
      'row-title': 'Day',
    },
    value: {
      labels: ['0–6', '6–12', '12–18', '18–24'],
      series: [
        { title: 'Mon', values: [2, 5, 14, 22] },
        { title: 'Tue', values: [1, 4, 12, 25] },
        { title: 'Wed', values: [3, 6, 18, 31] },
        { title: 'Sat', values: [9, 14, 38, 44] },
      ],
    },
  },
  {
    kind: 'log',
    use: 'What has happened, the newest first.',
    block: { kind: 'log', id: 'events', title: 'Last sales' },
    value: {
      entries: [
        { at: now - 120, text: 'Mia bought 16 × Bread', detail: '32 coins' },
        { at: now - 5 * HOUR, text: 'Steve sold 4 × Diamond' },
      ],
    },
    none: { entries: [] },
  },
  {
    kind: 'picture',
    use: 'A PNG or JPEG of up to 1 MB, such as a map.',
    block: { kind: 'picture', id: 'map', title: 'The market from above' },
    value: PICTURE,
  },
  {
    kind: 'preview',
    use: 'What would happen, before it does.',
    block: { kind: 'preview', id: 'would', title: 'What would change' },
    value: {
      facts: [
        { title: 'Regions', value: 3 },
        { title: 'With children', value: 2 },
      ],
      was: 'spawn\nmarket\narena',
      now: 'spawn\nmarket',
    },
  },
  {
    kind: 'part-of-page',
    use: 'A block of another page, with the rights and values of that page. Here it borrows from its own.',
    block: {
      kind: 'section',
      id: 'whole',
      title: 'Borrowed',
      blocks: [{ kind: 'part-of-page', id: 'borrowed', of: { page: 'plain', block: 'lent' } }],
    },
  },
];
