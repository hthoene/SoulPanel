import { type Connection, NoAnswer } from './connection.ts';
import { forgetKept, KeptStore } from './kept.ts';
import type {
  Done,
  News,
  Page,
  PageAnswer,
  Phase,
  Place,
  Pressed,
  Query,
  Rows,
  Saved,
  SaveStep,
  Start,
} from './protocol.ts';
import {
  readAllRows,
  readCan,
  readChoices,
  readDone,
  readFaults,
  readHits,
  readLog,
  readNames,
  readPlace,
  readRows,
  readSaved,
  readStart,
  readStep,
  readValues,
  readWork,
} from './read/answers.ts';
import { at, flag, given, isFields, isList, map, text } from './read/parts.ts';
import { forgetBrowser } from './wire/browser-key.ts';
import type { Bytes } from './wire/bytes.ts';
import { type Cbor, decode, encode } from './wire/cbor.ts';
import { Client, type Ear, type Heard, type Wire } from './wire/client.ts';
import type { Link } from './wire/link.ts';
import type { Details, Fields } from './wire/news.ts';
import { later, onSpeak, t } from './text.ts';

/** Longer than the game server waits for a plugin, so that its reason comes first. */
const ANSWER_MS = 12_000;
/** All settings of a plugin are asked for page by page. */
const SETTINGS_MS = 20_000;
const DRAFTS = 'drafts';
/** No session lasts longer. */
const SESSION_DAYS = 1;

/** Sentences for reasons, where the server gives none. */
const REASONS: Readonly<Record<string, string>> = {
  'not-found': later('This does not exist, or you may not see it.'),
  'no-answer': later('The plugin has not answered in time. Others are not affected.'),
  off: later('The plugin is switched off.'),
  busy: later('The plugin is busy. Try again in a moment.'),
  stopping: later('Your server is stopping.'),
  limit: later('That was too much at once. Try again in a few seconds.'),
};
const LOST = later('There is no connection to your server.');
const UNCERTAIN = later('It is not certain whether this was saved. Look at the values again.');
/** So long a server has to say that a session is over. */
const END_MS = 3000;

/** What this site can do. Whoever talks to it leaves out what is not named here. */
export const CAN = [
  'base-1',
  'find-1',
  'log-1',
  'ordered-table-1',
  'map-1',
  'proposals-1',
] as const;

type Question = {
  readonly done: (answer: Fields) => void;
  readonly failed: (error: NoAnswer) => void;
};

type Ended = (Phase & { phase: 'ended' })['reason'];

export type SessionSetup = {
  /** `null`: the page was opened without one. */
  readonly link: Link | null | 'damaged';
  /** By which this session knows the browser again. */
  readonly key: (link: Link) => Promise<CryptoKeyPair>;
  readonly details: Omit<Details, 'can'>;
  readonly connect: (ear: Ear) => Wire;
  /** The language plugins are asked for by now. Without it, the one of the greeting for ever. */
  readonly wished?: () => string;
  /** The session is over for good: the link is worth nothing any more, unless another tab goes on. */
  readonly over?: (reason: Ended) => void;
  /** The session is open. */
  readonly opened?: () => void;
  /** It was, before the page was loaded again. */
  readonly wasOpen?: boolean;
};

/** A session with a game server: asks questions, waits for answers and hears news. */
export class Session implements Connection {
  phase: Phase;
  can: ReadonlySet<string> = new Set();
  readonly #setup: SessionSetup;
  readonly #ears = new Set<(news: News) => void>();
  readonly #questions = new Map<number, Question>();
  readonly #steps = new Map<string, (step: SaveStep) => void>();
  /** Who waits for the connection to come back. */
  #waiting: (() => void)[] = [];
  #client: Client | undefined;
  #isOpen = false;
  #number = 0;
  /** Its room, for what is kept for this session alone. */
  #session = '';
  /** The language the game server was told, for texts of plugins. */
  #language = '';
  #store: KeptStore | undefined;
  /** Nothing is kept any more. */
  #isForgotten = false;
  isUnanswered = false;
  /** Descriptions that were read already, by plugin, page and language. */
  readonly #pages = new Map<string, { readonly hash: Cbor; readonly page: Page }>();

  constructor(setup: SessionSetup) {
    this.#setup = setup;
    const { link } = setup;
    if (link === null || link === 'damaged') {
      this.phase = { phase: 'no-link', damaged: link === 'damaged' };
      return;
    }
    this.phase = { phase: 'connecting', again: false };
    this.#session = link.room.join('.');
    this.#language = setup.details.language;
    onSpeak(() => this.#speak());
    const { key, details, connect, wasOpen = false } = setup;
    this.#client = new Client({
      link,
      key: key(link),
      details: { ...details, can: CAN },
      connect,
      wasOpen,
      hear: (heard) => this.#heard(heard),
    });
  }

  get online(): boolean {
    return this.#isOpen;
  }

  listen(hear: (news: News) => void): () => void {
    this.#ears.add(hear);
    return () => this.#ears.delete(hear);
  }

  #tell(news: News): void {
    for (const hear of this.#ears) hear(news);
  }

  #enter(phase: Phase): void {
    this.phase = phase;
    this.#tell({ kind: 'phase', phase });
  }

  // ---- What is heard

  #heard(heard: Heard): void {
    switch (heard.kind) {
      case 'code':
        this.#enter({ phase: 'code', code: heard.code });
        break;
      case 'open': {
        this.can = new Set(heard.can);
        this.#isOpen = true;
        this.#setup.opened?.();
        // Each greeting names the one the page was loaded with.
        this.#language = this.#setup.details.language;
        this.#speak();
        if (this.phase.phase === 'open') this.#tell({ kind: 'online', online: true });
        else this.#enter({ phase: 'open' });
        const waiting = this.#waiting;
        this.#waiting = [];
        for (const go of waiting) go();
        break;
      }
      case 'lost':
        this.#lose();
        if (this.phase.phase === 'open') this.#tell({ kind: 'online', online: false });
        else this.#enter({ phase: 'connecting', again: true });
        break;
      case 'end':
        this.#finish(heard.reason);
        break;
      case 'answer':
        this.#answered(heard.number, heard.body);
        break;
      case 'news':
        this.#news(heard.news);
        break;
      case 'refused':
        console.warn(heard.error.message);
        break;
    }
  }

  /** Tells the game server another language. It answers with the news that pages are different. */
  #speak(): void {
    const { wished } = this.#setup;
    const language = wished?.() ?? this.#language;
    if (!this.#isOpen || language === this.#language || !this.can.has('language-1')) return;
    this.#language = language;
    this.#say({ ask: 'language', language });
  }

  #lose(): void {
    this.#isOpen = false;
    const questions = [...this.#questions.values()];
    this.#questions.clear();
    for (const { failed } of questions) failed(new NoAnswer(t(LOST)));
  }

  #finish(reason: Ended): void {
    if (this.phase.phase === 'ended') return;
    this.isUnanswered = this.#steps.size > 0;
    this.#lose();
    this.#setup.over?.(reason);
    this.#enter({ phase: 'ended', reason });
    // Whoever still waits is told that nothing will come.
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const go of waiting) go();
  }

  #answered(number: number, body: Bytes): void {
    const question = this.#questions.get(number);
    if (!question) return; // Nobody waits any more.
    this.#questions.delete(number);
    let answer: Cbor;
    try {
      answer = decode(body);
    } catch {
      answer = null;
    }
    if (!isFields(answer)) {
      question.failed(new NoAnswer(t('Your server gave an answer this site does not understand.')));
      return;
    }
    const refused = at(answer, 'refused');
    if (refused === undefined) {
      question.done(answer);
      return;
    }
    const word = typeof refused === 'string' ? refused : '';
    const said =
      text(answer, 'text') ?? (Object.hasOwn(REASONS, word) ? t(REASONS[word] ?? '') : undefined);
    question.failed(
      new NoAnswer(
        said ?? t('Your server did not say why this is not possible.'),
        word === 'not-found'
          ? 'not-found'
          : word === 'no-answer' || word === 'busy'
            ? 'late'
            : 'other',
        readFaults(answer),
        answer,
      ),
    );
  }

  #news(news: Fields & { readonly news: string }): void {
    const place = readPlace(news);
    switch (news.news) {
      case 'changed':
        this.#tell({
          kind: 'changed',
          place,
          values: readValues(map(news, 'values')),
          ...given({ version: text(news, 'version') }),
        });
        break;
      case 'rows':
        this.#tell({ kind: 'rows', place, rows: readRows(news).rows, order: flag(news, 'order') });
        break;
      case 'gone':
        this.#tell({ kind: 'gone', place });
        break;
      case 'pages':
      case 'rights':
        this.#tell({ kind: 'pages' });
        break;
      case 'work': {
        const step = readStep(news);
        if (step) this.#steps.get(text(news, 'id') ?? '')?.(step);
        break;
      }
      case 'sessions':
      case 'guests':
      case 'proposals':
        this.#tell({ kind: 'people', of: news.news });
        break;
      // Others are of a newer version. The next question gets the truth.
    }
  }

  // ---- Questions

  #ask(
    question: Fields,
    { signal, limit = ANSWER_MS }: { signal?: AbortSignal; limit?: number } = {},
  ): Promise<Fields> {
    const client = this.#client;
    if (!client || !this.#isOpen) return Promise.reject(new NoAnswer(t(LOST)));
    const number = ++this.#number;
    return new Promise<Fields>((done, failed) => {
      const give = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', drop);
        this.#questions.delete(number);
      };
      const drop = () => {
        give();
        this.#say({ ask: 'drop', question: number });
        failed(new NoAnswer(t('Nobody waits for this any more.')));
      };
      const timer =
        limit === Infinity
          ? undefined
          : setTimeout(() => {
              give();
              failed(new NoAnswer(t('Your server has not answered in time.'), 'late'));
            }, limit);
      this.#questions.set(number, {
        done: (answer) => {
          give();
          done(answer);
        },
        failed: (error) => {
          give();
          failed(error);
        },
      });
      if (signal?.aborted) {
        drop();
        return;
      }
      signal?.addEventListener('abort', drop);
      client.ask(number, encode(question)).catch(() => {
        give();
        failed(new NoAnswer(t(LOST)));
      });
    });
  }

  /** Something that needs no answer. */
  #say(message: Fields): void {
    if (this.#isOpen) this.#client?.ask(++this.#number, encode(message)).catch(() => undefined);
  }

  async start(): Promise<Start> {
    const answer = await this.#ask({ ask: 'start' });
    const secret = at(answer, 'keep');
    if (!this.#store && !this.#isForgotten && secret instanceof Uint8Array) {
      const store = await KeptStore.open(secret.slice());
      if (this.#mustForget()) store.close();
      else this.#store = store;
    }
    return readStart(answer);
  }

  async log() {
    return readLog(await this.#ask({ ask: 'log', count: 8 }));
  }

  async page(place: Place): Promise<PageAnswer> {
    const { plugin, page: id } = place;
    const name = `page ${plugin} ${id} ${this.#language}`;
    // Of this session alone: which descriptions a browser has would tell servers that it is the same.
    const kept = `${this.#session} ${name}`;
    // It knows all kinds of fields and blocks, which the code can do without.
    const { readPage, TooMuch } = await import('./read/page.ts');
    let known = this.#pages.get(name);
    if (!known) {
      const found = await this.#store?.read(kept);
      const raw = found && map(found, 'page');
      const page = raw && tolerant(readPage, raw);
      if (found && page) known = { hash: at(found, 'hash') ?? null, page };
    }
    const answer = await this.#ask({
      ask: 'page',
      ...placeFields(place),
      ...(known && { have: known.hash }),
    });
    const raw = map(answer, 'description');
    let page = known?.page;
    if (raw) {
      try {
        page = readPage(raw);
      } catch (error) {
        if (!(error instanceof TooMuch)) throw error;
        throw new NoAnswer(t('The plugin describes more on this page than SoulPanel shows.'));
      }
      const hash = at(answer, 'hash') ?? null;
      known = { hash, page };
      void this.#store?.write(kept, { hash, page: raw }, SESSION_DAYS);
    }
    if (!page || !known) throw new NoAnswer(t('Your server did not say what is on this page.'));
    this.#pages.set(name, known);
    const head = map(answer, 'object') ?? answer;
    return {
      page,
      values: readValues(map(answer, 'values')),
      ...readCan(answer),
      rows: readAllRows(map(answer, 'rows')),
      head: given({ title: text(head, 'title'), help: text(head, 'help') }),
      ...given({ version: text(answer, 'version') }),
    };
  }

  leave(place: Place): void {
    this.#say({ ask: 'leave', ...placeFields(place) });
  }

  async list(place: Place, block: string, query: Query, signal: AbortSignal): Promise<Rows> {
    const { search, where, sort, page, size } = query;
    return readRows(
      await this.#ask(
        {
          ask: 'list',
          ...placeFields(place),
          block,
          from: (page - 1) * size,
          count: size,
          ...(search && { search }),
          ...(Object.keys(where).length > 0 && { where }),
          ...(sort.length > 0 && {
            sort: sort.map(({ path, down }) => ({ path, ...(down && { down }) })),
          }),
        },
        { signal },
      ),
    );
  }

  async options(place: Place, path: string, typed: string, signal: AbortSignal, others?: Fields) {
    const question = {
      ask: 'options',
      ...placeFields(place),
      path,
      text: typed,
      ...(others && this.can.has('with-1') && { with: others }),
    };
    return readChoices(await this.#ask(question, { signal }));
  }

  async names(of: string, typed: string, signal: AbortSignal) {
    return readNames(await this.#ask({ ask: 'names', of, text: typed }, { signal }));
  }

  async here(what: 'position' | 'selection') {
    const value = at(await this.#ask({ ask: 'here', what }), 'value');
    if (value === undefined || value === null) {
      throw new NoAnswer(t('Your server did not say where you are.'));
    }
    return value;
  }

  async find(typed: string, signal: AbortSignal) {
    return readHits(await this.#ask({ ask: 'find', text: typed }, { signal }));
  }

  async read(place: Place, paths: readonly string[], others?: Fields) {
    const question = { ask: 'read', ...placeFields(place), paths, ...(others && { with: others }) };
    return readValues(map(await this.#ask(question), 'values'));
  }

  ask(question: Fields, signal?: AbortSignal): Promise<Fields> {
    const limit = question.ask === 'settings' ? SETTINGS_MS : undefined;
    return this.#ask(question, given({ signal, limit }));
  }

  send(question: Fields, tell: (step: SaveStep) => void): Promise<Saved> {
    return this.#once(
      question,
      tell,
      later('It did not reach your server. Nothing was changed. Save again.'),
      later('The session ended before your server said whether this was saved.'),
    ).then((answer) => {
      if (isList(at(answer, 'plugins')) || at(answer, 'proposal') !== undefined) {
        return readSaved(answer);
      }
      throw new NoAnswer(t(UNCERTAIN));
    });
  }

  async press(
    place: Place,
    button: string,
    { values, step, agreed, file, objects }: Pressed,
    tell: (step: SaveStep) => void,
  ): Promise<Done> {
    const answer = await this.#once(
      {
        ask: 'do',
        ...placeFields(place),
        button,
        ...given({ values, step, file, objects, asked: agreed === true ? true : undefined }),
      },
      tell,
      later('It did not reach your server. Nothing was done. Try again.'),
      later('The session ended before your server said whether this was done.'),
    );
    const done = readDone(answer);
    if (!done) throw new NoAnswer(t(UNCERTAIN));
    if (done.kind !== 'done') return done;
    const { readItems } = await import('./read/page.ts');
    return { ...done, items: readItems(map(answer, 'done') ?? {}) };
  }

  async work() {
    return readWork(await this.#ask({ ask: 'orders' }));
  }

  async stop(id: string): Promise<void> {
    await this.#ask({ ask: 'cancel', order: id });
  }

  /**
   * Something that must not happen twice. It goes out once: if the connection breaks before the
   * answer, only its number is asked about. The game server knows what became of it, or that it
   * never came.
   */
  async #once(
    request: Fields,
    tell: (step: SaveStep) => void,
    lost: string,
    over: string,
  ): Promise<Fields> {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    if (!this.#isOpen) throw new NoAnswer(t(LOST));
    this.#steps.set(id, tell);
    try {
      let question: Fields = { ...request, id };
      for (;;) {
        try {
          // The question in the game may take its time, so there is no limit while connected.
          return await this.#ask(question, { limit: Infinity });
        } catch (error) {
          if (!(error instanceof NoAnswer)) throw error;
          if (question.ask === 'saved' && error.why === 'not-found') throw new NoAnswer(t(lost));
          // An answer, and not a lost connection.
          if (this.#hears()) throw error;
          tell({ step: 'looking' });
          await this.#untilOpen(over);
          question = { ask: 'saved', id };
        }
      }
    } finally {
      this.#steps.delete(id);
    }
  }

  /** Asked anew after waiting, which the types cannot know. */
  readonly #hears = (): boolean => this.#isOpen;
  readonly #mustForget = (): boolean => this.#isForgotten;

  async #untilOpen(over: string): Promise<void> {
    if (this.phase.phase !== 'ended' && !this.#isOpen) {
      await new Promise<void>((done) => this.#waiting.push(done));
    }
    // It may have ended meanwhile.
    if (!this.#hears()) {
      throw new NoAnswer(t(over));
    }
  }

  end(): void {
    const leave = () => {
      this.#client?.close();
      this.#finish('unconfirmed');
    };
    // The game server answers with the end. Without a connection it cannot, and nobody waits.
    if (!this.#isOpen) {
      leave();
      return;
    }
    this.#say({ ask: 'end' });
    setTimeout(leave, END_MS);
  }

  async forget(): Promise<void> {
    this.#isForgotten = true;
    this.end();
    this.#store?.close();
    this.#store = undefined;
    await Promise.all([forgetBrowser(), forgetKept()]);
  }

  readonly kept = {
    read: async () => (await this.#store?.read(DRAFTS)) ?? null,
    // After the end another tab may go on with them.
    write: async (content: Fields | null) =>
      this.phase.phase === 'open' && this.#store ? this.#store.write(DRAFTS, content) : false,
  };
}

const placeFields = ({ plugin, page, object }: Place) => given({ plugin, page, object });

/** A kept description that cannot be read is asked for again. */
function tolerant(read: (raw: Fields) => Page, raw: Fields): Page | undefined {
  try {
    return read(raw);
  } catch {
    return undefined;
  }
}
