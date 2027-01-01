import { createContext, use, useCallback, useSyncExternalStore } from 'react';
import { blockKinds } from './blocks/register.ts';
import { forgetRow, without } from './blocks/seen-rows.ts';
import { Following, type Followed } from './following.ts';
import { arranged, type ByHand, changesFor, placeWords } from './by-hand.ts';
import { type Connection, NoAnswer } from './connection.ts';
import {
  type Draft,
  type Drafts,
  type Form,
  type Forms,
  orderOf,
  readDrafts,
  readForms,
  writeDrafts,
} from './drafts.ts';
import { isOrder, NEW, REMOVED } from './fields/objects.ts';
import { kindOf, mistake, showOwn } from './fields/register.ts';
import { sayUnadded, type Unadded } from './fields/unadded.tsx';
import { moves, undoMove } from './order.ts';
import {
  type Condition,
  type Arrangement,
  type Done,
  type Field,
  isField,
  NOT_THERE,
  type Item,
  type LogEntry,
  type Names,
  type News,
  type PageAnswer,
  type Phase,
  type Place,
  type Pressed,
  type Row,
  type SaveResult,
  type SaveStep,
  type Stamped,
  type Start,
  type Value,
  type Values,
  type Verb,
  UNKNOWN,
  type Work,
} from './protocol.ts';
import type { Fields } from './wire/news.ts';
import { flag, given, maps } from './read/parts.ts';
import { ago, arrangement, keyOf, nameOf, record, same } from './values.ts';
import { plural, t } from './text.ts';

export type { Draft } from './drafts.ts';

/** Pages nobody looks at are kept up to this number, for Back. */
const KEPT_PAGES = 20;
/** How often work is looked at while it goes on. */
const WORK_MS = 2000;
/** After the last letter in a field its plugin wants to hear about. */
const TELL_MS = 500;

export type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly answer: PageAnswer; readonly stale?: string }
  | { readonly state: 'gone' }
  | { readonly state: 'error'; readonly text: string };

/** `title` says what is so, `text` why. */
export type Outcome = {
  readonly saved: readonly string[];
  readonly problems: readonly { readonly title: string; readonly text: string }[];
  /** In force, but not on the disk. */
  readonly waiting: readonly { readonly title: string; readonly text: string }[];
  /** So many changes wait for somebody else. */
  readonly proposed: number;
};

export type State = {
  readonly phase: Phase;
  readonly online: boolean;
  readonly start?: Start;
  readonly log?: readonly LogEntry[];
  /** How many proposals this person can decide about. */
  readonly toDecide: number;
  readonly pages: Readonly<Record<string, Loaded>>;
  readonly values: Readonly<Record<string, Values>>;
  readonly drafts: Drafts;
  readonly forms: Forms;
  /** What values would be that follow from what is typed, by their place and path. */
  readonly followed: Readonly<Record<string, Followed>>;
  /** What goes on on the server, or was finished a moment ago. */
  readonly work: readonly Work[];
  /** Whether it was asked once what goes on and what waits for a decision. */
  readonly isLookedAt: boolean;
  /** Whether all of `drafts` survive a reload of the page. */
  readonly kept: boolean;
  readonly saving?: SaveStep;
  /** The object this person has asked to delete, until that is done. */
  readonly removing?: string;
  readonly outcome?: Outcome;
  /** A short message with a way back. */
  readonly toast?: { readonly id: number; readonly text: string; readonly undo?: () => void };
};

/** What stands between a draft and its save. */
export type Issue = 'conflict' | 'mistake' | 'unadded' | 'refused' | 'locked' | 'gone';

/** One line of the summary. An order has one for each object that moves. */
export type Entry = {
  readonly key: string;
  readonly draft: Draft;
  /** Where it is, in the language of now: the draft has the words of when it was typed. */
  readonly where: string;
  readonly title: string;
  readonly was: string;
  readonly now: string;
  readonly issue?: Issue;
  /** The reason in words. */
  readonly text?: string;
  /** What the owner has now, if that is not what the change is based on. */
  readonly theirs?: Stamped;
  /** The same in words, where the value alone says little. */
  readonly theirWords?: string;
  readonly undo: () => void;
};

/** What a button has changed may be heard of only after its answer. */
const ACTED_MS = 3000;

/** So long a page waits to ask again whose plugin was late: twice as long each time, up to the last. */
const AGAIN_MS = [1000, 30_000] as const;

export class Panel {
  readonly connection: Connection;
  readonly following = new Following(this, (followed) => this.#set({ followed }));
  #state: State;
  readonly #ears = new Set<() => void>();
  #toasts = 0;
  #entries: { state: State; all: readonly Entry[]; told: readonly Entry[] } | undefined;
  /** Pages somebody looks at, with how often they are drawn. */
  readonly #visits = new Map<string, { place: Place; count: number }>();
  /** Pages whose plugin was late and that are asked for again. */
  readonly #again = new Map<string, { timer: ReturnType<typeof setTimeout>; wait: number }>();
  /** The drafts this browser had kept are read once. */
  #restored = false;
  #writes = 0;
  /** What is on its way to the server, until its result is known. */
  #sent: Drafts = new Map();
  /** Those of whole objects, by their place. */
  readonly #versions = new Map<string, string>();
  /** Tables whose objects are put in order here, by their page. */
  readonly #byHand = new Map<string, ByHand>();

  constructor(connection: Connection) {
    this.connection = connection;
    this.#state = {
      phase: connection.phase,
      online: connection.online,
      pages: {},
      values: {},
      drafts: new Map(),
      forms: {},
      followed: {},
      work: [],
      isLookedAt: false,
      toDecide: 0,
      kept: true,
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

  #set(part: { readonly [K in keyof State]?: State[K] | undefined }): void {
    const { drafts, forms } = this.#state;
    this.#state = { ...this.#state, ...part };
    if (this.#state.drafts !== drafts || this.#state.forms !== forms) this.#keep();
    this.following.look();
    for (const ear of this.#ears) ear();
  }

  #keep(): void {
    // Before the old ones are read, writing would replace them.
    if (!this.#restored) return;
    const { drafts, forms } = this.#state;
    const all = Object.values(forms);
    const hasSecret =
      [...drafts.values()].some(({ field }) => kindOf(field)?.secret) ||
      all.some(({ hidden }) => Object.keys(hidden).length > 0);
    const write = ++this.#writes;
    this.#state = { ...this.#state, kept: drafts.size === 0 && !all.length };
    void this.connection.kept.write(writeDrafts(drafts, forms)).then((done) => {
      // Only the last one says how it is now.
      if (write === this.#writes && done && !hasSecret) this.#set({ kept: true });
    });
  }

  // ---- What the game server says

  #hear(news: News): void {
    switch (news.kind) {
      case 'phase':
        this.#set({ phase: news.phase, online: this.connection.online });
        if (news.phase.phase === 'open') void this.#open();
        break;
      case 'online':
        this.#set({ online: news.online });
        if (news.online) void this.#open();
        break;
      case 'changed':
        if (!this.#isLoaded(news.place)) break;
        this.#take(news.place, news.values);
        this.#seen(news.place, news.version);
        break;
      case 'rows':
        if (this.#isLoaded(news.place)) this.takeRows(news.place, news.rows);
        break;
      case 'gone':
        if (this.#isLoaded(news.place)) this.#page(news.place, { state: 'gone' });
        break;
      case 'people':
        if (news.of === 'proposals') void this.#countProposals();
        break;
      case 'pages':
        void this.#refresh();
        break;
    }
  }

  /** Whether its page or the one it stands in was asked for. Of others nothing is kept. */
  #isLoaded({ object: _, ...page }: Place): boolean {
    const { pages } = this.#state;
    const key = keyOf(page);
    return Object.keys(pages).some((one) => one.startsWith(key));
  }

  async #open(): Promise<void> {
    // Asked first, so that all of it is there with the start and the page is drawn once.
    const looked = this.#look(true);
    if (!(await this.#start())) return; // The next connection asks again.
    if (!this.#restored) {
      const kept = await this.connection.kept.read();
      this.#restored = true;
      // What was typed since then is newer.
      if (kept) {
        this.#set({
          drafts: new Map([...readDrafts(kept), ...this.#state.drafts]),
          forms: { ...readForms(kept), ...this.#state.forms },
        });
      }
    }
    await Promise.all([looked, this.#refresh(true)]);
  }

  /** What goes on, and what waits for a decision. */
  async #look(isEarly = false): Promise<void> {
    await Promise.all([this.loadWork(), this.#countProposals(isEarly)]);
    // Without a connection nothing was learned, and the next one asks again.
    if (!this.#state.isLookedAt && this.connection.online) this.#set({ isLookedAt: true });
  }

  async #start(): Promise<boolean> {
    try {
      this.#set({ start: await this.connection.start() });
      return true;
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      return false;
    }
  }

  /** The pages somebody looks at or has changed say again what they have; others when opened. */
  async #refresh(isOpening = false): Promise<void> {
    const homes = [...this.#state.drafts.values()].map(({ home }) => home);
    const places = [...[...this.#visits.values()].map(({ place }) => place), ...homes];
    const each = new Map(places.map((place) => [keyOf(place), place]));
    await Promise.all([
      !isOpening && this.#start(),
      !isOpening && this.#look(),
      this.#state.log && this.loadLog(),
      ...[...each.values()].map((place) => this.load(place)),
    ]);
  }

  async loadLog(): Promise<void> {
    let log = this.#state.log ?? [];
    try {
      if (this.connection.can.has('log-1')) log = await this.connection.log();
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
    }
    this.#set({ log });
  }

  /** Whether the plugin has something of its own beside pages, and this person may use it. */
  offers(ability: string, right: string): boolean {
    return this.connection.can.has(ability) && this.#state.start?.may.has(right) === true;
  }

  /** Early, the rights are not known yet. Whoever may decide nothing gets none to count. */
  async #countProposals(isEarly = false): Promise<void> {
    let toDecide = 0;
    if (
      isEarly ? this.connection.can.has('proposals-1') : this.offers('proposals-1', 'proposals')
    ) {
      try {
        const all = maps(await this.connection.ask({ ask: 'proposals' }), 'proposals');
        toDecide = all.filter((one) => !flag(one, 'own')).length;
      } catch (error) {
        if (!(error instanceof NoAnswer)) throw error;
        return;
      }
    }
    if (toDecide !== this.#state.toDecide) this.#set({ toDecide });
  }

  /** Loads a page and keeps it up to date until the function it gives is called. */
  visit(place: Place): () => void {
    const key = keyOf(place);
    const visit = this.#visits.get(key) ?? { place, count: 0 };
    visit.count++;
    this.#visits.set(key, visit);
    void this.load(place);
    return () => {
      if (--visit.count > 0) return;
      this.#visits.delete(key);
      if (this.#isHome(key)) return;
      this.connection.leave(place);
      this.#tidy();
    };
  }

  #isHome = (key: string): boolean =>
    [...this.#state.drafts.values()].some(({ home }) => keyOf(home) === key);

  #tidy(): void {
    const old = Object.keys(this.#state.pages).filter(
      (key) => !this.#visits.has(key) && !this.#isHome(key),
    );
    const drop = new Set(old.slice(0, -KEPT_PAGES));
    if (!drop.size) return;
    for (const key of drop) this.#byHand.delete(key);
    const pages = Object.fromEntries(
      Object.entries(this.#state.pages).filter(([key]) => !drop.has(key)),
    );
    // Rows belong to the page they stand in.
    const roots = Object.keys(pages).map((key) => key.split('\n').slice(0, 2).join('\n'));
    const values = Object.fromEntries(
      Object.entries(this.#state.values).filter(
        ([key]) => !drop.has(key) && roots.some((root) => key.startsWith(`${root}\n`)),
      ),
    );
    for (const key of this.#versions.keys()) {
      if (!Object.hasOwn(values, key)) this.#versions.delete(key);
    }
    this.#set({ pages, values });
  }

  /** Asks again after a while, as long as somebody looks at the page. */
  #loadAgain(place: Place): void {
    const key = keyOf(place);
    const before = this.#again.get(key);
    clearTimeout(before?.timer);
    const wait = Math.min(before ? before.wait * 2 : AGAIN_MS[0], AGAIN_MS[1]);
    const timer = setTimeout(() => {
      // The next connection asks for everything.
      if (this.#visits.has(key) && this.connection.online) void this.load(place, true);
      else this.#again.delete(key);
    }, wait);
    this.#again.set(key, { timer, wait });
  }

  /** Asks for a page and its values. What is known stays visible until the answer is there.
   * `isAgain`: nobody has asked for that, so what stands there stays as well. */
  async load(place: Place, isAgain = false): Promise<boolean> {
    const key = keyOf(place);
    const before = this.#state.pages[key]?.state;
    if (before !== 'ready' && before !== 'gone' && !isAgain) {
      this.#page(place, { state: 'loading' });
    }
    try {
      const answer = await this.connection.page(place);
      this.#fit(place, answer);
      this.#take(place, new Map([...this.#absent(place), ...answer.values]));
      for (const { rows } of answer.rows.values()) {
        this.takeRows(place, rows);
      }
      this.#seen(place, answer.version);
      this.#page(place, { state: 'ready', answer });
      clearTimeout(this.#again.get(key)?.timer);
      this.#again.delete(key);
      // Its plugin was late when the list of all was asked for.
      const info = this.#state.start?.plugins.find(({ id }) => id === place.plugin);
      if (info?.state !== undefined) void this.#start();
      return true;
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      const known = this.#state.pages[key];
      if (error.why === 'not-found' && place.object !== undefined) {
        this.#page(place, { state: 'gone' });
      } else if (known?.state === 'ready') {
        this.#page(place, { ...known, stale: error.message });
      } else if (known?.state !== 'gone') {
        this.#page(place, { state: 'error', text: error.message });
      }
      if (error.why === 'late') this.#loadAgain(place);
      return false;
    }
  }

  #page(place: Place, page: Loaded): void {
    // The one asked for last stands last.
    const { [keyOf(place)]: _, ...others } = this.#state.pages;
    this.#set({ pages: { ...others, [keyOf(place)]: page } });
  }

  /** The plugin may be another version than when something was typed: finds the fields again. */
  #fit(home: Place, answer: PageAnswer): void {
    const fields = fieldsOf(answer, home);
    const drafts = new Map<string, Draft>();
    for (const [key, draft] of this.#state.drafts) {
      const { path } = draft.field;
      if (keyOf(draft.home) !== keyOf(home) || path === NEW || path === REMOVED) {
        drafts.set(key, draft);
        continue;
      }
      // What was moved or changed in a table is described where one of its objects is.
      const isRow = draft.place.object !== home.object;
      const all = isRow ? new Map([...fields, ...fieldsOf(answer, draft.place)]) : fields;
      const field = all.get(path) ?? [...all.values()].find(({ was }) => was.includes(path));
      const { lost: _, ...rest } = draft;
      if (field === draft.field && draft.lost === undefined) drafts.set(key, draft);
      else if (field) drafts.set(keyOf(draft.place, field.path), { ...rest, field });
      else {
        const why = answer.page.gone.get(path);
        const lost = why
          ? t('This setting is no more: {why}', { why })
          : t('This setting is not offered any more.');
        drafts.set(key, draft.lost === lost ? draft : { ...draft, lost });
      }
    }
    const { drafts: before } = this.#state;
    if ([...drafts].some(([key, draft]) => before.get(key) !== draft)) this.#set({ drafts });
  }

  /** What is known or typed here. If an answer does not name it, it is not there any more. */
  #absent(place: Place): Values {
    const typed = [...this.#state.drafts.values()]
      .filter((draft) => keyOf(draft.place) === keyOf(place) && !draft.field.path.startsWith('@'))
      .map(({ field }) => field.path);
    const known = this.#state.values[keyOf(place)]?.keys() ?? [];
    const none: Stamped = { value: null, version: NOT_THERE };
    return new Map([...known, ...typed].map((path) => [path, none]));
  }

  /** Cells without a version only show something, such as names: they are no values of the object. */
  takeRows(place: Place, rows: readonly Row[]): void {
    for (const { id, cells, version } of rows) {
      const object = { ...place, object: id };
      const known = this.#state.values[keyOf(object)];
      // What is known already may say more, such as who has changed it.
      const isNews = ([path, { version: own }]: [string, Stamped]) =>
        own !== UNKNOWN && known?.get(path)?.version !== own;
      this.#take(object, new Map([...cells].filter(isNews)));
      this.#seen(object, version);
    }
  }

  #seen(place: Place, version: string | undefined): void {
    if (version !== undefined) this.#versions.set(keyOf(place), version);
  }

  /** The version of a whole object as it was shown. Without one the owner takes no removal. */
  readonly #versionOf = (place: Place): string => this.#versions.get(keyOf(place)) ?? NOT_THERE;

  /** New values. A draft that can be joined with them is; any other becomes a conflict. */
  #take(place: Place, values: Values): void {
    if (!values.size) return;
    const key = keyOf(place);
    const drafts = new Map(this.#state.drafts);
    let isChanged = false;
    for (const [path, now] of values) {
      const draft = drafts.get(keyOf(place, path));
      if (!draft || draft.version === now.version) continue;
      const kind = kindOf(draft.field);
      const joined = kind?.join?.(draft.was, draft.value, now.value);
      if (draft.unadded && !kind?.secret) {
        // Only what was not added is theirs, or all the rest is there already.
        const mine = joined ?? draft.value;
        if (same(mine, now.value) || same(draft.value, draft.was)) {
          const next = { ...draft, value: now.value, was: now.value, version: now.version };
          drafts.set(keyOf(place, path), next);
          isChanged = true;
          continue;
        }
      }
      // A password is never sent, so it cannot turn out to be the same.
      if (!kind?.secret && same(joined ?? draft.value, now.value)) {
        drafts.delete(keyOf(place, path));
      } else if (joined !== undefined) {
        const next = { ...draft, value: joined, was: now.value, version: now.version };
        drafts.set(keyOf(place, path), next);
      } else if (!kind?.secret && this.#isKnown(keyOf(place, path), draft, now.value)) {
        drafts.set(keyOf(place, path), { ...draft, was: now.value, version: now.version });
      } else continue;
      isChanged = true;
    }
    const known = new Map([...(this.#state.values[key] ?? []), ...values]);
    this.#set({
      values: { ...this.#state.values, [key]: known },
      ...(isChanged && { drafts }),
    });
    this.#compareWaiting(place, values);
  }

  /** The list of what waits for a restart is of the last start: a file edited by hand changes it too. */
  #compareWaiting(place: Place, values: Values): void {
    const { start } = this.#state;
    if (!start) return;
    const listed = new Set(start.waiting.map((one) => keyOf(one.place, one.path)));
    const isOther = ([path, { until, isUnclear }]: [string, Stamped]) =>
      (until !== undefined || isUnclear === true) !== listed.has(keyOf(place, path));
    if ([...values].some(isOther)) void this.#start();
  }

  /** The person has seen this value already, or has sent it: only its version is another one. */
  #isKnown(key: string, { was }: Draft, value: Value): boolean {
    const sent = this.#sent.get(key);
    return same(was, value) || (sent !== undefined && same(sent.value, value));
  }

  // ---- What the person does

  /** What a field has now, with what was typed. */
  valueOf(place: Place, path: string): Value {
    const draft = this.#state.drafts.get(keyOf(place, path));
    return draft ? draft.value : (this.#state.values[keyOf(place)]?.get(path)?.value ?? null);
  }

  /** Whether the other values of its page let something be seen. */
  isShown({ when }: Item, place: Place): boolean {
    return !when || holds(when, (path) => this.valueOf(place, path));
  }

  /** Notes a change. One that leads back to the present value is none. */
  change(
    change: Pick<
      Draft,
      'place' | 'home' | 'where' | 'field' | 'value' | 'names' | 'move' | 'unadded'
    >,
  ): void {
    this.#set({ drafts: this.#with(this.#state.drafts, change), outcome: undefined });
    if (flag(change.field.raw, 'tell') && this.connection.can.has('do-1')) this.#tell(change);
  }

  /** Keeps what was typed for a value and not added. The value stays as it is. */
  note(where: Pick<Draft, 'place' | 'home' | 'where' | 'field'>, unadded: Unadded): void {
    const value = this.valueOf(where.place, where.field.path);
    this.#set({
      drafts: this.#with(this.#state.drafts, { ...where, value, unadded }),
      outcome: undefined,
    });
  }

  readonly #telling = new Map<string, ReturnType<typeof setTimeout>>();

  /** The plugin wants to hear about this field, and may propose values for others. */
  #tell({
    place,
    home,
    where,
    field: { path },
  }: Pick<Draft, 'place' | 'home' | 'where' | 'field'>) {
    const key = keyOf(place, path);
    clearTimeout(this.#telling.get(key));
    const timer = setTimeout(() => {
      this.#telling.delete(key);
      const values = { [path]: this.valueOf(place, path) };
      this.connection
        .press(place, path, { values }, () => undefined)
        .then(
          (done) => done.kind === 'done' && this.propose({ place, home, where }, done.values),
          // It proposes nothing. The value itself is checked when it is saved.
          () => undefined,
        );
    }, TELL_MS);
    this.#telling.set(key, timer);
  }

  /** Values a plugin proposes become changes nobody has saved. Says how many there are. */
  propose({ place, home, where }: Pick<Draft, 'place' | 'home' | 'where'>, values: Fields): number {
    const page = this.#state.pages[keyOf(home)];
    if (page?.state !== 'ready') return 0;
    const fields = fieldsOf(page.answer, place);
    const changes = Object.entries(values).flatMap(([path, value]) => {
      const field = fields.get(path);
      return field && whyLocked(page.answer, field) === undefined
        ? [{ place, home, where, field, value }]
        : [];
    });
    this.changeAll(changes);
    return changes.length;
  }

  /** Until when changes of a plugin are taken as what somebody has just pressed a button for. */
  readonly #acted = new Map<string, number>();

  /** Whether what changes there now most likely comes from a button pressed here. */
  hasJustActed = ({ plugin }: Place): boolean => (this.#acted.get(plugin) ?? 0) > Date.now();

  /** Presses a button of a plugin. What it answers is shown there; long work is looked after here. */
  async press(
    place: Place,
    button: string,
    pressed: Pressed,
    tell: (step: SaveStep) => void,
  ): Promise<Done | NoAnswer> {
    this.#acted.set(place.plugin, Infinity);
    try {
      const done = await this.connection.press(place, button, pressed, tell);
      if (done.kind === 'work') await this.loadWork();
      return done;
    } catch (error) {
      if (error instanceof NoAnswer) return error;
      throw error;
    } finally {
      this.#acted.set(place.plugin, Date.now() + ACTED_MS);
    }
  }

  /**
   * Asks for values anew. Gives the reason if there are none. An answer nobody waits for any more is
   * older than the next one, and is thrown away.
   */
  async read(
    place: Place,
    paths: readonly string[],
    others: Fields | undefined,
    isWanted: () => boolean,
  ): Promise<string | undefined> {
    try {
      const values = await this.connection.read(place, paths, others);
      if (isWanted()) this.#take(place, values);
      return undefined;
    } catch (error) {
      if (error instanceof NoAnswer) return error.message;
      throw error;
    }
  }

  /** What was typed into a form that was not sent. `undefined`: it was, or nobody wants it. */
  fill(key: string, form: Form | undefined): void {
    const { [key]: _, ...others } = this.#state.forms;
    this.#set({ forms: form ? { ...others, [key]: form } : others });
  }

  // ---- Work that goes on

  #workTimer: ReturnType<typeof setTimeout> | undefined;

  async loadWork(): Promise<void> {
    if (!this.connection.can.has('do-1')) return;
    clearTimeout(this.#workTimer);
    const running = new Set(this.#state.work.filter(({ end }) => !end).map(({ id }) => id));
    try {
      const work = await this.connection.work();
      this.#set({ work });
      const over = work.find(({ id, end }) => end && running.has(id));
      if (over) {
        this.toast(
          over.end === 'done'
            ? t('Done: {title}', { title: over.title })
            : t('Not done: {title}', { title: over.title }),
        );
        void this.#refresh();
      }
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
    }
    if (!this.#state.work.some(({ end }) => !end) || !this.#state.online) return;
    clearTimeout(this.#workTimer);
    this.#workTimer = setTimeout(() => {
      if (!document.hidden) void this.loadWork();
      else {
        const again = () => void this.loadWork();
        document.addEventListener('visibilitychange', again, { once: true });
      }
    }, WORK_MS);
  }

  async stopWork(id: string): Promise<string | undefined> {
    try {
      await this.connection.stop(id);
    } catch (error) {
      if (error instanceof NoAnswer) return error.message;
      throw error;
    }
    await this.loadWork();
    return undefined;
  }

  #with(drafts: Drafts, change: Parameters<Panel['change']>[0]): Drafts {
    const { place, home, where, field, value, move } = change;
    const key = keyOf(place, field.path);
    const next = new Map(drafts);
    const before = next.get(key);
    const now = this.#state.values[keyOf(place)]?.get(field.path);
    const was = before?.was ?? now?.value ?? null;
    // While another value is on its way, going back to the one before is a change as well.
    const isBack = same(value, was) || (now !== undefined && same(value, now.value));
    const unadded = change.unadded ?? before?.unadded ?? {};
    const isUnadded = Object.keys(unadded).length > 0;
    if (isBack && !isUnadded && !this.#sent.has(key)) next.delete(key);
    else {
      const version = before?.version ?? now?.version ?? NOT_THERE;
      const names: Names = new Map([...(before?.names ?? []), ...(change.names ?? [])]);
      const isNamed = names.size > 0 && { names };
      next.set(key, {
        place,
        home,
        where,
        field,
        value,
        was,
        version,
        ...isNamed,
        ...(move && { move }),
        ...(isUnadded && { unadded }),
      });
    }
    return next;
  }

  /** Several changes at once, with one way back for all if there is something to say. */
  changeAll(list: readonly Parameters<Panel['change']>[0][], text?: string): void {
    const { drafts } = this.#state;
    const next = list.reduce((all, change) => this.#with(all, change), drafts);
    this.#set({ drafts: next, outcome: undefined });
    if (text !== undefined) this.toast(text, () => this.#set({ drafts }));
  }

  /** Changes that were made elsewhere, such as in a file, with one way back for all. */
  putIn(changes: Drafts, text: string): void {
    const { drafts } = this.#state;
    this.#set({ drafts: new Map([...drafts, ...changes]), outcome: undefined });
    this.toast(text, () => this.#set({ drafts }));
  }

  /** A table says what is in it, so that a single move can be undone from anywhere. */
  knows(list: ByHand): void {
    this.#byHand.set(keyOf(list.place), list);
  }

  /** Puts the objects of a table in another order. Gives the reason if that is not possible. */
  arrange(
    list: ByHand,
    next: Arrangement,
    ids: readonly string[],
    text?: string,
  ): string | undefined {
    this.knows(list);
    const changes = changesFor(list, this.#state, next, ids);
    if (typeof changes === 'string') return changes;
    this.changeAll(changes, text);
    return undefined;
  }

  /** The changes of one object that belong to the same move. */
  #moveOf(key: string): readonly string[] {
    const draft = this.#state.drafts.get(key);
    if (!draft?.move || draft.move.kind === 'shifted') return [key];
    const place = keyOf(draft.place);
    return [...this.#state.drafts].flatMap(([other, { place: at, move }]) =>
      move && move.kind !== 'shifted' && keyOf(at) === place ? [other] : [],
    );
  }

  /** Puts an object back where it was, and leaves the other moves. */
  #undoMove(key: string): void {
    const { drafts } = this.#state;
    const draft = drafts.get(key);
    if (!draft) return;
    const { home, place } = draft;
    const { object = '' } = place;
    const list = this.#byHand.get(keyOf(home));
    if (list?.rows.some(({ id }) => id === object)) {
      const { before, after } = arranged(list, this.#state);
      if (this.arrange(list, undoMove(before, after, object), []) === undefined) return;
    }
    const own = new Set(this.#moveOf(key));
    const others = [...drafts].filter(
      ([other, { move, home: at }]) => move && !own.has(other) && keyOf(at) === keyOf(home),
    );
    const isAlone = !others.some(([, { move }]) => move?.kind !== 'shifted');
    // Without the table nobody knows which numbers made room for which move.
    const isTangled = others.some(([, { move }]) => move?.kind === 'shifted');
    const gone = new Set([...own, ...(isTangled ? others.map(([other]) => other) : [])]);
    this.#set({
      drafts: new Map([...drafts].filter(([other]) => !gone.has(other))),
      outcome: undefined,
    });
    if (isTangled && !isAlone) {
      this.toast(t('All moves in this list are undone'), () => this.#set({ drafts }));
    }
  }

  undo(key: string): void {
    const sent = this.#sent.get(key);
    if (sent && !sent.move && !sent.field.path.startsWith('@') && !kindOf(sent.field)?.secret) {
      this.change({ ...sent, value: sent.was, unadded: {} });
      return;
    }
    const drafts = new Map(this.#state.drafts);
    const draft = drafts.get(key);
    for (const one of this.#moveOf(key)) drafts.delete(one);
    if (draft?.field.path === NEW) {
      // The order may already name the new object.
      const { object } = draft.place;
      for (const [other, change] of drafts) {
        if (!isOrder(change.field) || keyOf(change.home) !== keyOf(draft.home)) continue;
        const order = Object.fromEntries(
          Object.entries(arrangement(change.value)).map(([group, ids]) => [
            group,
            ids.filter((one) => one !== object),
          ]),
        );
        if (same(order, change.was)) drafts.delete(other);
        else drafts.set(other, { ...change, value: order });
      }
    }
    this.#set({ drafts, outcome: undefined });
  }

  /** The person has seen the present value and wants theirs all the same. */
  keepMine(key: string): void {
    const drafts = new Map(this.#state.drafts);
    for (const one of this.#moveOf(key)) {
      const draft = drafts.get(one);
      const now = draft && this.#state.values[keyOf(draft.place)]?.get(draft.field.path);
      if (now) drafts.set(one, { ...draft, was: now.value, version: now.version });
    }
    this.#set({ drafts });
  }

  discard(): void {
    const { drafts } = this.#state;
    const { length } = this.entries();
    this.#set({ drafts: new Map(), outcome: undefined });
    this.toast(plural(length, 'Change discarded', '{n} changes discarded'), () =>
      this.#set({ drafts }),
    );
  }

  /** Ends the session and removes everything from this browser, unsaved changes as well. */
  async forget(): Promise<void> {
    this.#writes++; // An older one that is still under way must not say that they are kept.
    this.#set({ kept: false });
    await this.connection.forget();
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

  // ---- Saving

  /**
   * All changes in words, in the order of plugins and places. An entry stays the same object as long
   * as nothing in it is different, so that only its row is drawn again.
   */
  entries(): readonly Entry[] {
    return this.#listed().told;
  }

  /** The change of one value, whatever else belongs to it. */
  entry(key: string): Entry | undefined {
    return this.#listed().all.find((entry) => entry.key === key);
  }

  /** How many objects of a plugin get another number only to make room for those that were moved. */
  shifted(plugin: string): number {
    const { all, told } = this.#listed();
    const seen = new Set(told.map(({ key }) => key));
    return all.filter(
      ({ key, draft: { place, move } }) =>
        move?.kind === 'shifted' && place.plugin === plugin && !seen.has(key),
    ).length;
  }

  #listed() {
    if (this.#entries?.state === this.#state) return this.#entries;
    const all = [...this.#state.drafts]
      // What the values of others hide is kept, but neither shown nor sent.
      .filter(([, { field, place, move }]) => move !== undefined || this.isShown(field, place))
      .flatMap(([key, draft]) => this.#entriesOf(key, draft));
    const known = this.#entries;
    this.#entries = {
      state: this.#state,
      all: steady(known?.all, all),
      told: steady(known?.told, this.#told(all)),
    };
    return this.#entries;
  }

  /** A move is one change for people, whatever values it needs. */
  #told(all: readonly Entry[]): readonly Entry[] {
    if (!all.some(({ draft }) => draft.move)) return all;
    const leads = new Map(
      all.flatMap((entry) =>
        entry.draft.move?.kind === 'moved' ? [[keyOf(entry.draft.place), entry]] : [],
      ),
    );
    const groups = new Map(
      all.flatMap((entry) =>
        entry.draft.move?.kind === 'group' ? [[keyOf(entry.draft.place), entry]] : [],
      ),
    );
    return all.flatMap((entry): Entry[] => {
      const { move, place, home } = entry.draft;
      if (move?.kind === 'shifted') return entry.issue ? [entry] : [];
      if (move?.kind === 'group') return leads.has(keyOf(place)) ? [] : [entry];
      if (move?.kind !== 'moved') return [entry];
      const { issue, text, theirs } = entry.issue ? entry : (groups.get(keyOf(place)) ?? entry);
      const list = this.#byHand.get(keyOf(home));
      const now = theirs && list && arranged(list, this.#state);
      return [
        {
          ...entry,
          title: t('Place'),
          was: move.was,
          now: move.now,
          ...(issue && { issue }),
          ...(text !== undefined && { text }),
          ...(theirs && {
            theirs,
            theirWords: now
              ? placeWords(list, now, now.before, place.object ?? '')
              : t('another place'),
          }),
        },
      ];
    });
  }

  #entriesOf(key: string, draft: Draft): Entry[] {
    const { field, place, value, was } = draft;
    const now = this.#state.values[keyOf(place)]?.get(field.path);
    const names: Names = new Map([...(now?.names ?? []), ...(draft.names ?? [])]);
    const kind = kindOf(field);
    const entry: Entry = {
      key,
      draft,
      where: this.#whereOf(draft),
      title: field.title,
      was: kind?.secret ? secretWas(now) : showOwn(field, was, now, names),
      now: showOwn(field, value, now, names),
      undo: () => (draft.move ? this.#undoMove(key) : this.undo(key)),
      ...this.#issue(draft, now),
    };
    if (isOrder(field)) {
      const before = arrangement(was);
      const groupName = (id: string) =>
        field.groups.find((group) => group.value === id)?.label ?? id;
      return moves(before, arrangement(value)).map(({ id, from, to }) => ({
        ...entry,
        key: `${key}\n${id}`,
        title: t('Place of {title}', { title: this.#rowTitle(draft.home, id) }),
        was:
          from.group === to.group ? String(from.place) : `${groupName(from.group)}, ${from.place}`,
        now: from.group === to.group ? String(to.place) : `${groupName(to.group)}, ${to.place}`,
        undo: () => this.change({ ...draft, value: undoMove(before, arrangement(value), id) }),
      }));
    }
    if (field.path === NEW || field.path === REMOVED) {
      return [{ ...entry, title: entry.where, was: '' }];
    }
    // Nothing else is changed, so there is no old and new: the reason says it all.
    if (draft.unadded && same(was, value)) return [{ ...entry, was: '', now: '' }];
    if (kind?.parts) {
      const { add, take } = kind.parts(was, value);
      const named = (list: readonly Value[]) =>
        list.map((one) => (typeof one === 'string' ? nameOf(one, names) : t('one'))).join(', ');
      const words = [
        add.length && t('add {names}', { names: named(add) }),
        take.length && t('take away {names}', { names: named(take) }),
      ];
      return [{ ...entry, was: '', now: words.filter(Boolean).join('; ') }];
    }
    return [entry];
  }

  #rowTitle(home: Place, id: string): string {
    const page = this.#state.pages[keyOf(home)];
    if (page?.state !== 'ready') return id;
    for (const { rows } of page.answer.rows.values()) {
      const row = rows.find((one) => one.id === id);
      if (row) return row.title;
    }
    return id;
  }

  #issue(draft: Draft, now: Stamped | undefined): Pick<Entry, 'issue' | 'text' | 'theirs'> {
    const { field, value, version, refused, lost, home } = draft;
    const page = this.#state.pages[keyOf(home)];
    if (page?.state === 'gone') {
      return {
        issue: 'gone',
        text: t('{where} was deleted on the server.', { where: this.#whereOf(draft) }),
      };
    }
    if (lost !== undefined) return { issue: 'gone', text: lost };
    if (page?.state === 'ready') {
      const missing = whyLocked(page.answer, field);
      if (missing) return { issue: 'locked', text: missing };
    }
    if (now && now.version !== version) {
      const { by } = now;
      const who = by
        ? by.at === undefined
          ? t('{name} changed it {how}.', { name: by.name, how: by.how }).replace(' .', '.')
          : t('{name} changed it {how}, {ago}.', {
              name: by.name,
              how: by.how,
              ago: ago(by.at),
            }).replace(' ,', ',')
        : t('It was changed meanwhile.');
      return { issue: 'conflict', text: who, theirs: now };
    }
    const text = this.#mistake(draft, value);
    if (text) return { issue: 'mistake', text };
    const open = sayUnadded(field, draft.unadded);
    if (open) return { issue: 'unadded', text: open };
    return refused ? { issue: 'refused', text: refused } : {};
  }

  /** A new object is right when each of its values is. */
  #mistake({ field, home }: Draft, value: Value): string | undefined {
    if (field.path !== NEW) return mistake(field, value);
    const page = this.#state.pages[keyOf(home)];
    if (page?.state !== 'ready') return undefined;
    const fields = fieldsOf(page.answer, home);
    for (const [path, one] of Object.entries(record(value))) {
      const cell = fields.get(path);
      const text = cell && mistake(cell, one);
      if (text) return `${cell.title}: ${text}`;
    }
    return undefined;
  }

  /** Whether a change is only proposed. */
  isProposal({ field, home }: Draft): boolean {
    const page = this.#state.pages[keyOf(home)];
    const verb = field.path === NEW ? 'make' : field.path === REMOVED ? 'remove' : undefined;
    if (!verb) return field.proposes;
    return page?.state === 'ready' && page.answer.proposes.has(verb);
  }

  /**
   * Saves everything that can be saved, and proposes what somebody else decides about, with a
   * reason. What may not be changed any more stays as it is.
   */
  async save(why = ''): Promise<void> {
    const sendable = new Set(
      this.#listed()
        .all.filter(({ issue, draft }) => issue !== 'locked' && issue !== 'gone' && !draft.unadded)
        .map(({ draft }) => draft),
    );
    const all = [...this.#state.drafts].filter(([, draft]) => sendable.has(draft));
    const direct = all.filter(([, draft]) => !this.isProposal(draft));
    const proposed = all.filter(([, draft]) => this.isProposal(draft));
    await this.#alone(async () => {
      await this.#deliver(new Map(direct), { ask: 'save' });
      if (!proposed.length) return;
      const { outcome: before } = this.#state;
      await this.#deliver(new Map(proposed), given({ ask: 'propose', why: why || undefined }));
      const { outcome: after } = this.#state;
      if (before && after) this.#set({ outcome: joined(before, after) });
    });
  }

  async #deliver(sent: Drafts, question: Fields): Promise<void> {
    if (!sent.size) return;
    this.#sent = sent;
    try {
      const { changes, keyFor } = orderOf(sent, this.#versionOf);
      const saved = await this.#send({ ...question, changes });
      if (saved?.isProposed) this.#proposed(sent);
      else if (saved) await this.#settle(sent, saved.results, keyFor);
    } finally {
      this.#sent = new Map();
      this.#dropUnchanged(sent);
    }
  }

  /** What was taken back while it was on its way is no change if it did not arrive. */
  #dropUnchanged(sent: Drafts): void {
    const drafts = [...this.#state.drafts];
    const left = drafts.filter(
      ([key, { was, value, unadded }]) =>
        !sent.has(key) || unadded !== undefined || !same(was, value),
    );
    if (left.length < drafts.length) this.#set({ drafts: new Map(left) });
  }

  /** Nothing has changed yet, so what was there is shown again. */
  #proposed(sent: Drafts): void {
    const drafts = new Map(this.#state.drafts);
    for (const [key, { value }] of sent) {
      const present = drafts.get(key);
      if (!present || !same(present.value, value)) continue;
      if (present.unadded) drafts.set(key, { ...present, value: present.was });
      else drafts.delete(key);
    }
    const outcome = { saved: [], problems: [], waiting: [], proposed: sent.size };
    this.#set({ drafts, outcome });
    if (this.#state.log) void this.loadLog();
  }

  #proposes(place: Place, verb: Verb): boolean {
    const page = this.#state.pages[keyOf(place)];
    return page?.state === 'ready' && page.answer.proposes.has(verb);
  }

  /** Deletes the object of a page at once, or proposes it. Gives the reason if neither was possible. */
  async remove(place: Place): Promise<{ problem?: string; isProposed?: boolean }> {
    const { plugin, page, object } = place;
    if (object === undefined) return {};
    const ask = this.#proposes(place, 'remove') ? 'propose' : 'save';
    const remove = this.#versionOf(place);
    this.#set({ removing: keyOf(place) });
    const saved = await this.#alone(() =>
      this.#send({ ask, changes: [{ plugin, page, object, remove }] }),
    );
    const [result] = saved?.results ?? [];
    const problem = this.#state.outcome?.problems[0]?.text;
    this.#set({ outcome: undefined, removing: undefined });
    if (saved?.isProposed) return { isProposed: true };
    if (!result) return { problem: problem ?? t('Your server did not answer.') };
    if (result.result !== 'saved' && result.result !== 'in-force') {
      void this.load(place);
      const changed = t('Somebody has just changed it. Look at it again first.');
      return { problem: result.text ?? changed };
    }
    const prefix = `${keyOf(place)}\n`;
    const drafts = [...this.#state.drafts].filter(([key]) => !key.startsWith(prefix));
    this.#set({ drafts: new Map(drafts) });
    this.#forgetRow(place);
    if (result.result === 'in-force') {
      const title = t('{title}: in force, but not on the disk yet.', { title: this.title(plugin) });
      const waiting = [{ title, text: result.text ?? '' }];
      this.#set({ outcome: { saved: [], problems: [], waiting, proposed: 0 } });
    }
    void this.#start();
    return {};
  }

  /** Its list shows it no longer, also before it was asked for again. */
  #forgetRow(place: Place): void {
    forgetRow(place);
    const { object, ...list } = place;
    const page = this.#state.pages[keyOf(list)];
    if (page?.state !== 'ready') return;
    const rows = new Map([...page.answer.rows].map(([id, all]) => [id, without(all, object)]));
    this.#page(list, { ...page, answer: { ...page.answer, rows } });
  }

  /** Makes an object at once, with the values that are known. Gives its name, or what is wrong. */
  async create(place: Place, object: string, values: Fields): Promise<Created> {
    const { plugin, page } = place;
    const ask = this.#proposes(place, 'make') ? 'propose' : 'save';
    const saved = await this.#alone(() =>
      this.#send({ ask, changes: [{ plugin, page, object, make: values }] }),
    );
    const [result] = saved?.results ?? [];
    const problem = this.#state.outcome?.problems[0]?.text;
    this.#set({ outcome: undefined });
    if (saved?.isProposed) return { isProposed: true };
    if (!result) return { problem: problem ?? t('Your server did not answer.'), at: new Map() };
    const { text = '', at } = result;
    if (result.result !== 'saved' && result.result !== 'in-force') {
      const wrong = at.flatMap(({ path, text: why }) =>
        path === undefined || why === undefined ? [] : [[path, why] as const],
      );
      return {
        problem: [text, at[0]?.text].find(Boolean) ?? t('The plugin did not take it.'),
        at: new Map(wrong),
      };
    }
    if (result.result === 'in-force') {
      const title = t('{title}: in force, but not on the disk yet.', { title: this.title(plugin) });
      const waiting = [{ title, text }];
      this.#set({ outcome: { saved: [], problems: [], waiting, proposed: 0 } });
    }
    void this.#start();
    return { object: result.made.get(0) ?? object };
  }

  /** Whatever changes values goes out alone, and is over once its result can be seen. */
  async #alone<T>(run: () => Promise<T>): Promise<T | undefined> {
    if (this.#state.saving) {
      const text = t('Something else is being saved right now. Try again when it is done.');
      this.#set({ outcome: failed(t('Not saved.'), text) });
      return undefined;
    }
    this.#set({ outcome: undefined });
    try {
      return await run();
    } catch (error) {
      const text = t('It is not certain whether this was saved. Look at the values again.');
      this.#set({ outcome: failed(t('Not certain.'), text) });
      throw error;
    } finally {
      this.#set({ saving: undefined });
    }
  }

  async #send(question: Fields) {
    this.#set({ saving: { step: 'checking' } });
    try {
      return await this.connection.send(question, (saving) => this.#set({ saving }));
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      // Whether it was saved is not known if the session has ended before the answer.
      const title = this.connection.phase.phase === 'ended' ? t('Not certain.') : t('Not saved.');
      this.#set({ outcome: failed(title, error.message) });
      return undefined;
    }
  }

  async #settle(
    sent: Drafts,
    told: readonly SaveResult[],
    keyFor: ReturnType<typeof orderOf>['keyFor'],
  ): Promise<void> {
    const outcome = { saved: [], problems: [], waiting: [], proposed: 0 } as {
      proposed: number;
      saved: string[];
      problems: { title: string; text: string }[];
      waiting: { title: string; text: string }[];
    };
    const done = new Set<string>();
    const refused = new Map<string, string>();
    const plugins = new Set([...sent.values()].map(({ place: { plugin } }) => plugin));
    for (const { plugin } of told) plugins.delete(plugin);
    // One that is not named has said nothing.
    const silent = [...plugins].map((plugin): SaveResult => ({
      plugin,
      result: 'unknown',
      made: new Map(),
      at: [],
    }));
    const results = [...told, ...silent];
    for (const { plugin, result, text = '', at } of results) {
      const title = this.title(plugin);
      if (result === 'saved') outcome.saved.push(title);
      else if (result === 'in-force') {
        outcome.waiting.push({
          title: t('{title}: in force, but not on the disk yet.', { title }),
          text,
        });
      } else {
        const known = {
          conflict: t('Somebody else has changed the same value.'),
          unknown: t('It is not certain whether this was saved. Look at the values again.'),
          refused: t('The plugin did not take it.'),
        }[result];
        outcome.problems.push({
          title:
            result === 'unknown'
              ? t('{title}: not certain.', { title })
              : t('{title}: not saved.', { title }),
          text: text || known,
        });
      }
      if (result === 'saved' || result === 'in-force') done.add(plugin);
      for (const { change, path, text: reason, now } of at) {
        const key = keyFor(change, path);
        const draft = key === undefined ? undefined : sent.get(key);
        if (key === undefined || !draft) continue;
        if (now) this.#take(draft.place, new Map([[draft.field.path, now]]));
        if (reason) refused.set(key, reason);
      }
    }

    // What was saved, and what is not certain, is looked at again, so that the truth is shown.
    const ask = new Map(
      [...sent.values()]
        .filter(({ place: { plugin } }) => {
          const result = results.find((one) => one.plugin === plugin)?.result;
          return done.has(plugin) || result === 'unknown';
        })
        .map(({ home }) => [keyOf(home), home]),
    );
    const loaded = new Set<string>();
    await Promise.all(
      [...ask].map(async ([key, home]) => (await this.load(home)) && loaded.add(key)),
    );

    // Somebody may have typed on while it was saved.
    const typed = new Set(
      [...sent]
        .filter(([key, { value }]) => {
          const present = this.#state.drafts.get(key);
          return present && (present.unadded !== undefined || !same(present.value, value));
        })
        .map(([key]) => key),
    );
    const drafts = new Map(this.#state.drafts);
    const values = { ...this.#state.values };
    for (const [key, draft] of sent) {
      const present = drafts.get(key);
      const { place, field } = draft;
      const reason = refused.get(key);
      if (reason && present) drafts.set(key, { ...present, refused: reason });
      if (!done.has(place.plugin)) continue;
      if (!loaded.has(keyOf(draft.home)) && !field.path.startsWith('@')) {
        // The connection is gone again: what was saved is what is there.
        const known = values[keyOf(place)] ?? new Map<string, Stamped>();
        const saved = { ...known.get(field.path), value: draft.value, version: UNKNOWN };
        values[keyOf(place)] = new Map([...known, [field.path, saved]]);
      }
      const shown = values[keyOf(place)]?.get(field.path);
      const isRow = keyOf(place) !== keyOf(draft.home) && !field.path.startsWith('@');
      if (isRow && loaded.has(keyOf(draft.home)) && !same(shown?.value ?? null, draft.value)) {
        // Only the first rows came with the page. The table asks for the others.
        const saved = { value: draft.value, version: shown?.version ?? UNKNOWN };
        values[keyOf(place)] = new Map([...(values[keyOf(place)] ?? []), [field.path, saved]]);
      }
      if (!present) continue;
      if (!typed.has(key)) drafts.delete(key);
      else if (!kindOf(field)?.join) {
        const now = values[keyOf(place)]?.get(field.path);
        const [was, version] = [now?.value ?? draft.value, now?.version ?? NOT_THERE];
        drafts.set(key, { ...present, was, version });
      }
    }
    this.#set({ drafts, values, outcome });
    if (done.size) {
      void this.#start();
      if (this.#state.log) void this.loadLog();
    }
  }

  titleOf(place: Place): string {
    return this.#pageTitle(place) ?? place.page;
  }

  #whereOf({ place, where }: Draft): string {
    return place.object === undefined ? (this.#pageTitle(place) ?? where) : where;
  }

  #pageTitle({ plugin, page }: Place): string | undefined {
    const pages = this.#state.start?.plugins.find(({ id }) => id === plugin)?.pages;
    return pages?.find(({ id }) => id === page)?.title;
  }

  title(plugin: string): string {
    return this.#state.start?.plugins.find(({ id }) => id === plugin)?.title ?? plugin;
  }
}

const failed = (title: string, text: string): Outcome => ({
  saved: [],
  problems: [{ title, text }],
  waiting: [],
  proposed: 0,
});

const joined = (a: Outcome, b: Outcome): Outcome => ({
  saved: [...a.saved, ...b.saved],
  problems: [...a.problems, ...b.problems],
  waiting: [...a.waiting, ...b.waiting],
  proposed: a.proposed + b.proposed,
});

export type Created =
  | { readonly object: string }
  | { readonly isProposed: true }
  | { readonly problem: string; readonly at: ReadonlyMap<string, string> };

/** Whether a condition is met by the values around it. */
export function holds(one: Condition, valueOf: (path: string) => Value): boolean {
  if ('field' in one) return one.is.some((value) => same(value, valueOf(one.field)));
  if ('all' in one) return one.all.every((part) => holds(part, valueOf));
  if ('any' in one) return one.any.some((part) => holds(part, valueOf));
  return !holds(one.not, valueOf);
}

/** The same objects as long as nothing in them is different. */
function steady(known: readonly Entry[] = [], next: readonly Entry[]): readonly Entry[] {
  const before = new Map(known.map((entry) => [entry.key, entry]));
  const all = next.map((entry) => {
    const old = before.get(entry.key);
    return old && isSame(old, entry) ? old : entry;
  });
  return known.length === all.length && all.every((entry, i) => entry === known[i]) ? known : all;
}

const isSame = (a: Entry, b: Entry): boolean =>
  a.draft === b.draft &&
  a.where === b.where &&
  a.title === b.title &&
  a.was === b.was &&
  a.now === b.now &&
  a.issue === b.issue &&
  a.text === b.text &&
  a.theirWords === b.theirWords &&
  a.theirs === b.theirs;

const known = new WeakMap<object, ReadonlyMap<string, Field>>();

/** All fields of a page, or of one object of it, by their path. */
export function fieldsOf(
  { page }: Pick<PageAnswer, 'page'>,
  { object }: Place,
): ReadonlyMap<string, Field> {
  const part = object === undefined ? page : (page.object ?? page);
  const before = known.get(part);
  if (before) return before;
  const all = new Map<string, Field>();
  const collect = (list: readonly Item[]) => {
    for (const item of list) {
      if (isField(item)) all.set(item.path, item);
      else collect(blockKinds.get(item.kind)?.items?.(item) ?? []);
    }
  };
  collect([...part.items, ...part.aside]);
  known.set(part, all);
  return all;
}

const secretWas = (now: Stamped | undefined): string =>
  now?.isUnclear ? t('not known') : (now?.value ?? null) === null ? t('not set') : t('set');

function whyLocked({ can }: PageAnswer, field: Field): string | undefined {
  if (field.missing)
    return t('You may not change this any more. Missing right: {missing}', {
      missing: field.missing,
    });
  if (field.mark === 'locked') {
    // Its owner may have said another way.
    return field.help === undefined
      ? t('This can only be changed in its file or in the game.')
      : t('This cannot be changed here.');
  }
  if (field.kind === 'unknown') return t('This needs a newer SoulPanel site.');
  const verb = field.path === NEW ? 'make' : field.path === REMOVED ? 'remove' : 'change';
  return can.has(verb) ? undefined : t('You may not change this any more.');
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

export function useEntry(key: string): Entry | undefined {
  const panel = usePanel();
  return useSyncExternalStore(
    panel.subscribe,
    useCallback(() => panel.entry(key), [panel, key]),
  );
}
