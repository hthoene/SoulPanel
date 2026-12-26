import { type Connection, NoAnswer } from '../../connection.ts';
import type { Done, News, Option, PageAnswer, Place, Value, Values } from '../../protocol.ts';
import { readItems, readPage } from '../../read/page.ts';
import {
  readChoices,
  readDone,
  readNames,
  readRows,
  readValues,
  readWork,
} from '../../read/answers.ts';
import type { Fields } from '../../wire/news.ts';

/** What a state of an example begins with. */
export type Scene = {
  readonly blocks: readonly Fields[];
  readonly object?: readonly Fields[];
  readonly values: Fields;
  readonly can: readonly ('change' | 'make' | 'remove')[];
  /** Why the owner does not take a change. */
  readonly refusal?: string;
  /** The objects of a table, with a cell for each path. */
  readonly rows?: Fields;
  /** What a button answers, as the plugin sends it, and what it is still working on. */
  readonly answer?: Fields;
  readonly work?: Fields;
  /** Nothing is answered, or that it cannot be. */
  readonly silent?: 'waiting' | 'failing';
};

const NAMES: Readonly<Record<string, readonly Fields[]>> = {
  item: ['wooden_axe', 'stick', 'bone', 'bread', 'apple'].map(named),
  world: ['overworld', 'the_nether', 'the_end'].map(named),
  block: [
    {
      ...named('oak_stairs'),
      properties: {
        facing: ['north', 'east', 'south', 'west'],
        half: ['bottom', 'top'],
        waterlogged: ['true', 'false'],
      },
    },
    named('stone'),
    named('dirt'),
  ],
  player: [
    { value: '11111111-1111-4111-8111-111111111111', title: 'Alex' },
    { value: '22222222-2222-4222-8222-222222222222', title: 'Mia' },
  ],
};

function named(name: string): Fields {
  const title = name.replaceAll('_', ' ');
  return { value: `minecraft:${name}`, title: title.charAt(0).toUpperCase() + title.slice(1) };
}

const OPTIONS: Fields = {
  options: [
    { value: 'market', title: 'Market' },
    { value: 'harbour', title: 'Harbour' },
    { value: 'arena', title: 'Arena' },
    { value: '22222222-2222-4222-8222-222222222222', title: 'Mia' },
    { value: 'g:builders', title: 'builders', help: 'Group' },
  ],
};

const has = (text: string) => (option: Option) =>
  `${option.label} ${option.value}`.toLowerCase().includes(text.toLowerCase());

/** A game server that knows one page, for a single example. It answers at once and saves nothing. */
export class StillServer implements Connection {
  readonly phase = { phase: 'open' } as const;
  readonly online = true;
  readonly can: ReadonlySet<string> = new Set(['names-1', 'here-1', 'with-1', 'do-1', 'read-1']);
  readonly #scene: Scene;
  readonly #ears = new Set<(news: News) => void>();
  #news: Values = new Map();

  constructor(scene: Scene) {
    this.#scene = scene;
  }

  listen(hear: (news: News) => void) {
    this.#ears.add(hear);
    return () => this.#ears.delete(hear);
  }

  tell(news: News): void {
    // Whoever asks again hears the same.
    if (news.kind === 'changed') this.#news = new Map([...this.#news, ...news.values]);
    for (const hear of this.#ears) hear(news);
  }

  start = () =>
    Promise.resolve({
      server: 'catalog',
      person: 'Alex',
      role: 'Admin',
      may: new Set<string>(),
      plugins: [],
      waiting: [],
    });

  log = () => Promise.resolve([]);

  page(): Promise<PageAnswer> {
    const { blocks, object, values, can, silent } = this.#scene;
    return Promise.resolve({
      page: readPage({ blocks, ...(object && { object }) }),
      head: {},
      // What is asked for later is not here yet.
      values: new Map([...(silent ? [] : readValues(values)), ...this.#news]),
      can: new Set(can),
      proposes: new Set(),
      rows: new Map(),
    });
  }

  leave = () => undefined;

  readonly #quiet = <T>(answer: T): Promise<T> => {
    const { silent } = this.#scene;
    if (silent === 'waiting') return new Promise(() => undefined);
    return silent === 'failing'
      ? Promise.reject(new NoAnswer('The plugin has not answered in time.'))
      : Promise.resolve(answer);
  };

  list = () => this.#quiet(readRows(this.#scene.rows ?? {}));

  read = (_place: Place, paths: readonly string[]) =>
    this.#quiet(
      new Map([...readValues(this.#scene.values)].filter(([path]) => paths.includes(path))),
    );

  press = (): Promise<Done> => {
    const { answer = {}, refusal } = this.#scene;
    if (refusal !== undefined) return Promise.reject(new NoAnswer(refusal));
    const done = readDone(answer);
    if (done.kind !== 'done') return Promise.resolve(done);
    const inside = answer.done as Fields;
    return Promise.resolve({ ...done, items: readItems(inside) });
  };

  work = () => Promise.resolve(readWork(this.#scene.work ?? {}));
  stop = () => Promise.resolve();

  options = (_place: Place, _path: string, text: string) =>
    Promise.resolve(readChoices(OPTIONS).filter(has(text)));

  names = (of: string, text: string) =>
    Promise.resolve(readNames({ names: NAMES[of] ?? [] }).filter(has(text)));

  here = (what: 'position' | 'selection'): Promise<Value> =>
    Promise.resolve(
      what === 'selection'
        ? 'cuboid minecraft:overworld 10,64,10 30,80,30'
        : { x: 8.5, y: 65, z: 8.5, world: 'minecraft:overworld', yaw: 180, pitch: 0 },
    );

  find = () => Promise.resolve([]);

  ask = () => this.#quiet<Fields>({});

  send() {
    const { refusal } = this.#scene;
    if (refusal === undefined) return Promise.reject(new NoAnswer('Nothing is saved here.'));
    const result = {
      plugin: 'catalog',
      result: 'refused' as const,
      text: refusal,
      made: new Map(),
      at: [{ change: 0, path: 'example', text: refusal }],
    };
    return Promise.resolve({ results: [result], isProposed: false });
  }

  end = () => undefined;
  forget = () => Promise.resolve();
  readonly kept = { read: () => Promise.resolve(null), write: () => Promise.resolve(true) };
}
