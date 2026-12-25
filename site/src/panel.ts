import { createContext, use, useCallback, useSyncExternalStore } from 'react';
import { type Connection, NoAnswer } from './connection.ts';
import { moves, rebase, undoMove } from './order.ts';
import type {
  Arrangement,
  Change,
  Field,
  News,
  PageAnswer,
  Phase,
  Place,
  SaveResult,
  SaveStep,
  Stamped,
  Start,
  Value,
  Values,
} from './protocol.ts';
import { arrangement, keyOf, mistake, personName, same, show, texts } from './values.ts';

/** The path of an order, of a new object and of a removed one. */
export const ORDER = '@order';
export const NEW = '@new';
export const REMOVED = '@removed';

/** A change nobody has saved yet. It carries what it needs to be read without its page. */
export type Draft = {
  readonly place: Place;
  /** The page that brings the values of `place`. */
  readonly home: Place;
  /** Where it is, in words: "spawn", "Settings". */
  readonly where: string;
  readonly field: Field;
  readonly was: Value;
  readonly version: string;
  readonly value: Value;
  /** Why the owner did not take it. */
  readonly refused?: string;
};

export type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly answer: PageAnswer; readonly stale?: string }
  | { readonly state: 'gone' }
  | { readonly state: 'error'; readonly text: string };

export type Outcome = {
  readonly saved: readonly string[];
  readonly problems: readonly { readonly title: string; readonly text: string }[];
  /** In force, but not on the disk. */
  readonly waiting: readonly { readonly title: string; readonly text: string }[];
};

export type State = {
  readonly phase: Phase;
  readonly online: boolean;
  readonly start?: Start;
  readonly pages: Readonly<Record<string, Loaded>>;
  readonly values: Readonly<Record<string, Values>>;
  readonly drafts: ReadonlyMap<string, Draft>;
  readonly saving?: SaveStep;
  readonly outcome?: Outcome;
  /** A short message with a way back. */
  readonly toast?: { readonly id: number; readonly text: string; readonly undo?: () => void };
};

/** What stands between a draft and its save. */
export type Issue = 'conflict' | 'mistake' | 'refused' | 'locked' | 'gone';

/** One line of the summary. An order has one for each object that moves. */
export type Entry = {
  readonly key: string;
  readonly draft: Draft;
  readonly title: string;
  readonly was: string;
  readonly now: string;
  readonly issue?: Issue;
  /** The reason in words. */
  readonly text?: string;
  /** What the owner has now, if that is not what the change is based on. */
  readonly theirs?: Stamped;
  readonly undo: () => void;
};

export class Panel {
  readonly connection: Connection;
  #state: State;
  readonly #ears = new Set<() => void>();
  #toasts = 0;
  #entries: { state: State; list: readonly Entry[] } | undefined;

  constructor(connection: Connection) {
    this.connection = connection;
    this.#state = {
      phase: connection.phase,
      online: true,
      pages: {},
      values: {},
      drafts: readDrafts(connection.kept.read()),
    };
    connection.listen((news) => this.#hear(news));
    if (connection.phase.phase === 'open') void this.#open();
  }

  get state(): State {
    return this.#state;
  }

  subscribe = (ear: () => void): (() => void) => {
    this.#ears.add(ear);
    return () => this.#ears.delete(ear);
  };

  #set(part: Partial<State>): void {
    const drafts = this.#state.drafts;
    this.#state = { ...this.#state, ...part };
    if (this.#state.drafts !== drafts) this.connection.kept.write(writeDrafts(this.#state.drafts));
    for (const ear of this.#ears) ear();
  }

  // ---- What the game server says

  #hear(news: News): void {
    switch (news.kind) {
      case 'phase':
        this.#set({ phase: news.phase });
        if (news.phase.phase === 'open') void this.#open();
        if (news.phase.phase === 'code') {
          this.#set({
            start: undefined,
            pages: {},
            values: {},
            drafts: new Map(),
            saving: undefined,
          });
        }
        break;
      case 'online':
        this.#set({ online: news.online });
        if (news.online) void this.#refresh();
        break;
      case 'changed':
        this.#take(news.place, news.values);
        break;
      case 'gone':
        this.#set({ pages: { ...this.#state.pages, [keyOf(news.place)]: { state: 'gone' } } });
        break;
      case 'pages':
        void this.#refresh();
        break;
    }
  }

  async #open(): Promise<void> {
    try {
      this.#set({ start: await this.connection.start() });
    } catch {
      return; // The next "online" asks again.
    }
    // Unsaved changes from before a reload: their pages say whether they still fit.
    const homes = new Map([...this.#state.drafts.values()].map(({ home }) => [keyOf(home), home]));
    await Promise.all([...homes.values()].map((home) => this.load(home)));
  }

  async #refresh(): Promise<void> {
    await Promise.all([
      this.connection.start().then(
        (start) => this.#set({ start }),
        () => undefined,
      ),
      ...Object.entries(this.#state.pages).map(([key, page]) => {
        const [plugin = '', id = '', object = ''] = key.split('\n');
        if (page.state === 'gone') return undefined;
        return this.load({ plugin, page: id, ...(object && { object }) });
      }),
    ]);
  }

  /** Asks for a page and its values. What is known stays visible until the answer is there. */
  async load(place: Place): Promise<void> {
    const key = keyOf(place);
    const before = this.#state.pages[key];
    if (before?.state !== 'ready') this.#page(key, { state: 'loading' });
    try {
      const answer = await this.connection.page(place);
      this.#take(place, answer.values);
      for (const block of answer.description.blocks) {
        if (block.kind !== 'ordered-table') continue;
        for (const row of block.rows) {
          if (row.values) this.#take({ ...place, object: row.id }, row.values);
        }
      }
      this.#page(key, { state: 'ready', answer });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      const known = this.#state.pages[key];
      if (known?.state === 'ready') this.#page(key, { ...known, stale: error.message });
      else if (known?.state !== 'gone') this.#page(key, { state: 'error', text: error.message });
    }
  }

  #page(key: string, page: Loaded): void {
    this.#set({ pages: { ...this.#state.pages, [key]: page } });
  }

  /** New values. A draft that can be joined with them is; any other becomes a conflict. */
  #take(place: Place, values: Values): void {
    const key = keyOf(place);
    const known = { ...this.#state.values[key], ...values };
    const drafts = new Map(this.#state.drafts);
    for (const [path, now] of Object.entries(values)) {
      const draft = drafts.get(keyOf(place, path));
      if (!draft || draft.version === now.version) continue;
      const joined = join(draft, now.value);
      if (same(joined ?? draft.value, now.value)) drafts.delete(keyOf(place, path));
      else if (joined !== undefined) {
        drafts.set(keyOf(place, path), {
          ...draft,
          value: joined,
          was: now.value,
          version: now.version,
        });
      }
    }
    this.#set({
      values: { ...this.#state.values, [key]: known },
      ...(changed(this.#state.drafts, drafts) && { drafts }),
    });
  }

  // ---- What the person does

  /** Notes a change. One that leads back to the present value is none. */
  change(draft: Pick<Draft, 'place' | 'home' | 'where' | 'field' | 'value'>): void {
    const { place, field, value } = draft;
    const key = keyOf(place, field.path);
    const drafts = new Map(this.#state.drafts);
    const before = drafts.get(key);
    const now = this.#state.values[keyOf(place)]?.[field.path];
    const was = before?.was ?? now?.value ?? null;
    if (same(value, was) || (now && same(value, now.value))) drafts.delete(key);
    else drafts.set(key, { ...draft, was, version: before?.version ?? now?.version ?? '' });
    this.#set({ drafts, outcome: undefined });
  }

  /** Several changes at once, with one way back for all. */
  changeAll(list: readonly Parameters<Panel['change']>[0][], text: string): void {
    const drafts = this.#state.drafts;
    for (const draft of list) this.change(draft);
    this.toast(text, () => this.#set({ drafts }));
  }

  undo(key: string): void {
    const drafts = new Map(this.#state.drafts);
    const draft = drafts.get(key);
    drafts.delete(key);
    if (draft?.field.path === NEW) {
      // The order may already name the new object.
      for (const [other, { field, value, place }] of drafts) {
        if (field.path !== ORDER || place.plugin !== draft.place.plugin) continue;
        const id = draft.place.object;
        const rest = Object.entries(arrangement(value)).map(([group, ids]) => [
          group,
          ids.filter((one) => one !== id),
        ]);
        const order = Object.fromEntries(rest) as Arrangement;
        const change = drafts.get(other);
        if (change && !same(order, change.was)) drafts.set(other, { ...change, value: order });
        else drafts.delete(other);
      }
    }
    this.#set({ drafts, outcome: undefined });
  }

  /** The person has seen the present value and wants theirs all the same. */
  keepMine(key: string): void {
    const draft = this.#state.drafts.get(key);
    const now = draft && this.#state.values[keyOf(draft.place)]?.[draft.field.path];
    if (!draft || !now) return;
    const drafts = new Map(this.#state.drafts);
    drafts.set(key, { ...draft, was: now.value, version: now.version });
    this.#set({ drafts });
  }

  discard(): void {
    const { drafts } = this.#state;
    const { length } = this.entries();
    this.#set({ drafts: new Map(), outcome: undefined });
    this.toast(length === 1 ? 'Change discarded' : `${length} changes discarded`, () =>
      this.#set({ drafts }),
    );
  }

  toast(text: string, undo?: () => void): void {
    this.#set({ toast: { id: ++this.#toasts, text, ...(undo && { undo }) } });
  }

  dismissToast(): void {
    this.#set({ toast: undefined });
  }

  dismissOutcome(): void {
    this.#set({ outcome: undefined });
  }

  forget(place: Place): void {
    const prefix = keyOf(place);
    const drafts = new Map([...this.#state.drafts].filter(([key]) => !key.startsWith(prefix)));
    this.#set({ drafts });
  }

  // ---- Saving

  /** All changes in words, in the order of plugins and places. */
  entries(): readonly Entry[] {
    if (this.#entries?.state === this.#state) return this.#entries.list;
    const list = [...this.#state.drafts].flatMap(([key, draft]) => this.#entriesOf(key, draft));
    this.#entries = { state: this.#state, list };
    return list;
  }

  #entriesOf(key: string, draft: Draft): Entry[] {
    const { field, place, value, was } = draft;
    const now = this.#state.values[keyOf(place)]?.[field.path];
    const entry: Entry = {
      key,
      draft,
      title: field.title,
      was: show(field, was),
      now: show(field, value),
      undo: () => this.undo(key),
      ...this.#issue(draft, now),
    };
    switch (field.kind) {
      case 'order': {
        const before = arrangement(was);
        const groupName = (id: string) =>
          field.groups.find((group) => group.value === id)?.label ?? id;
        return moves(before, arrangement(value)).map(({ id, from, to }) => ({
          ...entry,
          key: `${key}\n${id}`,
          title: `Place of ${this.#rowTitle(draft.home, id)}`,
          was:
            from.group === to.group
              ? String(from.place)
              : `${groupName(from.group)}, ${from.place}`,
          now: from.group === to.group ? String(to.place) : `${groupName(to.group)}, ${to.place}`,
          undo: () => this.change({ ...draft, value: undoMove(before, arrangement(value), id) }),
        }));
      }
      case 'make':
        return [{ ...entry, title: draft.where, was: '', now: 'new' }];
      case 'remove':
        return [{ ...entry, title: draft.where, was: '', now: 'removed' }];
      case 'people': {
        const [old, wanted] = [texts(was), texts(value)];
        const added = wanted.filter((id) => !old.includes(id)).map(personName);
        const taken = old.filter((id) => !wanted.includes(id)).map(personName);
        return [
          {
            ...entry,
            was: '',
            now: [
              added.length && `add ${added.join(', ')}`,
              taken.length && `take away ${taken.join(', ')}`,
            ]
              .filter(Boolean)
              .join('; '),
          },
        ];
      }
      default:
        return [entry];
    }
  }

  #rowTitle(home: Place, id: string): string {
    const page = this.#state.pages[keyOf(home)];
    if (page?.state !== 'ready') return id;
    for (const block of page.answer.description.blocks) {
      if (block.kind !== 'ordered-table') continue;
      const row = block.rows.find((one) => one.id === id);
      if (row) return row.title;
    }
    return id;
  }

  #issue(draft: Draft, now: Stamped | undefined): Pick<Entry, 'issue' | 'text' | 'theirs'> {
    const { field, value, version, refused, home } = draft;
    const page = this.#state.pages[keyOf(home)];
    if (page?.state === 'gone') {
      return { issue: 'gone', text: `${draft.where} was deleted on the server.` };
    }
    if (page?.state === 'ready') {
      const missing = missingRight(page.answer, draft);
      if (missing) return { issue: 'locked', text: missing };
    }
    if (now && now.version !== version) {
      const { by } = now;
      const who = by ? `${by.name} changed it ${by.how}, ${by.time}.` : 'It was changed meanwhile.';
      return { issue: 'conflict', text: who, theirs: now };
    }
    const text = mistake(field, value);
    if (text) return { issue: 'mistake', text };
    return refused ? { issue: 'refused', text: refused } : {};
  }

  /** Saves everything that can be saved. What may not be changed any more stays as it is. */
  async save(): Promise<void> {
    if (this.#state.saving) return;
    const blocked = new Set(
      this.entries()
        .filter(({ issue }) => issue === 'locked' || issue === 'gone')
        .map(({ draft }) => draft),
    );
    const sent = [...this.#state.drafts].filter(([, draft]) => !blocked.has(draft));
    if (!sent.length) return;
    const changes: Change[] = sent.map(([key, { place, field, version, was, value }]) => ({
      key,
      place,
      path: field.path,
      version,
      was,
      value,
    }));
    this.#set({ saving: { step: 'checking' }, outcome: undefined });
    try {
      const results = await this.connection.save(changes, (saving) => this.#set({ saving }));
      this.#settle(new Map(sent), results);
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      this.#set({
        outcome: {
          saved: [],
          waiting: [],
          problems: [{ title: 'Not saved', text: error.message }],
        },
      });
    } finally {
      this.#set({ saving: undefined });
    }
  }

  #settle(sent: ReadonlyMap<string, Draft>, results: readonly SaveResult[]): void {
    const drafts = new Map(this.#state.drafts);
    const outcome = { saved: [], problems: [], waiting: [] } as {
      saved: string[];
      problems: { title: string; text: string }[];
      waiting: { title: string; text: string }[];
    };
    for (const { plugin, result, text = '', at = {} } of results) {
      const title = this.title(plugin);
      if (result === 'saved') outcome.saved.push(title);
      else if (result === 'in-force') outcome.waiting.push({ title, text });
      else outcome.problems.push({ title, text });
      for (const [key, draft] of sent) {
        const present = drafts.get(key);
        if (draft.place.plugin !== plugin || !present) continue;
        if (result === 'saved' || result === 'in-force') {
          // Somebody may have typed on while it was saved.
          if (same(present.value, draft.value)) drafts.delete(key);
          else drafts.set(key, { ...present, was: draft.value, version: this.#version(draft) });
        } else if (at[key]) drafts.set(key, { ...present, refused: at[key] });
      }
    }
    this.#set({ drafts, outcome });
    if (outcome.saved.length || outcome.waiting.length) {
      void this.connection.start().then(
        (start) => this.#set({ start }),
        () => undefined,
      );
    }
  }

  #version({ place, field, version }: Draft): string {
    return this.#state.values[keyOf(place)]?.[field.path]?.version ?? version;
  }

  title(plugin: string): string {
    return this.#state.start?.plugins.find(({ id }) => id === plugin)?.title ?? plugin;
  }
}

/** Joins a change with a new present value, where both can hold. */
function join({ field, was, value }: Draft, now: Value): Value | undefined {
  if (field.kind === 'order') return rebase(arrangement(was), arrangement(value), arrangement(now));
  if (field.kind !== 'people') return undefined;
  const [old, wanted, present] = [texts(was), texts(value), texts(now)];
  return [
    ...present.filter((id) => wanted.includes(id) || !old.includes(id)),
    ...wanted.filter((id) => !old.includes(id) && !present.includes(id)),
  ];
}

function missingRight({ description, can }: PageAnswer, { field }: Draft): string | undefined {
  const verb = { [NEW]: 'make', [REMOVED]: 'remove' }[field.path] ?? 'edit';
  const fields = [...description.blocks, ...(description.aside ?? [])].flatMap((block) =>
    'fields' in block ? block.fields : [],
  );
  const missing = fields.find(({ path }) => path === field.path)?.missing;
  if (missing) return `You may not change this any more. Missing right: ${missing}`;
  return can.some((one) => one === verb) ? undefined : 'You may not change this any more.';
}

function changed(a: ReadonlyMap<string, Draft>, b: ReadonlyMap<string, Draft>): boolean {
  return a.size !== b.size || [...a].some(([key, draft]) => b.get(key) !== draft);
}

function writeDrafts(drafts: ReadonlyMap<string, Draft>): string | null {
  const list = [...drafts].filter(([, { field }]) => field.kind !== 'secret');
  return list.length ? JSON.stringify(list) : null;
}

function readDrafts(text: string | null): ReadonlyMap<string, Draft> {
  if (text === null) return new Map();
  try {
    return new Map(JSON.parse(text) as [string, Draft][]);
  } catch {
    return new Map();
  }
}

export const PanelContext = createContext<Panel | null>(null);

export function usePanel(): Panel {
  const panel = use(PanelContext);
  if (!panel) throw new Error('No panel above this component');
  return panel;
}

/** A part of the state. `select` has to give the same object as long as nothing changed in it. */
export function usePart<T>(select: (state: State) => T): T {
  const panel = usePanel();
  return useSyncExternalStore(panel.subscribe, () => select(panel.state));
}

export function useEntries(): readonly Entry[] {
  const panel = usePanel();
  return useSyncExternalStore(
    panel.subscribe,
    useCallback(() => panel.entries(), [panel]),
  );
}
