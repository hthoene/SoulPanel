import { Panel } from '../../panel.ts';
import { fieldsOf } from '../../panel.ts';
import type { Place, Value } from '../../protocol.ts';
import { list, map, maps } from '../../read/parts.ts';
import type { Fields } from '../../wire/news.ts';
import { keyOf } from '../../values.ts';
import type { Example, ExampleFile } from './examples.ts';
import { transfersOf, type Upload, type UploadStage } from '../../transfers.ts';
import { contentOf, type FileStop, type Scene, StillServer } from './still.ts';

/** One way an example can look, with what happens before it does. */
export type State = {
  readonly id: string;
  readonly title: string;
  readonly scene: Scene;
  readonly play?: (stage: Stage) => void | Promise<void>;
  /** Buttons that are pressed as soon as it is drawn, by how their names begin. */
  readonly presses?: readonly string[];
};

export type Stage = {
  readonly panel: Panel;
  readonly server: StillServer;
  readonly place: Place;
  readonly type: (value: Value, path?: string) => void;
};

/** A changed secret that waits for a restart. */
const SECRETS: readonly (readonly [string, string, Fields])[] = [
  ['waiting-new', 'The first one waits for a restart', { set: false, 'set-stored': true }],
  ['waiting-other', 'Another one waits for a restart', { set: true, 'set-stored': true }],
  ['waiting-gone', 'Is taken away with the restart', { set: true, 'set-stored': false }],
  ['waiting-unclear', 'Its owner only says that a change waits', { set: false }],
];

/** Everything that can be so with a field, as far as the example says enough for it. */
export function statesOf(example: Example): readonly State[] {
  const { block, value = null, typed, theirs, wrong, names, around = {} } = example;
  const isSecret = block.secret === true;
  const isKept: Fields = isSecret ? { set: true } : { value };
  const now: Fields = { ...isKept, version: '1', ...(names && { names }) };
  const scene = (stamped: Fields, more: Fields = {}, can: Scene['can'] = ['change']): Scene => ({
    blocks: [{ kind: 'section', id: 'one', title: 'Example', blocks: [{ ...block, ...more }] }],
    values: { ...around, example: stamped },
    can,
  });
  if (example.beside) return followingStates(example, example.beside);
  if (block.path === undefined) {
    return example.file ? fileStates(example, example.file) : blockStates(example);
  }
  const states: (State | false)[] = [
    { id: 'plain', title: 'As it is', scene: scene(now) },
    typed !== undefined && {
      id: 'changed',
      title: 'Changed, not saved yet',
      scene: scene(now),
      play: ({ type }) => type(typed),
    },
    block.optional === true && {
      id: 'empty',
      title: 'Nothing is set',
      scene: scene({ version: 'none' }),
    },
    wrong !== undefined && {
      id: 'wrong',
      title: 'Typed something wrong',
      scene: scene(now),
      play: ({ type }) => type(wrong),
    },
    typed !== undefined && {
      id: 'refused',
      title: 'The owner does not take it',
      scene: {
        ...scene(now),
        refusal:
          block.kind === 'code'
            ? 'line 2: a price is a number'
            : 'This is not possible while the shop is open.',
      },
      play: ({ type, panel }) => {
        type(typed);
        return panel.save();
      },
    },
    typed !== undefined &&
      theirs !== undefined && {
        id: 'conflict',
        title: 'Somebody else was faster',
        scene: scene(now),
        play: ({ type, server, place }) => {
          type(typed);
          const by = { name: 'Steve', how: 'by command' };
          const values = new Map([['example', { value: theirs, version: '2', by }]]);
          server.tell({ kind: 'changed', place, values });
        },
      },
    !isSecret &&
      typed !== undefined && {
        id: 'waiting',
        title: 'Waits for a restart',
        scene: scene({ ...now, stored: typed }, { counts: 'restart' }),
      },
    ...(isSecret ? SECRETS : []).map(([id, title, stamped]) => ({
      id,
      title,
      scene: scene({ ...stamped, counts: 'restart', version: '2' }, { counts: 'restart' }),
    })),
    !isSecret && {
      id: 'above',
      title: 'Comes from above',
      scene: scene(
        { value, version: 'none', from: 'above' },
        { optional: true, 'above-title': 'the group default' },
      ),
    },
    {
      id: 'look',
      title: 'No right to change it',
      scene: scene(now, { missing: 'soulpanel.edit.shop' }, []),
    },
    { id: 'locked', title: 'Only changed elsewhere', scene: scene(now, { mark: 'locked' }) },
    {
      id: 'locked-why',
      title: 'Its owner says where',
      scene: scene(now, { mark: 'locked', help: 'Set by the start script of the server.' }),
    },
  ];
  return states.filter((state) => state !== false);
}

/** What can be so with a file on its way, into a plugin or out of it. */
function fileStates({ block, answer }: Example, file: ExampleFile): readonly State[] {
  const scene = (stop?: FileStop, more: Partial<Scene> = {}): Scene => ({
    blocks: [block],
    values: {},
    can: [],
    ...(answer && { answer }),
    file: { ...file, ...(stop && { stop }) },
    ...more,
  });
  const id = typeof block.id === 'string' ? block.id : '';
  const isIn = block.kind === 'import';
  /** Enough of it to stop on the way. */
  const isLong = file.content === undefined;
  /** Sends the file, and presses on once it is so far. */
  const go =
    (
      ...steps: readonly (readonly [UploadStage['kind'], (key: string, all: Transfers) => void])[]
    ) =>
    async ({ panel, place }: Stage) => {
      const transfers = transfersOf(panel, () => undefined);
      const where = { place, home: place, where: 'Example' };
      if (!isIn) {
        transfers.fetch(where, id);
        return;
      }
      transfers.add(where, id, [new File([contentOf(file)], file.name)]);
      for (const [kind, press] of steps) {
        const up = await new Promise<Upload>((done) => {
          const look = () => {
            const [first] = transfers.uploads(keyOf(place, id));
            if (first?.stage.kind !== kind) return;
            stop();
            done(first);
          };
          const stop = transfers.subscribe(look);
          look();
        });
        press(up.key, transfers);
      }
    };
  const yes = (key: string, all: Transfers) => all.decide(key, true);
  const states: (State | false)[] = [
    { id: 'plain', title: 'As it is', scene: scene() },
    {
      id: 'inside',
      title: 'In a section',
      scene: scene(undefined, {
        blocks: [{ kind: 'section', id: 'around', title: 'Section', blocks: [block] }],
      }),
    },
    isLong && { id: 'sending', title: 'On its way', scene: scene('sending'), play: go() },
    isIn &&
      isLong && {
        id: 'paused',
        title: 'Paused',
        scene: scene('sending'),
        play: go(['sending', (key, all) => all.pause(key, true)]),
      },
    isLong && { id: 'lost', title: 'The connection is lost', scene: scene('lost'), play: go() },
    isIn && {
      id: 'blocked',
      title: 'Another one is in the way',
      scene: scene('blocked'),
      play: go(),
    },
    { id: 'reading', title: 'The plugin works on it', scene: scene('reading'), play: go() },
    isIn && { id: 'ready', title: 'What it would do', scene: scene(), play: go() },
    isIn && {
      id: 'problem',
      title: 'The yes did not do it',
      scene: scene(undefined, { refusal: 'You refused it in the game.' }),
      play: go(['ready', yes]),
    },
    { id: 'refused', title: 'The plugin refuses', scene: scene('refused'), play: go() },
    {
      id: 'done',
      title: isIn ? 'It is in' : 'It is saved',
      scene: scene(),
      play: go(['ready', yes]),
    },
    isIn && {
      id: 'canceled',
      title: 'Cancelled',
      scene: scene(),
      play: go(['ready', (key, all) => all.cancel(key)]),
    },
    {
      id: 'missing',
      title: 'A right is missing',
      scene: scene(undefined, { blocks: [{ ...block, missing: 'soulpanel.edit.shop' }] }),
    },
    { id: 'off', title: 'Files are switched off', scene: scene('off') },
  ];
  return states.filter((state) => state !== false);
}

type Transfers = ReturnType<typeof transfersOf>;

/** What a value shows while somebody types the one it follows from. */
function followingStates(
  { block, value = null, around }: Example,
  beside: Fields,
): readonly State[] {
  const isField = block.path !== undefined;
  const whole = isField ? block : { ...block, content: 'example' };
  const scene = (more: Partial<Scene> = {}, own: Fields = {}): Scene => ({
    blocks: [
      { kind: 'section', id: 'one', title: 'Example', blocks: [beside, { ...whole, ...own }] },
    ],
    values: { ...around, example: { value, version: '1' } },
    can: ['change'],
    follows: ({ price }) => {
      const dozen = Number(price) * 12;
      return isField ? dozen : { facts: [{ title: 'A dozen', value: dozen, unit: 'coins' }] };
    },
    ...more,
  });
  const typing = (value: Value) => (stage: Stage) => stage.type(value, 'price');
  const states: (State | false)[] = [
    { id: 'plain', title: 'As it is', scene: scene() },
    { id: 'typed', title: 'The other one is typed', scene: scene(), play: typing(15) },
    isField && {
      id: 'open',
      title: 'It could be changed as well',
      scene: scene({}, { mark: 'normal' }),
      play: typing(15),
    },
    {
      id: 'loading',
      title: 'On its way',
      scene: scene({ silent: 'waiting' }),
      play: typing(15),
    },
    { id: 'wrong', title: 'Typed something wrong', scene: scene(), play: typing(5000) },
    {
      id: 'refused',
      title: 'The owner does not take it',
      scene: scene({ refusal: 'A price ends with 0 or 5.' }),
      play: typing(17),
    },
    { id: 'error', title: 'No answer', scene: scene({ silent: 'failing' }), play: typing(15) },
    {
      id: 'older',
      title: 'An older server cannot say it',
      scene: scene({ isOlder: true }),
      play: typing(15),
    },
  ];
  return states.filter((state) => state !== false);
}

/** What can be so with buttons for several objects of a table. */
function chosenStates({ block, rows = {}, answer = {}, work }: Example): readonly State[] {
  const scene = (more: Partial<Scene> = {}): Scene => ({
    blocks: [block],
    values: {},
    can: [],
    rows,
    answer,
    ...more,
  });
  const select = ['Select', 'Select all on this page'];
  const presses = [...select, 'Feed …', 'Feed'];
  const all = maps(map(answer, 'done') ?? {}, 'objects');
  const ends = (text: string, objects: readonly Fields[]): Fields => ({ done: { text, objects } });
  const good = all.map(({ object = null }) => ({ object, version: '2' }));
  const not = all.map(({ object = null }) => ({ object, refused: 'conflict', version: '2' }));
  const missing = list(block, 'chosen').map((one) => ({
    ...(one as Fields),
    missing: 'soulpanel.do.zoo.animals.feed',
  }));
  return [
    { id: 'plain', title: 'As it is', scene: scene() },
    { id: 'selected', title: 'Some are selected', scene: scene(), presses: select },
    { id: 'mixed', title: 'Done to some of them', scene: scene(), presses },
    {
      id: 'done',
      title: 'Done to all',
      scene: scene({ answer: ends('4 were fed.', good) }),
      presses,
    },
    { id: 'none', title: 'Done to none', scene: scene({ answer: ends('', not) }), presses },
    {
      id: 'work',
      title: 'It goes on for longer',
      scene: scene({ answer: { order: 'feeding' }, ...(work && { work }) }),
      presses,
    },
    {
      id: 'missing',
      title: 'A right is missing',
      scene: scene({ blocks: [{ ...block, chosen: missing }] }),
      presses: select,
    },
    { id: 'older', title: 'An older server cannot do it', scene: scene({ isOlder: true }) },
  ];
}

/** What can be so with a block. */
function blockStates(example: Example): readonly State[] {
  const { block, around = {}, answer, work, rows, object, none, value } = example;
  if (Array.isArray(block.chosen)) return chosenStates(example);
  const isShown = value !== undefined;
  const own = isShown ? { ...block, content: 'shown' } : block;
  const scene = (more: Partial<Scene> = {}): Scene => ({
    blocks: [own],
    values: isShown ? { ...around, shown: { value, version: '1' } } : around,
    can: ['change', 'make', 'remove'],
    ...(answer && { answer }),
    ...(work && { work }),
    ...(rows && { rows }),
    ...(object && { object }),
    ...more,
  });
  const asked = { blocks: [{ ...own, ask: true }] };
  const states: (State | false)[] = [
    { id: 'plain', title: 'As it is', scene: scene() },
    isShown && {
      id: 'inside',
      title: 'In a section',
      scene: scene({
        blocks: [
          {
            kind: 'section',
            id: 'around',
            title: 'Section',
            help: 'With others around it.',
            blocks: [{ kind: 'text', id: 'before', text: 'Something before it.' }, own],
          },
        ],
      }),
    },
    isShown && {
      id: 'empty',
      title: 'Nothing is there',
      scene: scene({ values: { shown: { value: none ?? null, version: 'none' } } }),
    },
    (isShown || rows !== undefined) && {
      id: 'loading',
      title: 'On its way',
      scene: scene({ ...(isShown && asked), silent: 'waiting' }),
    },
    (isShown || rows !== undefined) && {
      id: 'error',
      title: 'No answer',
      scene: scene({ ...(isShown && asked), silent: 'failing' }),
    },
    rows !== undefined && {
      id: 'empty',
      title: 'Nothing is there',
      scene: scene({ rows: {} }),
    },
    answer !== undefined && {
      id: 'refused',
      title: 'The plugin refuses',
      scene: scene({ refusal: 'This is not possible while the shop is open.' }),
    },
    answer !== undefined && {
      id: 'missing',
      title: 'A right is missing',
      scene: scene({ blocks: [{ ...block, missing: 'soulpanel.edit.shop' }] }),
    },
    (rows !== undefined || object !== undefined) && {
      id: 'look',
      title: 'No right to change it',
      scene: scene({ can: [] }),
    },
  ];
  return states.filter((state) => state !== false);
}

/** A panel of its own for each state, so that nothing in one touches another. */
export async function stage({ id, scene, play }: State): Promise<Stage> {
  const server = new StillServer(scene);
  const panel = new Panel(server);
  const place: Place = { plugin: 'catalog', page: id };
  panel.visit(place);
  await panel.load(place);
  const type = (value: Value, path = 'example') => {
    const page = panel.state.pages[keyOf(place)];
    const field = page?.state === 'ready' ? fieldsOf(page.answer, place).get(path) : undefined;
    if (field) panel.change({ place, home: place, where: 'Example', field, value });
  };
  const made = { panel, server, place, type };
  await play?.(made);
  return made;
}
