import { type Connection, NoAnswer } from '../connection.ts';
import { placeOf, rebase } from '../order.ts';
import type {
  Arrangement,
  Change,
  Field,
  Hit,
  News,
  Option,
  PageAnswer,
  PageDescription,
  Phase,
  Place,
  PluginInfo,
  Query,
  Row,
  Rows,
  SaveResult,
  SaveStep,
  Stamped,
  Start,
  Value,
  Values,
} from '../protocol.ts';
import { arrangement, keyOf, record, same, show, textOf, texts } from '../values.ts';
import {
  groups,
  itemFields,
  itemRows,
  knownItems,
  people,
  regions,
  regionValues,
} from './contents.ts';
import {
  flags,
  regionPage,
  settingsValues,
  shopSettings,
  soulguardSettings,
  souledit,
  words,
} from './pages.ts';

/** What somebody trying the draft can switch on. It stays until it is switched off. */
export type Situation = 'offline' | 'slow' | 'silent' | 'empty' | 'look' | 'many';
/** What happens with the next save, once. */
export type NextSave = 'lost' | 'disk-full' | 'slow';

type By = { name: string; how: string; at: number };
type Kept = { value: Value; live?: Value; by?: By };
type Log = { id: string; at: number; text: string; detail: string };
type Data = {
  open: boolean;
  values: Record<string, Record<string, Kept>>;
  items: Row[];
  gone: string[];
  log: Log[];
};

const MINUTE = 60_000;
const STORE = 'soulpanel.draft.server';
const SETTINGS: Readonly<Record<string, PageDescription>> = {
  souledit,
  soulguard: soulguardSettings,
  shop: shopSettings,
};

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function ago(at: number): string {
  const minutes = Math.round((Date.now() - at) / MINUTE);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
}

/** Versions come from the content, as SoulKit makes them. */
function versionOf(value: Value): string {
  let hash = 5381;
  for (const letter of JSON.stringify(value)) hash = (hash * 33 + letter.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(36);
}

function fresh(): Data {
  const values: Data['values'] = {};
  for (const [plugin, { blocks }] of Object.entries(SETTINGS)) {
    values[keyOf({ plugin, page: 'settings' })] = Object.fromEntries(
      blocks
        .flatMap((block) => (block.kind === 'section' ? block.fields : []))
        .map((field) => [
          field.path,
          { value: settingsValues[plugin]?.[field.path] ?? field.default ?? null },
        ]),
    );
  }
  regions.forEach((region, index) => {
    const own = regionValues(region, index);
    const paths = ['owners', 'members', 'priority', 'parent', ...flags.map(({ path }) => path)];
    values[keyOf({ plugin: 'soulguard', page: 'regions', object: region.id })] = Object.fromEntries(
      paths.map((path) => [path, { value: own[path] ?? null }]),
    );
  });
  const order: Record<string, string[]> = Object.fromEntries(
    groups.map(({ value }) => [value, []]),
  );
  const items = itemRows.map(({ group, start, ...row }) => {
    order[group]?.push(row.id);
    values[keyOf({ plugin: 'shop', page: 'items', object: row.id })] = Object.fromEntries(
      Object.entries(start).map(([path, value]) => [path, { value }]),
    );
    return row;
  });
  values[keyOf({ plugin: 'shop', page: 'items' })] = { '@order': { value: order } };
  const now = Date.now();
  return {
    open: false,
    values,
    items,
    gone: [],
    log: [
      {
        id: 'c',
        at: now - 12 * MINUTE,
        text: 'Mia changed 3 prices in Shop',
        detail: 'Items, in the browser',
      },
      {
        id: 'b',
        at: now - 95 * MINUTE,
        text: 'Steve added Nova to the members of arena',
        detail: 'SoulGuard, Regions, by command',
      },
      {
        id: 'a',
        at: now - 26 * 60 * MINUTE,
        text: 'Alex changed “Blocks in one edit”',
        detail: 'SoulEdit, Settings, in the browser',
      },
    ],
  };
}

/** A game server in the browser. It keeps the contract of the real one, but its data are made up. */
export class MadeUpServer implements Connection {
  phase: Phase;
  code = '';
  /** Lines of the question that waits in the game. */
  asked: readonly string[] | undefined;
  readonly on = new Set<Situation>();
  nextSave: NextSave | undefined;

  readonly kept = {
    read: () => sessionStorage.getItem('soulpanel.draft.unsaved'),
    write: (text: string | null) => {
      if (text === null) sessionStorage.removeItem('soulpanel.draft.unsaved');
      else sessionStorage.setItem('soulpanel.draft.unsaved', text);
    },
  };

  #data: Data;
  #answer: ((yes: boolean) => void) | undefined;
  readonly #ears = new Set<(news: News) => void>();
  readonly #watchers = new Set<() => void>();
  #revision = 0;

  constructor() {
    const kept = sessionStorage.getItem(STORE);
    this.#data = kept ? (JSON.parse(kept) as Data) : fresh();
    if (!this.#data.open) this.#newCode();
    this.phase = this.#data.open ? { phase: 'open' } : { phase: 'code', code: this.code };
  }

  // ---- For the switch of the draft

  /** Goes up whenever something the switch shows is different. */
  revision = () => this.#revision;

  watch = (watcher: () => void) => {
    this.#watchers.add(watcher);
    return () => this.#watchers.delete(watcher);
  };

  #touch(): void {
    this.#revision++;
    for (const watcher of this.#watchers) watcher();
  }

  #newCode(): void {
    this.code = String(100_000 + Math.floor(Math.random() * 900_000));
  }

  typeCode(): void {
    this.#data = { ...this.#data, open: true };
    this.#keep();
    this.#phase({ phase: 'open' });
  }

  /** Back to the link, with all data as at the first start. */
  restart(): void {
    this.answer(false);
    this.on.clear();
    this.nextSave = undefined;
    this.#data = fresh();
    this.#keep();
    this.#newCode();
    location.hash = '#/';
    this.#tell({ kind: 'online', online: true });
    this.#phase({ phase: 'code', code: this.code });
  }

  #phase(phase: Phase): void {
    this.phase = phase;
    if (phase.phase !== 'open') this.#data.open = false;
    this.#keep();
    this.#tell({ kind: 'phase', phase });
    this.#touch();
  }

  refuseCode(): void {
    this.#phase({ phase: 'link-over', reason: 'refused' });
  }

  expire(): void {
    this.#phase({ phase: 'link-over', reason: 'expired' });
  }

  endFromGame(reason: 'game' | 'idle'): void {
    this.answer(false);
    this.#phase({ phase: 'ended', reason });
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
    if (situation === 'offline') this.#tell({ kind: 'online', online: !on });
    else if (situation !== 'slow') this.#tell({ kind: 'pages' });
    this.#touch();
  }

  setNextSave(next: NextSave | undefined): void {
    this.nextSave = next;
    this.#touch();
  }

  /** Somebody else changes something while the page is open. */
  changeFromOutside(place: Place, values: Readonly<Record<string, Value>>, name: string): void {
    const by = { name, how: 'by command', at: Date.now() };
    for (const [path, value] of Object.entries(values)) this.#write(place, path, { value, by });
    this.#log(
      name,
      `${place.object?.split('/').at(-1) ?? 'Settings'}: ${Object.keys(values).join(', ')}`,
      'by command',
    );
    this.#keep();
    this.#tellChanged(place, Object.keys(values));
  }

  // ---- The contract

  listen(hear: (news: News) => void): () => void {
    this.#ears.add(hear);
    return () => this.#ears.delete(hear);
  }

  #tell(news: News): void {
    for (const hear of this.#ears) hear(news);
  }

  #tellChanged(place: Place, paths: readonly string[]): void {
    const all = this.#values(place);
    this.#tell({
      kind: 'changed',
      place,
      values: Object.fromEntries(paths.flatMap((path) => (all[path] ? [[path, all[path]]] : []))),
    });
  }

  #keep(): void {
    sessionStorage.setItem(STORE, JSON.stringify(this.#data));
  }

  #log(name: string, what: string, how: string): void {
    const at = Date.now();
    const entry = {
      id: `${at}-${this.#data.log.length}`,
      at,
      text: `${name} changed ${what}`,
      detail: how,
    };
    this.#data.log = [entry, ...this.#data.log].slice(0, 8);
  }

  /** What every question goes through. */
  async #way(plugin?: string, signal?: AbortSignal): Promise<void> {
    await wait(this.on.has('slow') ? 2500 : 140);
    signal?.throwIfAborted();
    if (this.on.has('offline')) throw new NoAnswer('There is no connection to your server.');
    if (plugin === 'shop' && this.on.has('silent')) {
      await wait(900);
      throw new NoAnswer('Shop has not answered within 5 seconds. Other plugins are not affected.');
    }
  }

  #regions() {
    return regions.filter(({ id }) => !this.#data.gone.includes(id));
  }

  async start(): Promise<Start> {
    await this.#way();
    const plugins: PluginInfo[] = [
      {
        id: 'souledit',
        title: 'SoulEdit',
        version: '1.4.0',
        help: 'Building with commands',
        pages: [{ id: 'settings', title: 'Settings' }],
      },
      {
        id: 'soulguard',
        title: 'SoulGuard',
        version: '1.1.2',
        help: 'Protected regions',
        pages: [
          { id: 'regions', title: 'Regions', count: this.#regions().length },
          { id: 'settings', title: 'Settings' },
        ],
      },
      {
        id: 'shop',
        title: 'Shop',
        version: '3.0.1',
        help: 'Buying and selling items',
        pages: [
          {
            id: 'items',
            title: 'Items',
            count: this.on.has('empty') ? 0 : this.#data.items.length,
          },
          { id: 'settings', title: 'Settings' },
        ],
      },
      ...(this.on.has('many') ? many : []),
    ];
    const waiting = Object.entries(SETTINGS).flatMap(([plugin, page]) =>
      fieldsOf(page).flatMap((field) => {
        const place = { plugin, page: 'settings' };
        const kept = this.#data.values[keyOf(place)]?.[field.path];
        if (kept?.live === undefined) return [];
        return [
          {
            text: `${field.title}: ${show(field, kept.live)} → ${show(field, kept.value)}`,
            place,
            path: field.path,
          },
        ];
      }),
    );
    return {
      server: 'play.example.net',
      person: 'Alex',
      role: this.on.has('look') ? 'May look' : 'Admin',
      plugins,
      waiting,
      log: this.#data.log.map(({ id, at, text, detail }) => ({ id, time: ago(at), text, detail })),
    };
  }

  #values(place: Place): Values {
    return Object.fromEntries(
      Object.entries(this.#data.values[keyOf(place)] ?? {}).map(([path, { value, live, by }]) => {
        const shown = path === 'payments.token' && value !== null ? 'set' : value;
        const stamped: Stamped = {
          value: shown,
          version: versionOf(value),
          ...(live !== undefined && { stored: live }),
          ...(by && { by: { name: by.name, how: by.how, time: ago(by.at) } }),
        };
        return [path, stamped];
      }),
    );
  }

  #lock(description: PageDescription, plugin: string, page: string): PageDescription {
    if (!this.on.has('look')) return description;
    const missing = `soulpanel.edit.${plugin}.${page}`;
    return {
      ...description,
      blocks: description.blocks.map((block) =>
        block.kind === 'section'
          ? { ...block, fields: block.fields.map((field) => ({ ...field, missing })) }
          : block,
      ),
    };
  }

  async page(place: Place): Promise<PageAnswer> {
    await this.#way(place.plugin);
    const { plugin, page, object } = place;
    const can = this.on.has('look') ? [] : (['edit', 'make', 'remove'] as const);
    const settings = SETTINGS[plugin];
    if (page === 'settings' && settings) {
      return { description: this.#lock(settings, plugin, page), values: this.#values(place), can };
    }
    if (plugin === 'soulguard' && page === 'regions') {
      const all = this.#regions();
      if (object === undefined) return { description: regionList, values: {}, can };
      const region = all.find(({ id }) => id === object);
      if (region) {
        const missing = this.on.has('look') ? 'soulpanel.edit.soulguard.regions' : undefined;
        return { description: regionPage(region, all, missing), values: this.#values(place), can };
      }
    }
    if (plugin === 'shop' && page === 'items') {
      const empty = this.on.has('empty');
      const rows = empty ? [] : this.#data.items;
      return {
        description: {
          title: 'Items',
          help: 'What the shop buys and sells, in the order players see in its menu.',
          blocks: [
            {
              kind: 'ordered-table',
              id: 'items',
              noun: { one: 'item', many: 'items' },
              order: { kind: 'order', path: '@order', title: 'Order', groups },
              groups,
              groupTitle: 'Categories',
              fields: itemFields,
              known: knownItems.filter(({ value }) => !rows.some(({ id }) => id === value)),
              rows: rows.map((row) => ({
                ...row,
                values: this.#values({ ...place, object: row.id }),
              })),
            },
          ],
        },
        values: empty
          ? {
              '@order': {
                value: Object.fromEntries(groups.map(({ value }) => [value, []])),
                version: 'empty',
              },
            }
          : this.#values(place),
        can,
      };
    }
    if (many.some(({ id }) => id === plugin)) {
      return {
        description: {
          title: words(page),
          help: 'This plugin only fills the menu, to show how it looks with many plugins.',
          blocks: [],
        },
        values: {},
        can,
      };
    }
    throw new NoAnswer('This page does not exist, or you may not see it.');
  }

  async list({ plugin }: Place, query: Query, signal: AbortSignal): Promise<Rows> {
    await this.#way(plugin, signal);
    const all = this.#regions().map((region): Row & { cells: Record<string, string | number> } => {
      const values =
        this.#data.values[keyOf({ plugin: 'soulguard', page: 'regions', object: region.id })] ?? {};
      const set = flags.filter(({ path }) => (values[path]?.value ?? null) !== null).length;
      const width = region.to[0] - region.from[0] + 1;
      const depth = region.to[2] - region.from[2] + 1;
      return {
        id: region.id,
        title: region.name,
        cells: {
          name: region.name,
          world: region.world,
          priority: Number(values.priority?.value ?? 0),
          owners: show({ kind: 'people', path: '', title: '' }, values.owners?.value ?? []),
          size: `${width} × ${depth}`,
          flags: set,
        },
      };
    });
    const search = query.search.trim().toLowerCase();
    const found = all.filter(
      ({ title, cells }) =>
        (title.toLowerCase().includes(search) ||
          String(cells.owners).toLowerCase().includes(search)) &&
        Object.entries(query.where).every(([path, value]) => !value || cells[path] === value),
    );
    const { sort, descending } = query;
    if (sort) {
      found.sort((a, b) => {
        const [x = '', y = ''] = [a.cells[sort], b.cells[sort]];
        const order =
          typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x).localeCompare(String(y));
        return descending ? -order : order;
      });
    }
    const first = (query.page - 1) * query.size;
    return { rows: found.slice(first, first + query.size), total: found.length, all: all.length };
  }

  async people(text: string, signal: AbortSignal): Promise<readonly Option[]> {
    await this.#way(undefined, signal);
    const search = text.toLowerCase();
    return people.filter(({ label }) => label.toLowerCase().includes(search));
  }

  async find(): Promise<readonly Hit[]> {
    await this.#way();
    const { plugins } = await this.start();
    return plugins.flatMap(({ id: plugin, title, pages }) =>
      pages.flatMap(({ id: page, title: name }): Hit[] => {
        const place = { plugin, page };
        const settings = page === 'settings' ? SETTINGS[plugin] : undefined;
        return [
          { place, title: name, group: title },
          ...(settings ? fieldsOf(settings) : []).map((field) => ({
            place,
            path: field.path,
            title: field.title,
            ...(field.help && { help: field.help }),
            group: title,
          })),
        ];
      }),
    );
  }

  async remove(place: Place): Promise<void> {
    await this.#way(place.plugin);
    if (!place.object) return;
    this.#data.gone.push(place.object);
    this.#log(
      'You',
      `${place.object.split('/').at(-1) ?? ''}: deleted`,
      'SoulGuard, Regions, in the browser',
    );
    this.#keep();
    this.#tell({ kind: 'gone', place });
  }

  /** Somebody deletes an object while its page is open. */
  removeFromOutside(place: Place): void {
    if (place.object) this.#data.gone.push(place.object);
    this.#keep();
    this.#tell({ kind: 'gone', place });
  }

  end(): void {
    this.#phase({ phase: 'ended', reason: 'here' });
  }

  #write(place: Place, path: string, kept: Kept): void {
    (this.#data.values[keyOf(place)] ??= {})[path] = kept;
  }

  #field({ place, path }: Change): Field | undefined {
    if (place.plugin === 'shop' && place.page === 'items') {
      return itemFields.find((field) => field.path === path);
    }
    if (place.page === 'regions') return flags.find((field) => field.path === path);
    const settings = SETTINGS[place.plugin];
    return settings && fieldsOf(settings).find((field) => field.path === path);
  }

  async save(
    changes: readonly Change[],
    tell: (step: SaveStep) => void,
  ): Promise<readonly SaveResult[]> {
    const next = this.nextSave;
    this.setNextSave(undefined);
    await this.#way();
    if (next === 'slow') await wait(4000);

    const byPlugin = Map.groupBy(changes, ({ place }) => place.plugin);
    const checked = [...byPlugin].map(([plugin, list]) => ({
      plugin,
      list,
      no: this.#check(list),
    }));
    if (checked.some(({ no }) => no)) {
      // One refuses before anything has happened: nothing is sent to any of them.
      return checked.map(
        ({ plugin, no }): SaveResult =>
          no ?? { plugin, result: 'refused', text: 'Not sent, because of the other plugin.' },
      );
    }

    const power = changes.filter((change) => this.#field(change)?.mark === 'power');
    if (power.length) {
      tell({ step: 'asked' });
      const yes = await new Promise<boolean>((done) => {
        this.#answer = done;
        this.asked = power.map((change) => this.#question(change));
        this.#touch();
      });
      if (!yes) {
        const at = Object.fromEntries(power.map(({ key }) => [key, 'You refused it in the game.']));
        return checked.map(({ plugin }) => ({
          plugin,
          result: 'refused',
          text: 'You refused it in the game.',
          at,
        }));
      }
    }

    tell({ step: 'saving' });
    await wait(350);
    if (next === 'lost') {
      this.#tell({ kind: 'online', online: false });
      tell({ step: 'looking' });
      await wait(3500);
      this.#tell({ kind: 'online', online: true });
      await wait(700);
    }
    const results: SaveResult[] = [];
    for (const { plugin, list } of checked) {
      this.#apply(list);
      tell({ step: 'in-force', plugin });
      await wait(650);
      results.push(
        next === 'disk-full'
          ? {
              plugin,
              result: 'in-force',
              text: 'The disk of your server is full. The plugin goes on trying.',
            }
          : { plugin, result: 'saved' },
      );
    }
    return results;
  }

  #question(change: Change): string {
    const { place, path, was, value } = change;
    const field = this.#field(change);
    const where = place.object ? `region ${place.object.split('/').at(-1) ?? ''} · ` : '';
    const words = field ? `${show(field, was)} → ${show(field, value)}` : '';
    const title =
      { soulguard: 'SoulGuard', souledit: 'SoulEdit', shop: 'Shop' }[place.plugin] ?? place.plugin;
    return `${title} · ${where}${path}: ${words}`;
  }

  /** What only the plugin can judge, and versions. */
  #check(list: readonly Change[]): SaveResult | undefined {
    const plugin = list[0]?.place.plugin ?? '';
    for (const { place, path, version } of list) {
      const now = this.#data.values[keyOf(place)]?.[path];
      const merged = path === '@order' || path === 'owners' || path === 'members';
      if (now && !merged && versionOf(now.value) !== version) {
        this.#tellChanged(place, [path]);
        return { plugin, result: 'conflict', text: 'Somebody else has changed the same value.' };
      }
    }
    const at: Record<string, string> = {};
    for (const { key, path, value, place } of list) {
      if (path === 'wand.item' && typeof value === 'string' && !tools.test(value)) {
        at[key] = `This server has no item “${value}”.`;
      }
      if (path === 'parent' && typeof value === 'string') {
        const above = this.#data.values[keyOf({ ...place, object: value })]?.parent?.value;
        if (above === place.object) at[key] = 'That region already has this one as its parent.';
      }
    }
    const [text] = Object.values(at);
    return text ? { plugin, result: 'refused', text, at } : undefined;
  }

  #apply(list: readonly Change[]): void {
    const by = { name: 'You', how: 'in the browser', at: Date.now() };
    const places = new Map<string, { place: Place; paths: string[] }>();
    for (const change of list) {
      const { place, path, value, was } = change;
      const now = this.#data.values[keyOf(place)]?.[path];
      let wanted = value;
      if (path === '@removed' && place.object) {
        const { object } = place;
        this.#data.items = this.#data.items.filter(({ id }) => id !== object);
        this.#order((order) =>
          Object.fromEntries(
            Object.entries(order).map(([g, ids]) => [g, ids.filter((id) => id !== object)]),
          ),
        );
        continue;
      }
      if (path === '@new' && place.object) {
        const { title, group, ...values } = record(value);
        const id = place.object;
        this.#data.items.push({
          id,
          title: textOf(title),
          help: `minecraft:${id}`,
          colour: '#a7a7a7',
        });
        for (const [name, one] of Object.entries(values))
          this.#write(place, name, { value: one, by });
        this.#order((order) =>
          placeOf(order, id)
            ? order
            : { ...order, [textOf(group)]: [...(order[textOf(group)] ?? []), id] },
        );
        continue;
      }
      if (path === '@order') {
        const mine = arrangement(value);
        const present = arrangement(now?.value);
        const joined = rebase(arrangement(was), mine, present);
        // New objects stand where they were put.
        wanted = Object.fromEntries(
          Object.entries(joined).map(([group, ids]) => {
            const known = new Set(Object.values(joined).flat());
            const all = [...ids];
            (mine[group] ?? []).forEach((id, index) => {
              if (!known.has(id)) all.splice(index, 0, id);
            });
            return [group, all];
          }),
        );
      }
      if ((path === 'owners' || path === 'members') && now) {
        const old = texts(was);
        const mine = texts(value);
        wanted = [
          ...texts(now.value).filter((id) => mine.includes(id) || !old.includes(id)),
          ...mine.filter((id) => !old.includes(id) && !texts(now.value).includes(id)),
        ];
      }
      const field = this.#field(change);
      const live = field?.counts === 'restart' ? (now?.live ?? was) : undefined;
      this.#write(place, path, {
        value: wanted,
        by,
        ...(live !== undefined && !same(live, wanted) && { live }),
      });
      const key = keyOf(place);
      const entry = places.get(key) ?? { place, paths: [] };
      entry.paths.push(path);
      places.set(key, entry);
    }
    for (const { place, paths } of places.values()) this.#tellChanged(place, paths);
    const plugin = list[0]?.place.plugin ?? '';
    const title = { soulguard: 'SoulGuard', souledit: 'SoulEdit', shop: 'Shop' }[plugin] ?? plugin;
    this.#log(
      'You',
      `${list.length === 1 ? '1 value' : `${list.length} values`} in ${title}`,
      'In the browser',
    );
    this.#keep();
    if (list.some(({ path }) => path.startsWith('@'))) this.#tell({ kind: 'pages' });
  }

  #order(change: (order: Arrangement) => Arrangement): void {
    const place = { plugin: 'shop', page: 'items' };
    const now = this.#data.values[keyOf(place)]?.['@order'];
    this.#write(place, '@order', { value: change(arrangement(now?.value)) });
  }
}

const tools =
  /^minecraft:(wooden|stone|iron|golden|diamond|netherite)_(axe|hoe|shovel|pickaxe)$|^minecraft:(stick|blaze_rod|bone)$/;

function fieldsOf(page: PageDescription): readonly Field[] {
  return page.blocks.flatMap((block) => (block.kind === 'section' ? block.fields : []));
}

const regionList: PageDescription = {
  title: 'Regions',
  help: 'Protected places. New ones are made in the game: select two corners and type /rg define.',
  blocks: [
    {
      kind: 'table',
      id: 'regions',
      noun: { one: 'region', many: 'regions' },
      columns: [
        { path: 'name', title: 'Name', sort: true, phone: true },
        { path: 'world', title: 'World', sort: true },
        { path: 'owners', title: 'Owners' },
        { path: 'size', title: 'Size', numeric: true },
        { path: 'flags', title: 'Flags set', sort: true, numeric: true },
        { path: 'priority', title: 'Priority', sort: true, numeric: true },
      ],
      filters: [
        {
          path: 'world',
          field: {
            kind: 'choice',
            path: 'world',
            title: 'World',
            none: 'All worlds',
            options: ['world', 'world_nether', 'world_the_end', 'creative'].map((value) => ({
              value,
              label: value,
            })),
          },
        },
      ],
    },
  ],
};

const many: readonly PluginInfo[] = Array.from({ length: 40 }, (_, index) => {
  const kinds = [
    'Chat',
    'Homes',
    'Jobs',
    'Quests',
    'Votes',
    'Pets',
    'Kits',
    'Warps',
    'Mail',
    'Ranks',
  ];
  const kind = kinds[index % kinds.length] ?? 'Chat';
  const title = `${['Better', 'Simple', 'Ultra', 'My'][Math.floor(index / 10)] ?? ''}${kind}`;
  return {
    id: title.toLowerCase(),
    title,
    version: '1.0',
    help: 'Made up, to fill the menu',
    pages: [
      { id: 'settings', title: 'Settings' },
      { id: 'texts', title: 'Texts' },
      { id: 'list', title: kind, count: index * 7 },
    ],
  };
});
