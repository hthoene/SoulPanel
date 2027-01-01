import { move, placeOf } from '../order.ts';
import { type Arrangement, NOT_THERE, type Place, type Value } from '../protocol.ts';
import { readPlace } from '../read/answers.ts';
import { at, given, isFields, list, map, maps, number, text } from '../read/parts.ts';
import { arrangement, items, keyOf, same, textOf, texts, typedNumber } from '../values.ts';
import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';
import {
  groups,
  itemFields,
  itemRows,
  knownItems,
  people,
  regions,
  regionValues,
} from './contents.ts';
import { crowd, crowdPages, crowdSettings, entries, entriesPage } from './crowd.ts';
import {
  type Choice,
  type Described,
  field,
  isSecret,
  type Settings,
  settingsPage,
  type Sketch,
  words as choices,
} from './describe.ts';
import { compared, DemoFiles, type Known, type Line, PIECE, sheetOf } from './files.ts';
import { Host, type Kept as KeptSession } from './host.ts';
import { newerPage, newerValues } from './newer.ts';
import {
  flags,
  regionFields,
  regionHead,
  regionPlace,
  regionsPage,
  settingsValues,
  shopSettings,
  soulguardSettings,
  souledit,
} from './pages.ts';
import { beginning, People, type PeopleData, proposing } from './people.ts';
import { stallFields, stalls, stallsPage } from './stalls.ts';
import {
  fieldsOfWorlds,
  GROUP_COLUMNS,
  type Start as Made,
  slug,
  startsOf,
  WORLD_COLUMNS,
  Worlds,
  WORLDS,
  worldsPage,
} from './worlds.ts';

/** What somebody trying the site can switch on. It stays until it is switched off. */
export type Situation =
  'offline' | 'slow' | 'silent' | 'empty' | 'look' | 'propose' | 'many' | 'newer';
/** What happens with the next save, once. */
export type NextSave = 'lost' | 'disk-full' | 'slow';

type By = { name: string; how: string; at: number };
/** `live`: what is in force until a restart. */
type Kept = { value: Value; live?: Value; by?: By };
type Item = { id: string; title: string; help: string; colour: string };
type Data = {
  values: Record<string, Record<string, Kept>>;
  items: Item[];
  gone: string[];
  /** What was made here in addition, by its page. */
  made: Record<string, Omit<Made, 'values'>[]>;
  people: PeopleData;
  session: KeptSession | null;
  /** As the lasting secret of SoulPanel: what a browser keeps can be read in the next session. */
  keep: number[];
};

/** Where the data stay over a reload of the page. */
export type Memory = { read(): string | null; write(text: string): void };

const SETTINGS: ReadonlyMap<string, Settings> = new Map([
  ['souledit', souledit],
  ['soulguard', soulguardSettings],
  ['shop', shopSettings],
]);
const TITLES: Readonly<Record<string, string>> = {
  souledit: 'SoulEdit',
  soulguard: 'SoulGuard',
  shop: 'Shop',
  worlds: 'Worlds',
};
const ITEMS: Place = { plugin: 'shop', page: 'items' };
const REGIONS: Place = { plugin: 'soulguard', page: 'regions' };
const SHOP: Place = { plugin: 'shop', page: 'settings' };
const STALLS: Place = { plugin: 'shop', page: 'stalls' };
const NEWER: Place = { plugin: 'timekeeper', page: 'hours' };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const now = () => Math.floor(Date.now() / 1000);
const refuse = (refused: string, reason?: string): Fields => given({ refused, text: reason });
const fieldsOf = ({ sections }: Settings) => sections.flatMap(({ fields }) => fields);

/** Of these a page learns only whether there is one. */
const SECRETS: ReadonlySet<string> = new Set(
  [...SETTINGS.values()].flatMap(fieldsOf).flatMap((one) => (isSecret(one) ? [one.path] : [])),
);

const isThere = (value: Value): boolean => value !== null && !same(value, {});
const placeFields = ({ plugin, page, object }: Place) => given({ plugin, page, object });

/** Versions come from the content, as SoulKit makes them. What nobody has set has the same everywhere. */
function versionOf(value: Cbor): string {
  if (value === null) return NOT_THERE;
  let [a, b] = [5381, 52711];
  for (const letter of JSON.stringify(value)) {
    a = (a * 33 + letter.charCodeAt(0)) | 0;
    b = (b * 31 + letter.charCodeAt(0)) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function fresh(): Data {
  const values: Data['values'] = {};
  for (const [plugin, page] of SETTINGS) {
    values[keyOf({ plugin, page: 'settings' })] = Object.fromEntries(
      fieldsOf(page).map(({ path, default: standard }) => [
        path,
        { value: settingsValues[plugin]?.[path] ?? standard ?? null },
      ]),
    );
  }
  regions.forEach((region, index) => {
    const own = regionValues(region, index);
    values[keyOf({ ...REGIONS, object: region.id })] = Object.fromEntries(
      regionFields.map(({ path }) => [path, { value: own[path] ?? null }]),
    );
  });
  for (const { id, values: own } of stalls) {
    values[keyOf({ ...STALLS, object: id })] = Object.fromEntries(
      Object.entries(own).map(([path, value]) => [path, { value }]),
    );
  }
  for (const [page, all] of Object.entries(startsOf)) {
    for (const { id, values: own } of all) {
      values[keyOf({ plugin: WORLDS, page, object: id })] = Object.fromEntries(
        Object.entries(own).map(([path, value]) => [path, { value }]),
      );
    }
  }
  values[keyOf(NEWER)] = Object.fromEntries(
    Object.entries(newerValues).map(([path, value]) => [path, { value }]),
  );
  const order: Record<string, string[]> = Object.fromEntries(
    groups.map(({ value }) => [value, []]),
  );
  const list = itemRows.map(({ group, start, ...row }) => {
    order[group]?.push(row.id);
    values[keyOf({ ...ITEMS, object: row.id })] = Object.fromEntries(
      Object.entries(start).map(([path, value]) => [path, { value }]),
    );
    return row;
  });
  values[keyOf(ITEMS)] = { order: { value: order } };
  return {
    values,
    items: list,
    gone: [],
    made: {},
    session: null,
    keep: [...crypto.getRandomValues(new Uint8Array(32))],
    people: beginning(people.find(({ label }) => label === 'Mia')?.value ?? ''),
  };
}

/**
 * A game server with made-up plugins. It keeps the contract of the real one and speaks the real
 * protocol through its `Host`, in the browser for trying out and in Node for tests.
 */
export class MadeUpServer {
  /** The code a browser shows and somebody would type in the game. */
  code: string | null = null;
  /** The session is over; a new link is needed. */
  isOver = false;
  /** Lines of the question that waits in the game. */
  asked: readonly string[] | undefined;
  readonly on = new Set<Situation>();
  nextSave: NextSave | undefined;
  /** How long an answer takes on its way. */
  delay = 60;
  /** Told about each message to the browser, with its size as it is sent. */
  onSent: ((what: string, bytes: number) => void) | undefined;

  readonly #memory: Memory;
  #data: Data;
  #host: Host | undefined;
  #answer: ((yes: boolean) => void) | undefined;
  readonly #watchers = new Set<() => void>();
  #revision = 0;
  /** Pages the browser listens to. */
  readonly #open = new Map<string, Place>();
  /** What became of the saves, by their number. */
  readonly #orders = new Map<string, Promise<Fields>>();
  readonly #worlds = new Worlds({
    value: (page, object, path) =>
      this.#data.values[keyOf({ plugin: WORLDS, page, object })]?.[path]?.value ?? null,
    all: (page) => [...(startsOf[page] ?? []), ...(this.#data.made[page] ?? [])],
    make: (page, { id, name, values }) => {
      (this.#data.made[page] ??= []).push({ id, name });
      for (const [path, value] of Object.entries(values)) {
        this.#write({ plugin: WORLDS, page, object: id }, path, { value });
      }
      this.#keep();
    },
    changed: () => this.host.tell({ news: 'pages' }),
  });

  readonly #people = new People({
    data: () => this.#data.people,
    keep: (people) => {
      this.#data.people = people;
      this.#keep();
    },
    value: (place, path) => this.#data.values[keyOf(place)]?.[path]?.value ?? null,
    versionOf,
    version: (place) => this.#versionOf(place),
    field: (place, path) => {
      const sketch = this.#field(place, path);
      return sketch && field(sketch);
    },
    where: (place) => this.#where(place),
    namesIn: (value) => {
      const names = items(value).flatMap((one) =>
        typeof one === 'string' && NAMES.has(one) ? [[one, NAMES.get(one) ?? '']] : [],
      );
      return names.length ? (Object.fromEntries(names) as Fields) : undefined;
    },
    save: (id, changes) => this.#save(id, changes),
    tell: (news) => this.host.tell({ news }),
  });

  readonly #files = new DemoFiles({
    lines: () =>
      this.#stallRows().map(({ cells }) => ({
        name: textOf(cells.name),
        street: textOf(cells.street),
        rent: Number(cells.rent ?? 0),
      })),
    put: (lines) => this.#takeStalls(lines),
    agree: (id, question) => {
      this.host.tell({ news: 'work', id, step: 'asked' });
      return this.#agree([question]);
    },
  });

  private constructor(memory: Memory) {
    this.#memory = memory;
    const kept = memory.read();
    this.#data = fresh();
    if (kept) {
      const data = JSON.parse(kept) as Data;
      // Kept by an older demo, it knows nothing of new pages.
      this.#data = { ...this.#data, ...data, values: { ...this.#data.values, ...data.values } };
    }
  }

  static async start(memory: Memory): Promise<MadeUpServer> {
    const server = new MadeUpServer(memory);
    await server.#session(server.#data.session ?? undefined);
    return server;
  }

  async #session(kept?: KeptSession): Promise<void> {
    this.#host = await Host.start(
      {
        plugin: '0.1.0',
        can: [
          'base-1',
          'find-1',
          'log-1',
          'log-2',
          'do-1',
          'do-2',
          'read-1',
          'read-2',
          'sessions-1',
          'guests-1',
          'proposals-1',
          'undo-1',
          'file-1',
          'settings-1',
          'language-1',
        ],
        answer: (question) => this.#reply(question),
        onCode: (code) => {
          this.code = code;
          this.#touch();
        },
        onSent: (what, bytes) => this.onSent?.(what, bytes),
      },
      kept,
    );
    this.isOver = false;
    this.#keep();
    this.#touch();
  }

  get host(): Host {
    if (!this.#host) throw new Error('not started');
    return this.#host;
  }

  // ---- For the switches of the demo

  /** Goes up whenever something the switches show is different. */
  revision = () => this.#revision;

  watch = (watcher: () => void) => {
    this.#watchers.add(watcher);
    return () => this.#watchers.delete(watcher);
  };

  #touch(): void {
    this.#revision++;
    for (const watcher of this.#watchers) watcher();
  }

  /** The languages that were chosen since the start. */
  readonly languages: string[] = [];

  #keep(): void {
    this.#data.session = this.isOver ? null : (this.#host?.kept ?? null);
    this.#memory.write(JSON.stringify(this.#data));
  }

  async typeCode(): Promise<void> {
    if (this.code) await this.host.type(this.code);
    this.#keep();
  }

  async end(reason: string): Promise<void> {
    this.answer(false);
    this.isOver = true;
    await this.host.end(reason);
    this.#keep();
    this.#touch();
  }

  /** A new session and its link. The data stay, unless everything begins again. */
  async renew(all: boolean): Promise<string> {
    if (!this.isOver) await this.end('game');
    if (all) {
      const { keep } = this.#data;
      this.#data = { ...fresh(), keep };
      this.on.clear();
      this.nextSave = undefined;
    }
    this.#open.clear();
    await this.#session();
    return this.host.link();
  }

  answer(yes: boolean): void {
    this.#answer?.(yes);
    this.#answer = undefined;
    this.asked = undefined;
    this.#touch();
  }

  set(situation: Situation, on: boolean): void {
    if (on) this.on.add(situation);
    else this.on.delete(situation);
    if (situation === 'offline') this.host.cut(on);
    else if (situation !== 'slow') this.host.tell({ news: 'pages' });
    this.#touch();
  }

  setNextSave(next: NextSave | undefined): void {
    this.nextSave = next;
    this.#touch();
  }

  /** Somebody else changes something while the page is open. */
  changeFromOutside(place: Place, values: Readonly<Record<string, Value>>, name: string): void {
    const by = { name, how: 'by command', at: now() };
    for (const [path, value] of Object.entries(values)) {
      this.#write(place, path, { value, by, ...this.#liveBeside(place, path, value) });
    }
    const where = place.object?.split('/').at(-1) ?? 'Settings';
    const plugin = TITLES[place.plugin] ?? place.plugin;
    const text = `${plugin}: ${where} changed by command`;
    this.#people.note({
      kind: 'change',
      person: name,
      text,
      detail: Object.keys(values).join(', '),
    });
    this.#keep();
    this.#tellChanged(place, Object.keys(values));
  }

  /** What stays in force beside a new value until the restart, if it is another one. */
  #liveBeside(place: Place, path: string, value: Value): { live?: Value } {
    if (this.#field(place, path)?.counts !== 'restart') return {};
    const before = this.#data.values[keyOf(place)]?.[path];
    const live = before?.live === undefined ? before?.value : before.live;
    return live !== undefined && !same(live, value) ? { live } : {};
  }

  /** Somebody deletes an object while its page is open. */
  removeFromOutside(place: Place): void {
    if (place.object) this.#data.gone.push(place.object);
    this.#keep();
    this.host.tell({ news: 'gone', ...placeFields(place) });
  }

  #tellChanged(place: Place, paths: readonly string[]): void {
    const { object: _, ...page } = place;
    if (this.#open.has(keyOf(place)) || this.#open.has(keyOf(page))) {
      this.host.tell({
        news: 'changed',
        ...placeFields(place),
        values: this.#values(place, paths),
        ...(place.object !== undefined && { version: this.#versionOf(place) }),
      });
    }
    if (this.#open.has(keyOf(REGIONS)) && place.page === REGIONS.page && place.object) {
      const rows = this.#regionRows().filter(({ id }) => id === place.object);
      this.host.tell({ news: 'rows', ...placeFields(page), ...tableOf(rows, REGION_COLUMNS) });
    }
    if (this.#open.has(keyOf(STALLS)) && place.page === STALLS.page && place.object) {
      // As the game server tells it: the page asks for the rows itself.
      this.host.tell({ news: 'rows', ...placeFields(page), paths: [], rows: [], order: true });
    }
  }

  // ---- Questions

  async #reply(question: Fields): Promise<Fields | null> {
    const ask = text(question, 'ask');
    if (ask === 'drop') return null;
    if (ask === 'leave') {
      this.#open.delete(keyOf(readPlace(question)));
      return null;
    }
    if (ask === 'language') {
      // Its plugins know only English, and all it does is to say that pages are different.
      this.languages.push(text(question, 'language') ?? '');
      this.host.tell({ news: 'pages' });
      return null;
    }
    if (ask === 'end') {
      await this.end('here');
      return null;
    }
    await wait(this.on.has('slow') ? 2500 : this.delay);
    if (text(question, 'plugin') === 'shop' && this.on.has('silent')) {
      await wait(900);
      return refuse(
        'no-answer',
        'Shop has not answered within 5 seconds. Other plugins are not affected.',
      );
    }
    switch (ask) {
      case 'start':
        return this.#start();
      case 'log':
      case 'sessions':
      case 'end-session':
      case 'guests':
      case 'proposals':
      case 'proposal':
        return (await this.#people.answer('', question)) ?? refuse('not-found');
      case 'page':
        return this.#page(question);
      case 'list':
        return this.#list(question);
      case 'options':
        return this.#options(question);
      case 'find':
        return this.#find(text(question, 'text') ?? '');
      case 'read':
        return { values: this.#read(question) };
      case 'import':
      case 'export': {
        // Slowly enough to see it.
        await wait(this.delay * 2);
        return ask === 'import' ? this.#files.bring(question) : this.#files.take(question);
      }
      case 'settings':
        return this.#sheet(question);
      case 'orders':
        return this.#worlds.orders();
      case 'cancel':
        return this.#worlds.cancel(text(question, 'order') ?? '');
      case 'do':
      case 'propose':
      case 'decide':
      case 'undo':
      case 'save':
      case 'saved': {
        const id = text(question, 'id') ?? '';
        const known = this.#orders.get(id);
        if (known) return known;
        if (ask === 'saved') return refuse('not-found');
        const order =
          ask === 'do'
            ? this.#press(id, question)
            : ask === 'save'
              ? this.#save(id, maps(question, 'changes'))
              : this.#ofPeople(id, question);
        this.#orders.set(id, order);
        return order;
      }
      default:
        return refuse('unknown-question');
    }
  }

  async #ofPeople(id: string, question: Fields): Promise<Fields> {
    return (await this.#people.answer(id, question)) ?? refuse('not-found');
  }

  #regions() {
    return regions.filter(({ id }) => !this.#data.gone.includes(id));
  }

  #stalls() {
    const all = [...stalls, ...(this.#data.made.stalls ?? [])];
    return this.on.has('empty') ? [] : all.filter(({ id }) => !this.#data.gone.includes(id));
  }

  /** As people have put them: by street, and there by their number. */
  #stallRows(): readonly TableRow[] {
    const rows = this.#stalls().map(({ id, name }) => {
      const own = this.#data.values[keyOf({ ...STALLS, object: id })] ?? {};
      const cells = STALL_COLUMNS.map((path) => [path, own[path]?.value ?? null] as const);
      return {
        id,
        cells: { name, ...Object.fromEntries(cells) },
        versions: Object.fromEntries(cells.map(([path, value]) => [path, versionOf(value)])),
        version: this.#versionOf({ ...STALLS, object: id }),
      };
    });
    const places = new Map<Cbor, number>(
      ['food', 'tools', 'blocks', 'rare', 'seasonal'].map((street, index) => [street, index]),
    );
    const rank = ({ cells }: TableRow) =>
      (places.get(cells.street ?? null) ?? 0) * 100_000 + Number(cells.place ?? 0);
    return rows.toSorted((a, b) => rank(a) - rank(b));
  }

  #start(): Fields {
    return {
      server: 'play.example.net',
      person: 'Alex',
      role: this.on.has('look') ? 'May look' : this.on.has('propose') ? 'Helper' : 'Admin',
      may: this.on.has('look')
        ? []
        : this.on.has('propose')
          ? ['proposals']
          : ['sessions', 'guests', 'proposals', 'log', 'undo'],
      keep: Uint8Array.from(this.#data.keep),
      plugins: this.#plugins().map((plugin) =>
        SETTINGS.has(textOf(plugin.id))
          ? { ...plugin, settings: this.on.has('look') ? ['export'] : ['export', 'import'] }
          : plugin,
      ),
      waiting: this.#waiting(),
      files: { most: 32 << 20, piece: PIECE },
    };
  }

  #plugins(): readonly Fields[] {
    const settings = { id: 'settings', title: 'Settings' };
    const isEmpty = this.on.has('empty');
    return [
      {
        id: 'souledit',
        title: 'SoulEdit',
        version: '1.4.0',
        help: 'Building with commands',
        pages: [settings],
      },
      {
        id: 'soulguard',
        title: 'SoulGuard',
        version: '1.1.2',
        help: 'Protected regions',
        pages: [{ id: 'regions', title: 'Regions', count: this.#regions().length }, settings],
      },
      {
        id: WORLDS,
        title: 'Worlds',
        version: '2.1.0',
        help: 'Many worlds on one server',
        pages: [
          { id: 'today', title: 'Today' },
          { id: WORLDS, title: 'Worlds', count: this.#worlds.rows(WORLDS).length },
          { id: 'groups', title: 'Groups', count: this.#worlds.rows('groups').length },
        ],
      },
      {
        id: 'shop',
        title: 'Shop',
        version: '3.0.1',
        help: 'Buying and selling items',
        pages: [
          { id: 'items', title: 'Items', count: isEmpty ? 0 : this.#data.items.length },
          { id: 'stalls', title: 'Stalls', count: this.#stalls().length },
          settings,
        ],
      },
      ...(this.on.has('newer')
        ? [
            {
              id: 'timekeeper',
              title: 'Timekeeper',
              version: '9.0.0',
              help: 'A plugin from the future',
              pages: [{ id: 'hours', title: 'Opening hours' }],
            },
          ]
        : []),
      ...(this.on.has('many')
        ? crowd.map(({ id, title }, index) => ({
            id,
            title,
            version: '1.0',
            help: 'Made up, to fill the server',
            pages: index ? crowdPages : [{ id: 'entries', title: 'Entries', count: 10_000 }],
          }))
        : []),
    ];
  }

  #waiting(): readonly Fields[] {
    return [...SETTINGS].flatMap(([plugin, page]) =>
      fieldsOf(page).flatMap((sketch) => {
        const { path, title } = sketch;
        const place = { plugin, page: 'settings' };
        const kept = this.#data.values[keyOf(place)]?.[path];
        if (kept?.live === undefined) return [];
        const change = `${title}: ${words(kept.live)} → ${words(kept.value)}`;
        return [{ place, path, text: isSecret(sketch) ? title : change }];
      }),
    );
  }

  #stamped(path: string, { value, live, by }: Kept): Fields {
    const version = versionOf(value);
    const from = given({ by });
    if (SECRETS.has(path)) {
      if (live === undefined) return { set: isThere(value), version, ...from };
      const later = { 'set-stored': isThere(value), counts: 'restart' };
      return { set: isThere(live), ...later, version, ...from };
    }
    const names = [...items(value), value].flatMap((one) =>
      typeof one === 'string' && NAMES.has(one) ? [[one, NAMES.get(one) ?? '']] : [],
    );
    return {
      value: live === undefined ? value : live,
      version,
      ...(live !== undefined && { stored: value }),
      ...(names.length > 0 && { names: Object.fromEntries(names) as Fields }),
      ...from,
    };
  }

  /** What a dozen eggs cost, with the price that is typed or the one that is there. */
  #dozen(egg: Value = this.#data.values[keyOf(SHOP)]?.egg?.value ?? 10): Fields {
    const value = Number(egg) * 12;
    return { dozen: { value, version: versionOf(value) } };
  }

  #values(place: Place, paths?: readonly string[]): Fields {
    const follows = keyOf(place) === keyOf(SHOP) && !paths ? this.#dozen() : {};
    const own = Object.fromEntries(
      Object.entries(this.#data.values[keyOf(place)] ?? {})
        // What nobody has set needs no words.
        .filter(([path, { value, live }]) =>
          paths ? paths.includes(path) : value !== null || live !== undefined,
        )
        .map(([path, kept]) => [path, this.#stamped(path, kept)]),
    );
    return { ...own, ...follows };
  }

  /** Of a whole object. */
  #versionOf(place: Place): string {
    const values = Object.entries(this.#data.values[keyOf(place)] ?? {});
    return versionOf(Object.fromEntries(values.map(([path, { value }]) => [path, value])));
  }

  #describe({ plugin, page }: Place): Described | undefined {
    const missing = this.on.has('look') ? `soulpanel.edit.${plugin}.${page}` : undefined;
    const settings = page === 'settings' ? SETTINGS.get(plugin) : undefined;
    if (settings) return settingsPage(settings, missing);
    if (plugin === 'soulguard' && page === 'regions') return regionsPage(missing);
    if (plugin === 'shop' && page === 'items') return itemsPage;
    if (page === 'stalls') return stallsPage(missing);
    if (plugin === WORLDS) return worldsPage(page, missing);
    if (plugin === NEWER.plugin) {
      const help = 'What the site does not know of this newer plugin, it shows and leaves alone.';
      return { title: 'Opening hours', help, description: newerPage };
    }
    if (plugin === crowd[0]?.id) return entriesPage;
    if (crowd.some(({ id }) => id === plugin)) {
      return settingsPage(crowdSettings(plugin, page), missing);
    }
    return undefined;
  }

  #page(question: Fields): Fields {
    const place = readPlace(question);
    const described = this.#describe(place);
    const region = this.#regions().find(({ id }) => id === place.object);
    const stall =
      place.page === 'stalls' ? this.#stalls().find(({ id }) => id === place.object) : undefined;
    const world =
      place.plugin === WORLDS
        ? this.#worlds.rows(place.page).find(({ id }) => id === place.object)
        : undefined;
    if (!described || (place.object !== undefined && !region && !stall && !world)) {
      return refuse('not-found');
    }
    this.#open.set(keyOf(place), place);
    const isProposal = this.on.has('propose');
    const { description: whole, ...head } = described;
    const description = isProposal ? proposing(whole) : whole;
    const hash = versionOf(description);
    const common = {
      ...head,
      hash,
      ...(at(question, 'have') !== hash && { description }),
      can: this.on.has('look')
        ? []
        : isProposal
          ? ['propose', 'propose-remove', ...(MAKING.has(place.page) ? ['propose-make'] : [])]
          : ['change', 'remove', ...(MAKING.has(place.page) ? ['make'] : [])],
    };
    if (region) {
      const around = { value: regionPlace(region, this.#regions()), version: 'place' };
      const values = { ...this.#values(place), place: around };
      const version = this.#versionOf(place);
      return { ...common, object: regionHead(region), values, version };
    }
    if (stall) {
      const object = { title: stall.name, help: 'A stall of the market' };
      return { ...common, object, values: this.#values(place), version: this.#versionOf(place) };
    }
    if (place.plugin === WORLDS) {
      const listed = place.page === 'today' ? undefined : { [place.page]: this.#list(question) };
      return {
        ...common,
        ...(world
          ? { object: { title: textOf(world.cells.name) }, version: this.#versionOf(place) }
          : { rows: listed ?? {} }),
        values: this.#worldValues(place),
      };
    }
    if (place.page === 'stalls') {
      return { ...common, rows: { stalls: this.#list({ ...question, count: 25 }) } };
    }
    if (place.page === 'regions') {
      return { ...common, rows: { regions: this.#list({ ...question, count: 25 }) } };
    }
    if (place.page === 'entries') {
      return { ...common, rows: { entries: this.#list({ ...question, count: 25 }) } };
    }
    if (place.page === 'items') {
      const none = { order: { version: 'empty', value: emptyOrder() } };
      const isEmpty = this.on.has('empty');
      return {
        ...common,
        values: isEmpty ? none : this.#values(place),
        rows: { items: this.#itemRows(isEmpty ? [] : this.#data.items) },
      };
    }
    if (crowd.some(({ id }) => id === place.plugin)) {
      return { ...common, values: this.#crowdValues(place) };
    }
    return { ...common, values: this.#values(place) };
  }

  #crowdValues(place: Place): Fields {
    const own = this.#data.values[keyOf(place)] ?? {};
    return Object.fromEntries(
      fieldsOf(crowdSettings(place.plugin, place.page)).map(({ path, default: value = null }) => [
        path,
        this.#stamped(path, own[path] ?? { value }),
      ]),
    );
  }

  #itemRows(rows: readonly Item[]): Fields {
    const paths = itemFields.map(({ path }) => path);
    return {
      paths,
      rows: rows.map(({ id, title, help, colour }) => {
        const own = this.#data.values[keyOf({ ...ITEMS, object: id })] ?? {};
        const values = paths.map((path) => own[path]?.value ?? null);
        return [
          id,
          title,
          values,
          {
            help,
            colour,
            versions: values.map(versionOf),
            version: this.#versionOf({ ...ITEMS, object: id }),
          },
        ];
      }),
      total: rows.length,
    };
  }

  #regionRows(): readonly TableRow[] {
    return this.#regions().map((region) => {
      const values = this.#data.values[keyOf({ ...REGIONS, object: region.id })] ?? {};
      const [width, depth] = [0, 2].map(
        (axis) => (region.to[axis] ?? 0) - (region.from[axis] ?? 0),
      );
      return {
        id: region.id,
        lists: { owners: texts(values.owners?.value) },
        versions: { priority: versionOf(values.priority?.value ?? null) },
        version: this.#versionOf({ ...REGIONS, object: region.id }),
        cells: {
          name: region.name,
          world: region.world,
          owners: texts(values.owners?.value)
            .map((id) => NAMES.get(id) ?? id)
            .join(', '),
          size: `${(width ?? 0) + 1} × ${(depth ?? 0) + 1}`,
          flags: flags.filter(({ path }) => (values[path]?.value ?? null) !== null).length,
          priority: values.priority?.value ?? 0,
        },
      };
    });
  }

  #list(question: Fields): Fields {
    const page = text(question, 'page');
    const [all, columns]: [readonly TableRow[], readonly string[]] =
      page === 'regions'
        ? [this.#regionRows(), REGION_COLUMNS]
        : page === 'stalls'
          ? [this.#stallRows(), STALL_COLUMNS]
          : text(question, 'plugin') === WORLDS
            ? [this.#worlds.rows(page ?? ''), page === WORLDS ? WORLD_COLUMNS : GROUP_COLUMNS]
            : [entries(), ENTRY_COLUMNS];
    const search = (text(question, 'search') ?? '').trim().toLowerCase();
    const where = Object.entries(map(question, 'where') ?? {});
    const found = all.filter(
      ({ cells, lists }) =>
        `${textOf(cells.name)} ${textOf(cells.owners ?? cells.owner)}`
          .toLowerCase()
          .includes(search) &&
        where.every(([path, value]) => fits(lists?.[path] ?? cells[path] ?? null, value)),
    );
    const order = new Intl.Collator('en').compare;
    // The last one first, since what is equal keeps its order.
    for (const by of maps(question, 'sort').toReversed()) {
      const path = text(by, 'path') ?? '';
      const turn = at(by, 'down') === true ? -1 : 1;
      found.sort((a, b) => {
        const [x = null, y = null] = [a.cells[path], b.cells[path]];
        const isNumber = typeof x === 'number' && typeof y === 'number';
        return turn * (isNumber ? x - y : order(textOf(x), textOf(y)));
      });
    }
    const from = Math.max(0, number(question, 'from') ?? 0);
    const count = Math.min(250, Math.max(1, number(question, 'count') ?? 25));
    return {
      ...tableOf(found.slice(from, from + count), columns),
      total: found.length,
      all: all.length,
      more: from + count < found.length,
    };
  }

  #options(question: Fields): Fields {
    const typed = (text(question, 'text') ?? '').toLowerCase();
    const { plugin, object } = readPlace(question);
    const world = object?.split('/')[0];
    const all: readonly Choice[] =
      plugin === 'shop'
        ? knownItems.filter(({ value }) => !this.#data.items.some(({ id }) => id === value))
        : text(question, 'path') === 'parent'
          ? this.#regions()
              .filter((region) => region.world === world && region.id !== object)
              .map(({ id, name }) => ({ value: id, label: name }))
          : people;
    return {
      options: all
        .filter(({ value, label }) => `${label} ${value}`.toLowerCase().includes(typed))
        .slice(0, 50)
        .map(({ value, label, help }) => given({ value, title: label, help })),
    };
  }

  #find(typed: string): Fields {
    const search = typed.toLowerCase().split(/\s+/);
    const hits: Fields[] = [];
    const settings = [...SETTINGS].map(([plugin, page]) => ({ plugin, id: 'settings', page }));
    const others = this.on.has('many')
      ? crowd
          .slice(1)
          .flatMap(({ id: plugin }) =>
            crowdPages.map(({ id }) => ({ plugin, id, page: crowdSettings(plugin, id) })),
          )
      : [];
    const look = (hit: Fields, ...parts: readonly (string | undefined)[]) => {
      const all = parts.join(' ').toLowerCase();
      if (hits.length < 50 && search.every((word) => all.includes(word))) hits.push(hit);
    };
    const pages = this.#start().plugins as readonly Fields[];
    for (const plugin of pages) {
      for (const page of maps(plugin, 'pages')) {
        const [id, title, group] = [text(plugin, 'id'), text(page, 'title'), text(plugin, 'title')];
        look(
          { place: given({ plugin: id, page: text(page, 'id') }), ...given({ title, group }) },
          title,
          group,
        );
      }
    }
    for (const { plugin, id: page, page: description } of [...settings, ...others]) {
      const group = TITLES[plugin] ?? crowd.find(({ id }) => id === plugin)?.title ?? plugin;
      for (const { path, title, help } of fieldsOf(description)) {
        look(
          { place: { plugin, page }, ...given({ path, title, help, group }) },
          title,
          help,
          path,
          group,
        );
      }
    }
    return { hits };
  }

  // ---- What a page shows, and its buttons

  /** Only what is shown; the values of fields come with the page. */
  #read(question: Fields): Fields {
    const place = readPlace(question);
    if (keyOf(place) === keyOf(SHOP)) return this.#dozen(at(map(question, 'with') ?? {}, 'egg'));
    if (place.plugin !== WORLDS) return {};
    const shown = this.#worlds.shown(place, map(question, 'with'));
    const wanted = list(question, 'paths');
    return Object.fromEntries(
      Object.entries(shown)
        .filter(([path]) => wanted.includes(path))
        .map(([path, value]) => [path, { value, version: versionOf(value) }]),
    );
  }

  async #press(id: string, question: Fields): Promise<Fields> {
    if (this.on.has('look')) return refuse('no-right', 'You may not do this.');
    await wait(this.delay ? 250 : 0);
    const answer = await this.#files.press(id, question);
    const objects = maps(question, 'objects');
    return (
      answer ??
      (objects.length ? this.#forStalls(id, question, objects) : undefined) ??
      this.#worlds.press(id, readPlace(question), text(question, 'button') ?? '', question)
    );
  }

  /** A button for several stalls: each stands for itself. */
  #forStalls(id: string, question: Fields, objects: readonly Fields[]): Fields {
    const button = text(question, 'button');
    const each = objects.map((one): Fields => {
      const object = text(one, 'object') ?? '';
      const place = { ...STALLS, object };
      if (!this.#stalls().some((stall) => stall.id === object)) {
        return { object, refused: 'not-found' };
      }
      const version = this.#versionOf(place);
      if (version !== text(one, 'version')) return { object, refused: 'conflict', version };
      if (button === 'collect' && this.#data.values[keyOf(place)]?.area?.value === null) {
        return { object, refused: 'nobody', text: 'Nobody has rented it, because it has no area.' };
      }
      return { object, version };
    });
    const isDone = (one: Fields) => one.refused === undefined;
    const good = each.filter(isDone);
    if (button !== 'repair' || !good.length) {
      return { done: { text: `Rent of ${good.length} stalls is in the till.`, objects: each } };
    }
    return {
      ...this.#worlds.repair(id, { ...STALLS }, good),
      objects: each.filter((one) => !isDone(one)),
    };
  }

  /** What the page of an object, or a page without rows, begins with. */
  #worldValues(place: Place): Fields {
    const above = fieldsOfWorlds(place.page).flatMap(({ path }): [string, Fields][] => {
      const value = this.#worlds.above(place, path);
      return value === undefined ? [] : [[path, { value, version: NOT_THERE, from: 'above' }]];
    });
    const shown = Object.entries(this.#worlds.shown(place)).map(
      ([path, value]): [string, Fields] => [path, { value, version: versionOf(value) }],
    );
    return Object.fromEntries([...above, ...shown, ...Object.entries(this.#values(place))]);
  }

  // ---- Files

  #takeStalls(lines: readonly Line[]): void {
    const made = this.#data.made.stalls ?? [];
    for (const { name, street, rent } of lines) {
      const known = this.#stalls().find((one) => one.name === name);
      const id = known?.id ?? slug(name);
      if (!known) made.push({ id, name });
      const start: Fields = known ? {} : { place: 10_000, area: null };
      for (const [path, value] of Object.entries({ ...start, street, rent })) {
        this.#write({ ...STALLS, object: id }, path, { value });
      }
    }
    this.#data.made.stalls = made;
    this.#keep();
    this.host.tell({ news: 'rows', ...STALLS, paths: [], rows: [], order: true });
    this.host.tell({ news: 'pages' });
  }

  #sheet(question: Fields): Fields {
    const plugin = text(question, 'plugin') ?? '';
    const page = SETTINGS.get(plugin);
    if (!page) return refuse('not-found');
    const place = { plugin, page: 'settings' };
    const proposes: Fields = this.on.has('propose') ? { proposes: true } : {};
    // What follows from others is not taken along.
    const own = fieldsOf(page).filter((sketch) => !sketch.with);
    const all = own.map((sketch): Known => {
      const value = this.#data.values[keyOf(place)]?.[sketch.path]?.value ?? null;
      const { path, title } = sketch;
      const about = { ...field(sketch), ...proposes };
      return {
        path,
        title,
        field: about,
        value,
        version: versionOf(value),
        isSecret: isSecret(sketch),
      };
    });
    const sheet = text(question, 'text');
    return sheet === undefined
      ? sheetOf(plugin, all)
      : compared(plugin, this.#where(place), all, sheet);
  }

  #agree(lines: readonly string[]): Promise<boolean> {
    return new Promise((done) => {
      this.#answer = done;
      this.asked = lines;
      this.#touch();
    });
  }

  // ---- Saving

  #write(place: Place, path: string, kept: Kept): void {
    (this.#data.values[keyOf(place)] ??= {})[path] = kept;
  }

  #field({ plugin, page }: Place, path: string): Sketch | undefined {
    if (plugin === WORLDS) return fieldsOfWorlds(page).find((one) => one.path === path);
    if (plugin === 'shop' && page === 'items') return itemFields.find((one) => one.path === path);
    if (page === 'stalls') return stallFields.find((one) => one.path === path);
    if (page === 'regions') return regionFields.find((one) => one.path === path);
    const settings = SETTINGS.get(plugin);
    return settings && fieldsOf(settings).find((one) => one.path === path);
  }

  async #save(id: string, changes: readonly Fields[]): Promise<Fields> {
    const next = this.nextSave;
    this.setNextSave(undefined);
    const step = (word: string, plugin?: string) =>
      this.host.tell(given({ news: 'work', id, step: word, plugin }));
    if (next === 'slow') await wait(4000);

    const byPlugin = Map.groupBy(
      changes.map((change, index) => {
        const place = readPlace(change);
        const sent = place.object;
        // The owner gives a new stall an id made of its name.
        const isStall = place.page === STALLS.page && map(change, 'make') !== undefined;
        return {
          change,
          index,
          sent,
          place: isStall ? { ...place, object: slug(sent ?? '') } : place,
        };
      }),
      ({ place }) => place.plugin,
    );
    const checked = [...byPlugin].map(([plugin, own]) => ({ plugin, own, no: this.#check(own) }));
    if (checked.some(({ no }) => no)) {
      // One refuses before anything has happened: nothing is sent to any of them.
      return {
        plugins: checked.map(
          ({ plugin, no }) =>
            no ?? { plugin, result: 'refused', text: 'Not sent, because of the other plugin.' },
        ),
      };
    }

    const power = changes.flatMap((change, index) => {
      const place = readPlace(change);
      return Object.keys(newValues(change))
        .filter((path) => this.#field(place, path)?.mark === 'power')
        .map((path) => ({ place, path, index, wanted: newValues(change)[path]?.value ?? null }));
    });
    if (power.length) {
      step('asked');
      const yes = await this.#agree(
        power.map((one) => this.#question(one.place, one.path, one.wanted)),
      );
      if (!yes) {
        const why = 'You refused it in the game.';
        const reasons = power.map(({ index, path }) => ({ change: index, path, text: why }));
        return {
          plugins: checked.map(({ plugin }) => ({
            plugin,
            result: 'refused',
            text: why,
            at: reasons.filter(({ change }) => readPlace(changes[change] ?? {}).plugin === plugin),
          })),
        };
      }
    }

    step('saving');
    await wait(350);
    if (next === 'lost') {
      this.host.cut(true);
      setTimeout(() => this.host.cut(false), 3000);
    }
    const plugins: Fields[] = [];
    for (const { plugin, own } of checked) {
      this.#apply(own);
      step('in-force', plugin);
      await wait(this.delay ? 650 : 0);
      const full = 'The disk of your server is full. The plugin goes on trying.';
      const made = own.flatMap(({ index, place, sent }) =>
        place.object === sent ? [] : [{ change: index, object: place.object ?? '' }],
      );
      plugins.push({
        plugin,
        ...(next === 'disk-full' ? { result: 'in-force', text: full } : { result: 'saved' }),
        ...(made.length > 0 && { made }),
      });
    }
    return { plugins };
  }

  /** Of a plugin, a page and an object. */
  #where({ plugin, page, object }: Place): string {
    const { title = page } = this.#describe({ plugin, page }) ?? {};
    return [TITLES[plugin] ?? plugin, title, object?.split('/').at(-1)].filter(Boolean).join(' · ');
  }

  #line(place: Place, path: string, was: Value, value: Value): string {
    const title = this.#field(place, path)?.title ?? path;
    const [from, to] = SECRETS.has(path) ? ['•••', '•••'] : [words(was), words(value)];
    return `${this.#where(place)} · ${title}: ${from} → ${to}`;
  }

  #question(place: Place, path: string, wanted: Value): string {
    const where = place.object ? `region ${place.object.split('/').at(-1) ?? ''} · ` : '';
    const before = this.#data.values[keyOf(place)]?.[path]?.value ?? null;
    const [from, to] = SECRETS.has(path) ? ['•••', '•••'] : [words(before), words(wanted)];
    return `${TITLES[place.plugin] ?? place.plugin} · ${where}${path}: ${from} → ${to}`;
  }

  /** What only the plugin can judge, and versions. */
  #check(own: readonly Step[]): Fields | undefined {
    const plugin = own[0]?.place.plugin ?? '';
    const conflicts: Fields[] = [];
    const wrong: Fields[] = [];
    for (const { change, index, place } of own) {
      const values = this.#data.values[keyOf(place)] ?? {};
      for (const [path, { value, version }] of Object.entries(newValues(change))) {
        const present = values[path] ?? { value: null };
        const isOld = version !== versionOf(present.value);
        if (isOld && !same(present.value, value)) {
          conflicts.push({ change: index, path, now: this.#stamped(path, present) });
        }
        const no = this.#judge(place, path, value);
        if (no) wrong.push({ change: index, path, text: no });
      }
      if (map(change, 'make') && this.#stalls().some(({ id }) => id === place.object)) {
        wrong.push({ change: index, text: 'There is a stall with this name already.' });
      }
      const order = this.#order();
      const moving = map(change, 'move');
      const from = placeOf(order, place.object ?? '')?.group;
      const seen = text(change, 'remove');
      if (
        (moving && from !== text(moving, 'from')) ||
        (seen !== undefined && seen !== this.#versionOf(place))
      ) {
        conflicts.push({ change: index });
      }
    }
    if (wrong.length) {
      return { plugin, result: 'refused', text: text(wrong[0] ?? {}, 'text') ?? '', at: wrong };
    }
    if (!conflicts.length) return undefined;
    const why = 'Somebody else has changed the same value.';
    return { plugin, result: 'conflict', text: why, at: conflicts };
  }

  #judge(place: Place, path: string, value: Value): string | undefined {
    if (path === 'wand.item' && typeof value === 'string' && !tools.test(value)) {
      return `This server has no item “${value}”.`;
    }
    if (path === 'parent' && typeof value === 'string') {
      const above = this.#data.values[keyOf({ ...place, object: value })]?.parent?.value;
      if (above === place.object) return 'That region already has this one as its parent.';
    }
    return undefined;
  }

  #order = (): Arrangement => arrangement(this.#data.values[keyOf(ITEMS)]?.order?.value);

  #apply(own: readonly Step[]): void {
    const by = { name: 'You', how: 'in the browser', at: now() };
    const changed = new Map<string, { place: Place; paths: string[] }>();
    const note = (place: Place, path: string) => {
      const entry = changed.get(keyOf(place)) ?? { place, paths: [] };
      entry.paths.push(path);
      changed.set(keyOf(place), entry);
    };
    const reorder = (next: Arrangement) => {
      this.#write(ITEMS, 'order', { value: next, by });
      note(ITEMS, 'order');
    };
    const back: { place: Place; path: string; was: Value; value: Value }[] = [];
    let count = 0;
    let isListed = false;
    for (const { change, place, sent } of own) {
      const { object = '' } = place;
      const values = this.#data.values[keyOf(place)] ?? {};
      for (const [path, { value }] of Object.entries(newValues(change))) {
        const before = values[path];
        back.push({ place, path, was: before?.value ?? null, value });
        this.#write(place, path, { value, by, ...this.#liveBeside(place, path, value) });
        note(place, path);
        count++;
      }
      const [add, take] = [map(change, 'add') ?? {}, map(change, 'take') ?? {}];
      for (const path of new Set([...Object.keys(add), ...Object.keys(take)])) {
        const present = items(values[path]?.value);
        const [more, less] = [list(add, path), list(take, path)];
        const has = (all: readonly Value[], one: Value) => all.some((other) => same(one, other));
        const value = [
          ...present.filter((one) => !has(less, one)),
          ...more.filter((one) => !has(present, one)),
        ];
        this.#write(place, path, { value, by });
        note(place, path);
        count++;
      }
      const making = map(change, 'make');
      if (making && place.page === STALLS.page) {
        this.#data.gone = this.#data.gone.filter((id) => id !== object);
        const made = this.#data.made.stalls ?? [];
        this.#data.made.stalls = [...made, { id: object, name: sent ?? object }];
        const start = { street: 'food', place: this.#stalls().length * 10, rent: 5, area: null };
        for (const [path, value] of Object.entries({ ...start, ...making })) {
          this.#write(place, path, { value, by });
        }
      } else if (making) {
        const title = knownItems.find(({ value }) => value === object)?.label ?? object;
        const colour = '#a7a7a7';
        this.#data.items.push({ id: object, title, help: `minecraft:${object}`, colour });
        for (const [path, value] of Object.entries(making)) {
          this.#write(place, path, { value, by });
        }
      }
      const moving = map(change, 'move');
      if (moving) {
        const group = text(moving, 'group') ?? '';
        const last = this.#order()[group]?.at(-1) ?? null;
        const behind = at(moving, 'behind');
        reorder(
          put(this.#order(), object, group, behind === undefined ? last : textOrNull(behind)),
        );
      }
      const isRemoved = text(change, 'remove') !== undefined;
      if (isRemoved) {
        if (place.page === ITEMS.page) {
          this.#data.items = this.#data.items.filter(({ id }) => id !== object);
          reorder(
            Object.fromEntries(
              Object.entries(this.#order()).map(([g, ids]) => [
                g,
                ids.filter((id) => id !== object),
              ]),
            ),
          );
        } else {
          this.#data.gone.push(object);
          this.host.tell({ news: 'gone', ...placeFields(place) });
        }
      }
      if (making || moving || isRemoved) {
        count++;
        isListed = true;
      }
    }
    for (const { place, paths } of changed.values()) this.#tellChanged(place, paths);
    const plugin = own[0]?.place.plugin ?? '';
    this.#people.note(
      given({
        kind: 'change',
        person: 'Alex',
        browser: 'This browser',
        plugin,
        text: `${TITLES[plugin] ?? plugin}: ${count === 1 ? '1 value' : `${count} values`} saved`,
        detail: back
          .map(({ place, path, was, value }) => this.#line(place, path, was, value))
          .join('\n'),
        back: back.length === count ? back : undefined,
      }),
    );
    this.#keep();
    if (isListed) this.host.tell({ news: 'pages' });
  }
}

type Step = {
  readonly change: Fields;
  readonly index: number;
  readonly place: Place;
  /** What the object was called in the message. */
  readonly sent: string | undefined;
};
type TableRow = {
  readonly id: string;
  readonly cells: Readonly<Record<string, Cbor>>;
  /** Only those of what can be edited in the row. */
  readonly versions?: Readonly<Record<string, string>>;
  readonly version?: string;
  /** What is in a value whose cell only shows it as text. */
  readonly lists?: Readonly<Record<string, readonly string[]>>;
};

/** The pages on which the site makes new objects by itself. */
const MAKING: ReadonlySet<string> = new Set([ITEMS.page, STALLS.page]);

/** One of the entries, a number between two, or just the same. */
function fits(value: Cbor | readonly string[], wanted: Cbor): boolean {
  if (Array.isArray(value)) return value.includes(wanted);
  if (!isFields(wanted)) return value === wanted;
  const [from = -Infinity, to = Infinity] = [number(wanted, 'from'), number(wanted, 'to')];
  return typeof value === 'number' && value >= from && value <= to;
}

const REGION_COLUMNS = ['world', 'owners', 'size', 'flags', 'priority'];
/** With what the order is made of. */
const STALL_COLUMNS = ['street', 'rent', 'area', 'place'];
const ENTRY_COLUMNS = ['world', 'owner', 'price', 'visits', 'since'];

const NAMES: ReadonlyMap<string, string> = new Map([
  ...people.map(({ value, label }) => [value, label] as const),
  ...regions.map(({ id, name }) => [id, name] as const),
]);

const tableOf = (rows: readonly TableRow[], paths: readonly string[]): Fields => ({
  paths,
  rows: rows.map(({ id, cells, versions, version }) => [
    id,
    textOf(cells.name),
    paths.map((path) => cells[path] ?? null),
    given({ versions: versions && paths.map((path) => versions[path] ?? null), version }),
  ]),
});

type NewValue = { readonly value: Value; readonly version: string | undefined };

/** What a change sets, and what it takes away as `null`. */
function newValues(change: Fields): Readonly<Record<string, NewValue>> {
  const set = Object.entries(map(change, 'set') ?? {}).flatMap(([path, one]) =>
    isFields(one)
      ? [[path, { value: at(one, 'value') ?? null, version: text(one, 'version') }] as const]
      : [],
  );
  const unset = Object.entries(map(change, 'unset') ?? {}).map(
    ([path, version]) => [path, { value: null, version: textOf(version) }] as const,
  );
  return Object.fromEntries([...set, ...unset]);
}

const textOrNull = (value: Cbor | undefined): string | null =>
  typeof value === 'string' ? value : null;

/** Behind something that stands elsewhere by now it goes to the end. */
function put(order: Arrangement, id: string, group: string, behind: string | null): Arrangement {
  const known = placeOf(order, id) ? order : { ...order, [group]: [...(order[group] ?? []), id] };
  const isThere = behind === null || known[group]?.includes(behind);
  const last = known[group]?.findLast((one) => one !== id) ?? null;
  return move(known, [id], group, isThere ? behind : last);
}

const emptyOrder = (): Fields => Object.fromEntries(groups.map(({ value }) => [value, []]));

/** A value for people, as the game would say it. */
function words(value: Value): string {
  if (value === null) return 'not set';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  const plain = typedNumber(textOf(value));
  return typeof plain === 'number' ? plain.toLocaleString('en') : textOf(value);
}

const tools =
  /^minecraft:(wooden|stone|iron|golden|diamond|netherite)_(axe|hoe|shovel|pickaxe)$|^minecraft:(stick|blaze_rod|bone)$/;

const itemsPage: Described = {
  title: 'Items',
  help: 'What the shop buys and sells, in the order players see in its menu.',
  description: {
    blocks: [
      {
        kind: 'ordered-table',
        id: 'items',
        noun: { one: 'item', many: 'items' },
        'group-noun': { one: 'category', many: 'categories' },
        empty: 'Players see this category as soon as something is in it.',
        add: 'item',
        order: {
          kind: 'order',
          path: 'order',
          title: 'Order',
          mark: 'normal',
          groups: choices(groups),
        },
        blocks: itemFields.map((one) => field(one)),
      },
    ],
  },
};
