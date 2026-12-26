import { type Connection, NoAnswer } from '../../connection.ts';
import type { News, Option, PageAnswer, Place, Value, Values } from '../../protocol.ts';
import { readNames } from '../../read/answers.ts';
import { readPage } from '../../read/page.ts';
import { readChoices, readValues } from '../../read/answers.ts';
import type { Fields } from '../../wire/news.ts';

/** What a state of an example begins with. */
export type Scene = {
  readonly blocks: readonly Fields[];
  readonly values: Fields;
  readonly can: readonly ('change' | 'make' | 'remove')[];
  /** Why the owner does not take a change. */
  readonly refusal?: string;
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
  readonly can: ReadonlySet<string> = new Set(['names-1', 'here-1', 'with-1']);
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
      plugins: [],
      waiting: [],
    });

  log = () => Promise.resolve([]);

  page(): Promise<PageAnswer> {
    const { blocks, values, can } = this.#scene;
    return Promise.resolve({
      page: readPage({ blocks }),
      head: {},
      values: new Map([...readValues(values), ...this.#news]),
      can: new Set(can),
      rows: new Map(),
    });
  }

  leave = () => undefined;

  list = () => Promise.resolve({ rows: [], more: false });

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

  save() {
    const { refusal } = this.#scene;
    if (refusal === undefined) return Promise.reject(new NoAnswer('Nothing is saved here.'));
    return Promise.resolve([
      {
        plugin: 'catalog',
        result: 'refused' as const,
        text: refusal,
        at: [{ change: 0, path: 'example', text: refusal }],
      },
    ]);
  }

  end = () => undefined;
  forget = () => Promise.resolve();
  readonly kept = { read: () => Promise.resolve(null), write: () => Promise.resolve(true) };
}
