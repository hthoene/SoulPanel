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
import { at, flag, number } from '../../read/parts.ts';
import { sha256 } from '../../wire/bytes.ts';
import type { Fields } from '../../wire/news.ts';
import type { ExampleFile } from './examples.ts';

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
  /** What a value would be with others that are typed. */
  readonly follows?: (others: Fields) => Value;
  /** A server that cannot do what came last. */
  readonly isOlder?: boolean;
  /** Nothing is answered, or that it cannot be. */
  readonly silent?: 'waiting' | 'failing';
  /** What a block for files works with, and where it stays for somebody to look at. */
  readonly file?: ExampleFile & { readonly stop?: FileStop };
};

export type FileStop = 'sending' | 'lost' | 'reading' | 'blocked' | 'refused' | 'off';

const PIECE = 16 << 10;

/** The same each time, and long enough to be on its way for a while. */
export const contentOf = ({ content, bytes = 0 }: ExampleFile): Uint8Array<ArrayBuffer> =>
  content ? new Uint8Array(content) : new Uint8Array(bytes).fill(46);

const never = () => new Promise<never>(() => undefined);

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

const CAN = ['names-1', 'here-1', 'with-1', 'do-1', 'read-1', 'file-1'];

/** A game server that knows one page, for a single example. It answers at once and saves nothing. */
export class StillServer implements Connection {
  readonly phase = { phase: 'open' } as const;
  online = true;
  readonly isUnanswered = false;
  readonly can: ReadonlySet<string>;
  readonly #scene: Scene;
  readonly #ears = new Set<(news: News) => void>();
  #news: Values = new Map();

  constructor(scene: Scene) {
    this.#scene = scene;
    this.can = new Set([...CAN, ...(scene.isOlder ? [] : ['do-2', 'read-2'])]);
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
      ...(this.#scene.file?.stop !== 'off' && { files: { most: 32 << 20, piece: PIECE } }),
    });

  log = () => Promise.resolve([]);

  page(): Promise<PageAnswer> {
    const { blocks, object, values, can, silent, follows } = this.#scene;
    return Promise.resolve({
      page: readPage({ blocks, ...(object && { object }) }),
      head: {},
      // What is asked for later is not here yet.
      values: new Map([...(silent && !follows ? [] : readValues(values)), ...this.#news]),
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

  read = (_place: Place, paths: readonly string[], others?: Fields) => {
    const { values, follows, refusal } = this.#scene;
    if (others && refusal !== undefined) {
      return Promise.reject(new NoAnswer(refusal, 'other', new Map([['price', refusal]])));
    }
    const known = [...readValues(values)].filter(([path]) => paths.includes(path));
    return this.#quiet<Values>(
      new Map(
        known.map(([path, own]) => [
          path,
          others && follows ? { ...own, value: follows(others) } : own,
        ]),
      ),
    );
  };

  press = (): Promise<Done> => {
    const { answer = {}, refusal } = this.#scene;
    if (refusal !== undefined) return Promise.reject(new NoAnswer(refusal));
    const done = readDone(answer);
    if (!done) return Promise.reject(new NoAnswer('nothing was done'));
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

  ask = (question: Fields): Promise<Fields> => {
    const { file } = this.#scene;
    if (file && question.ask === 'import') return this.#bring(file, question);
    if (file && question.ask === 'export') return this.#take(file, question);
    return this.#quiet<Fields>({});
  };

  #blocked = true;

  async #bring({ stop, preview }: NonNullable<Scene['file']>, question: Fields): Promise<Fields> {
    if (flag(question, 'cancel')) {
      this.#blocked = false;
      return {};
    }
    const here = number(question, 'at');
    const piece = at(question, 'piece');
    if (here !== undefined && piece instanceof Uint8Array) {
      if (here > 4 * PIECE && (stop === 'sending' || stop === 'lost')) return this.#stay(stop);
      return { at: here + piece.length };
    }
    if (question.checksum === undefined) {
      if (stop !== 'blocked' || !this.#blocked) return { at: 0 };
      const running = { id: 'before', name: 'animals of yesterday.csv' };
      throw new NoAnswer('Another file is on its way.', 'other', new Map(), {
        refused: 'busy',
        running,
      });
    }
    if (stop === 'reading') return never();
    if (stop === 'refused') {
      const text = 'Line 3: “heavy” is no weight. A weight is a whole number of kilograms.';
      throw new NoAnswer(text, 'other', new Map(), { refused: 'invalid' });
    }
    return { at: Infinity, preview: preview ?? {} };
  }

  async #take(file: NonNullable<Scene['file']>, question: Fields): Promise<Fields> {
    const { stop, name } = file;
    const here = number(question, 'at');
    if (here === undefined) return {};
    if (stop === 'reading') return never();
    if (stop === 'refused') {
      const text = 'The animals cannot be read just now.';
      throw new NoAnswer(text, 'other', new Map(), { refused: 'failed' });
    }
    if (here > 4 * PIECE && (stop === 'sending' || stop === 'lost')) return this.#stay(stop);
    const content = contentOf(file);
    const sum = Array.from(await sha256(content), (byte) => byte.toString(16).padStart(2, '0'));
    return {
      file: { name, bytes: content.length, checksum: sum.join('') },
      piece: content.slice(here, here + PIECE),
    };
  }

  #stay(stop: 'sending' | 'lost'): Promise<never> {
    if (stop === 'sending') return never();
    this.online = false;
    this.tell({ kind: 'online', online: false });
    return Promise.reject(new NoAnswer('The connection is lost.'));
  }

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
