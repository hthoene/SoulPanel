import { Panel } from '../../panel.ts';
import { fieldsOf } from '../../panel.ts';
import type { Place, Value } from '../../protocol.ts';
import type { Fields } from '../../wire/news.ts';
import { keyOf } from '../../values.ts';
import type { Example } from './examples.ts';
import { type Scene, StillServer } from './still.ts';

/** One way an example can look, with what happens before it does. */
export type State = {
  readonly id: string;
  readonly title: string;
  readonly scene: Scene;
  readonly play?: (stage: Stage) => void | Promise<void>;
};

export type Stage = {
  readonly panel: Panel;
  readonly server: StillServer;
  readonly place: Place;
  readonly type: (value: Value) => void;
};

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
  if (block.path === undefined) {
    return blockStates(example);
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
  ];
  return states.filter((state) => state !== false);
}

/** What can be so with a block. */
function blockStates(example: Example): readonly State[] {
  const { block, around = {}, answer, work, rows, object, none, value } = example;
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
  const type = (value: Value) => {
    const page = panel.state.pages[keyOf(place)];
    const field = page?.state === 'ready' ? fieldsOf(page.answer, place).get('example') : undefined;
    if (field) panel.change({ place, home: place, where: 'Example', field, value });
  };
  const made = { panel, server, place, type };
  await play?.(made);
  return made;
}
