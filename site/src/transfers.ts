import { useSyncExternalStore } from 'react';
import { NoAnswer } from './connection.ts';
import type { Where } from './fields/use-field.ts';
import type { Panel } from './panel.ts';
import { typeOf } from './parts/picture-type.ts';
import type { Done, Item, Mark, SaveStep } from './protocol.ts';
import { at, given, map, number, text } from './read/parts.ts';
import { readItems } from './read/page.ts';
import { later, t } from './text.ts';
import { keyOf, same } from './values.ts';
import { type Bytes, join, sha256 } from './wire/bytes.ts';
import type { Fields } from './wire/news.ts';

/**
 * Files on their way into plugins and out of them, piece by piece. They belong to the session and not
 * to a page: whoever goes to another one finds them again. The game server takes one at a time in
 * each way, so the others wait here.
 */

/** How often it is asked whether a plugin has read or made a file. */
const READING_MS = 500;
/** After something that passes, such as a busy plugin; twice as long each time. */
const AGAIN_MS = 1000;
const MOST_AGAIN_MS = 30_000;
/** More of a file is not put together here, whatever a plugin says. */
const MOST_OUT = 256 << 20;
/** Reasons that keep the file. Without a word there was no answer at all. */
const PASSING = ['busy', 'offline', 'limit', 'no-answer', undefined];
const LOST = later('The connection is lost. It goes on by itself.');

export type Preview = {
  readonly text: string;
  readonly mark: Mark;
  readonly items: readonly Item[];
};

export type UploadStage =
  /** Another file comes first. */
  | { readonly kind: 'waiting' }
  | { readonly kind: 'sending'; readonly at: number; readonly isPaused: boolean }
  /** One from before the page was loaded again has to be given up first. */
  | { readonly kind: 'blocked'; readonly by: string }
  /** All of it is there, and the plugin looks at it. */
  | { readonly kind: 'reading' }
  /** Nothing has changed yet. `problem`: why the last yes did not do it. */
  | { readonly kind: 'ready'; readonly preview: Preview; readonly problem?: string }
  | { readonly kind: 'confirming'; readonly preview: Preview; readonly step: SaveStep }
  | { readonly kind: 'done'; readonly done: Done; readonly proposed: number }
  | { readonly kind: 'failed'; readonly text: string }
  | { readonly kind: 'canceled' };

export type Upload = {
  readonly key: string;
  readonly name: string;
  readonly bytes: number;
  readonly stage: UploadStage;
  /** Why it does not go on just now. */
  readonly hold?: string;
  /** The file itself, if it is a picture that can be shown. */
  readonly picture?: Blob;
};

export type Download = {
  readonly stage:
    | { readonly kind: 'coming'; readonly at: number; readonly bytes?: number }
    | { readonly kind: 'done'; readonly name: string; readonly bytes: number }
    | { readonly kind: 'failed'; readonly text: string };
  readonly hold?: string;
};

/** What a file has gone through, and who is waiting for something to happen to it. */
type Job = { isOver: boolean; hold: string | undefined; wake: () => void; tell: () => void };
type UploadJob = Job & {
  up: Upload;
  readonly file: File;
  readonly where: Where;
  readonly block: string;
  isPaused: boolean;
  answer: ((yes: boolean) => void) | undefined;
};
type DownloadJob = Job & {
  stage: Download['stage'];
  readonly where: Where;
  readonly block: string;
};

/** Somebody has given it up. */
class GivenUp extends Error {}

/** Asked anew after waiting, which the types cannot know. */
const mustGoOn = (job: Job): void => {
  if (job.isOver) throw new GivenUp();
};

const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const placeOf = ({ place: { plugin, page, object } }: Where) => given({ plugin, page, object });
const keyFor = ({ place }: Where, block: string) => keyOf(place, block);
const word = (error: NoAnswer) => text(error.said, 'refused');

const isPicture = (name: string) => /\.(png|jpe?g)$/i.test(name);

/** What a computer runs, installs, mounts or shows as a page of its own once somebody opens it. */
const RUNS = new Set(
  `ade adp apk app appimage application appinstaller appref-ms appx appxbundle bash bat cer chm cmd
  com command cpl crt csh deb desktop diagcab dll dmg docm dotm drv exe fish gadget hlp hta htm html
  img inf ins iso isp jar jnlp job js jse ksh library-ms lnk mde mht mhtml mobileconfig msc msh msi
  msix msixbundle msp mst ocx osx paf pif pkg potm ppam ppsm pptm prg ps1 ps1xml ps2 psc1 psd1 psm1 py
  pyc pyw pyz rb rdp reg rpm run scf scpt scr sct search-ms settingcontent-ms sh shb shs shtml slk svg
  svgz sys terminal theme tool udl url vb vbe vbs vhd vhdx vxd webloc website wsc wsf wsh xbap xht
  xhtml xla xlam xll xlsm xltm xsl zsh`.split(/\s+/),
);

/**
 * A name of the server as one for the disk: no folders, and nothing that turns the letters round. The
 * browser says that the file is from this website, but any game server may send one: so none can be
 * run by opening it.
 */
export function nameToSave(name: string): string {
  const plain =
    name
      .replace(/[\p{Cc}\p{Cf}/\\:]/gu, '_')
      .replace(/^[.\s]+/, '')
      // Windows leaves them away, and with them what hides the ending.
      .replace(/[.\s]+$/, '') || 'file';
  const ending = /\.([^.]*)$/.exec(plain)?.[1]?.trim().toLowerCase();
  return ending !== undefined && RUNS.has(ending) ? [plain, 'txt'].join('.') : plain;
}

/** Gives a file to the person. */
export function saveFile(name: string, content: Blob): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = nameToSave(name);
  link.click();
  // The browser has to begin reading it first.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

class Transfers {
  readonly #panel: Panel;
  readonly #save: typeof saveFile;
  readonly #ears = new Set<() => void>();
  #uploads: UploadJob[] = [];
  /** The same lists as long as nothing in them is different. */
  #shown = new Map<string, readonly Upload[]>();
  readonly #downloads = new Map<string, DownloadJob>();
  #shownDown = new Map<string, Download>();
  #isSending = false;
  /** Downloads one behind the other. */
  #fetching: Promise<unknown> = Promise.resolve();
  #count = 0;
  /** Files somebody has given up while nobody could tell the server. */
  readonly #left = new Set<string>();

  constructor(panel: Panel, save: typeof saveFile) {
    this.#panel = panel;
    this.#save = save;
    let couldAsk = true;
    panel.subscribe(() => {
      // Whoever waits for the connection goes on, or hears that the session is over.
      const { online, phase } = panel.state;
      const canAsk = online || phase.phase === 'ended';
      if (canAsk && !couldAsk) {
        for (const job of [...this.#uploads, ...this.#downloads.values()]) if (job.hold) job.wake();
      }
      couldAsk = canAsk;
    });
  }

  subscribe = (ear: () => void): (() => void) => {
    this.#ears.add(ear);
    return () => this.#ears.delete(ear);
  };

  #tell(): void {
    for (const ear of this.#ears) ear();
  }

  // ---- Into the server

  uploads(key: string): readonly Upload[] {
    return this.#shown.get(key) ?? NONE;
  }

  /** Whether something would be lost with the page. */
  get isBusy(): boolean {
    const goesOn = ['waiting', 'sending', 'reading', 'confirming'];
    return (
      this.#uploads.some(({ up }) => goesOn.includes(up.stage.kind)) ||
      [...this.#downloads.values()].some(({ stage }) => stage.kind === 'coming')
    );
  }

  #show(job: UploadJob, stage: UploadStage): void {
    const { hold: _, ...up } = job.up;
    job.up = { ...up, stage, ...given({ hold: job.hold }) };
    this.#list();
  }

  #list(): void {
    this.#shown = new Map(
      [...Map.groupBy(this.#uploads, ({ where, block }) => keyFor(where, block))].map(
        ([key, jobs]) => [key, jobs.map(({ up }) => up)],
      ),
    );
    this.#tell();
  }

  /** What is over makes room for these. */
  add(where: Where, block: string, files: readonly File[]): void {
    const key = keyFor(where, block);
    const isOld = (job: UploadJob) => keyFor(job.where, job.block) === key && isOver(job.up);
    this.#uploads = this.#uploads.filter((job) => !isOld(job));
    this.#uploads.push(...files.map((file) => this.#jobFor(where, block, file)));
    this.#list();
    void this.#work();
  }

  #jobFor(where: Where, block: string, file: File): UploadJob {
    const { name, size: bytes } = file;
    const job: UploadJob = {
      file,
      where,
      block,
      isPaused: false,
      isOver: false,
      hold: undefined,
      answer: undefined,
      wake: () => undefined,
      tell: () => this.#show(job, job.up.stage),
      up: { key: String(++this.#count), name, bytes, stage: { kind: 'waiting' } },
    };
    return job;
  }

  #job = (key: string) => this.#uploads.find(({ up }) => up.key === key);

  pause(key: string, isPaused: boolean): void {
    const job = this.#job(key);
    if (job?.up.stage.kind !== 'sending') return;
    job.isPaused = isPaused;
    this.#show(job, { ...job.up.stage, isPaused });
    if (!isPaused) job.wake();
  }

  /** The yes or no to a preview, or to giving up what is in the way. */
  decide(key: string, yes: boolean): void {
    this.#job(key)?.answer?.(yes);
  }

  cancel(key: string): void {
    const job = this.#job(key);
    if (!job || isOver(job.up) || job.up.stage.kind === 'confirming') return;
    job.isOver = true;
    job.hold = undefined;
    this.#show(job, { kind: 'canceled' });
    job.answer?.(false);
    job.wake();
  }

  retry(key: string): void {
    const job = this.#job(key);
    if (!job || !isOver(job.up)) return;
    // It is read anew: it may have been changed since.
    const next = this.#jobFor(job.where, job.block, job.file);
    this.#uploads = this.#uploads.map((one) => (one === job ? next : one));
    this.#list();
    void this.#work();
  }

  remove(key: string): void {
    this.#uploads = this.#uploads.filter(({ up }) => up.key !== key || !isOver(up));
    this.#list();
  }

  /** One after the other, as the server takes them. */
  async #work(): Promise<void> {
    if (this.#isSending) return;
    this.#isSending = true;
    try {
      for (;;) {
        const job = this.#uploads.find(({ up }) => up.stage.kind === 'waiting');
        if (!job) return;
        await this.#bring(job);
      }
    } finally {
      this.#isSending = false;
    }
  }

  async #bring(job: UploadJob): Promise<void> {
    const known = { id: newId() };
    let isThere = false;
    try {
      this.#show(job, { kind: 'sending', at: 0, isPaused: false });
      const bytes = await contentOf(job.file);
      if (isPicture(job.up.name)) {
        const type = typeOf(bytes);
        if (!type) throw new NoAnswer(t('This is no PNG or JPEG picture.'));
        job.up = { ...job.up, picture: new Blob([bytes], { type }) };
      }
      const sum = hex(await sha256(bytes));
      isThere = true;
      let next = await this.#begin(job, known, bytes.length);
      for (;;) {
        next = await this.#send(job, known.id, bytes, next);
        const preview = await this.#read(job, known.id, sum, bytes.length);
        if (typeof preview !== 'number') {
          isThere = !(await this.#confirm(job, known.id, sum, preview));
          return;
        }
        next = preview;
      }
    } catch (error) {
      if (error instanceof GivenUp) return;
      if (!(error instanceof NoAnswer)) throw error;
      job.isOver = true;
      this.#show(job, { kind: 'failed', text: error.message });
      // A refusal has ended it there as well.
      isThere &&= word(error) === undefined;
    } finally {
      if (isThere) await this.#leave('import', known.id);
    }
  }

  /** Where the first piece begins: not at 0 if some of it is there from before. */
  async #begin(job: UploadJob, known: { id: string }, bytes: number): Promise<number> {
    const { name } = job.up;
    const about = { ...placeOf(job.where), block: job.block, name, bytes };
    for (;;) {
      try {
        return from(await this.#step(job, { ask: 'import', id: known.id, ...about }));
      } catch (error) {
        const running = error instanceof NoAnswer ? map(error.said, 'running') : undefined;
        const id = running && text(running, 'id');
        if (!running || id === undefined) throw error;
        const isSame =
          text(running, 'object') === job.where.place.object &&
          Object.entries(about).every(([key, value]) => same(at(running, key) ?? null, value));
        if (isSame && !this.#left.has(id)) {
          known.id = id;
          continue;
        }
        if (!this.#left.has(id)) {
          this.#show(job, { kind: 'blocked', by: text(running, 'name') ?? '' });
          if (!(await this.#answer(job))) {
            job.isOver = true;
            this.#show(job, { kind: 'canceled' });
            throw new GivenUp();
          }
          this.#show(job, { kind: 'sending', at: 0, isPaused: false });
        }
        await this.#step(job, { ask: 'import', id, cancel: true });
        this.#left.delete(id);
      }
    }
  }

  async #send(job: UploadJob, id: string, bytes: Bytes, begins: number): Promise<number> {
    const size = this.#panel.state.start?.files?.piece ?? bytes.length;
    let here = begins;
    while (here < bytes.length) {
      this.#show(job, { kind: 'sending', at: here, isPaused: job.isPaused });
      while (job.isPaused && !job.isOver) await this.#pass(job);
      const piece = bytes.slice(here, here + size);
      here = from(await this.#step(job, { ask: 'import', id, at: here, piece }));
    }
    return here;
  }

  /** What it would do, or where something of it is missing. */
  async #read(job: UploadJob, id: string, checksum: string, bytes: number) {
    this.#show(job, { kind: 'reading' });
    for (;;) {
      const answer = await this.#step(job, { ask: 'import', id, checksum });
      const preview = map(answer, 'preview');
      if (preview) return readPreview(preview);
      if (from(answer) < bytes) return from(answer);
      await this.#pass(job, READING_MS);
    }
  }

  /** Asks the person until something has become of it. Whether the server has it no more. */
  async #confirm(job: UploadJob, id: string, sum: string, seen: Preview): Promise<boolean> {
    let preview = seen;
    let problem: string | undefined;
    let agreed = false;
    for (;;) {
      this.#show(job, { kind: 'ready', preview, ...given({ problem }) });
      if (!(await this.#answer(job))) {
        job.isOver = true;
        this.#show(job, { kind: 'canceled' });
        return false;
      }
      const tell = (step: SaveStep) => this.#show(job, { kind: 'confirming', preview, step });
      tell({ step: 'checking' });
      const { place } = job.where;
      const done = await this.#panel.press(place, job.block, { file: id, agreed }, tell);
      if (!(done instanceof NoAnswer) && done.kind !== 'ask') {
        job.isOver = true;
        const proposed = done.kind === 'done' ? this.#panel.propose(job.where, done.values) : 0;
        this.#show(job, { kind: 'done', done, proposed });
        return true;
      }
      if (!(done instanceof NoAnswer)) {
        [agreed, problem] = [true, done.text];
        continue;
      }
      // After a no in the game it can be agreed to again; once the plugin was asked it cannot.
      problem = done.message;
      try {
        const left = map(await this.#step(job, { ask: 'import', id, checksum: sum }), 'preview');
        if (left) preview = readPreview(left);
      } catch (error) {
        if (error instanceof NoAnswer) throw new NoAnswer(problem, 'other', done.at, done.said);
        throw error;
      }
    }
  }

  #answer(job: UploadJob): Promise<boolean> {
    return new Promise((done) => {
      job.answer = (yes) => {
        job.answer = undefined;
        done(yes);
      };
    });
  }

  // ---- Out of the server

  download(where: Where, block: string): Download | undefined {
    return this.#shownDown.get(keyFor(where, block));
  }

  fetch(where: Where, block: string): void {
    const key = keyFor(where, block);
    if (this.#downloads.get(key)?.stage.kind === 'coming') return;
    const job: DownloadJob = {
      where,
      block,
      stage: { kind: 'coming', at: 0 },
      isOver: false,
      hold: undefined,
      wake: () => undefined,
      tell: () => {
        if (this.#downloads.get(key) === job) this.#showDown(key, job);
      },
    };
    this.#downloads.set(key, job);
    this.#showDown(key, job);
    this.#fetching = this.#fetching.then(() => this.#take(job));
  }

  /** Nothing of it stays: until its end it is only in memory. */
  drop(where: Where, block: string): void {
    const key = keyFor(where, block);
    const job = this.#downloads.get(key);
    if (!job) return;
    job.isOver = true;
    this.#downloads.delete(key);
    this.#showDown(key);
    job.wake();
  }

  #showDown(key: string, job?: DownloadJob): void {
    this.#shownDown = new Map(this.#shownDown);
    if (job) this.#shownDown.set(key, { stage: job.stage, ...given({ hold: job.hold }) });
    else this.#shownDown.delete(key);
    this.#tell();
  }

  async #take(job: DownloadJob): Promise<void> {
    const id = newId();
    const show = (stage: Download['stage']) => {
      job.stage = stage;
      job.tell();
    };
    let isWhole = false;
    try {
      await this.#ready(job, { ask: 'export', id, ...placeOf(job.where), block: job.block });
      const pieces: Uint8Array[] = [];
      let here = 0;
      for (;;) {
        const answer = await this.#step(job, { ask: 'export', id, at: here });
        const file = map(answer, 'file');
        if (!file) {
          await this.#pass(job, READING_MS);
          continue;
        }
        const bytes = number(file, 'bytes') ?? 0;
        const piece = at(answer, 'piece');
        if (piece instanceof Uint8Array) {
          pieces.push(piece);
          here += piece.length;
        }
        if (bytes > MOST_OUT || here > bytes) throw new NoAnswer(damaged());
        show({ kind: 'coming', at: here, bytes });
        if (here < bytes) {
          if (piece instanceof Uint8Array && piece.length) continue;
          throw new NoAnswer(damaged());
        }
        isWhole = true;
        const content = join(...pieces);
        if (hex(await sha256(content)) !== text(file, 'checksum')) throw new NoAnswer(damaged());
        if (job.isOver) return;
        const name = nameToSave(text(file, 'name') ?? '');
        this.#save(name, new Blob([content], { type: 'application/octet-stream' }));
        show({ kind: 'done', name, bytes });
        return;
      }
    } catch (error) {
      if (error instanceof GivenUp) return;
      if (!(error instanceof NoAnswer)) throw error;
      isWhole ||= word(error) !== undefined;
      show({ kind: 'failed', text: error.message });
    } finally {
      job.isOver = true;
      if (!isWhole) await this.#leave('export', id);
    }
  }

  /** One from before the page was loaded again has nobody any more who waits for it. */
  async #ready(job: DownloadJob, question: Fields): Promise<void> {
    for (;;) {
      try {
        await this.#step(job, question);
        return;
      } catch (error) {
        const running = error instanceof NoAnswer ? map(error.said, 'running') : undefined;
        const id = running && text(running, 'id');
        if (id === undefined) throw error;
        await this.#step(job, { ask: 'export', id, cancel: true });
      }
    }
  }

  // ---- Both

  /** One step, asked until it is answered: what passes only holds it up. */
  async #step(job: Job, question: Fields): Promise<Fields> {
    let ms = AGAIN_MS;
    for (;;) {
      mustGoOn(job);
      try {
        const answer = await this.#panel.connection.ask(question);
        mustGoOn(job);
        if (job.hold !== undefined) {
          job.hold = undefined;
          job.tell();
        }
        return answer;
      } catch (error) {
        if (!(error instanceof NoAnswer)) throw error;
        const isFinal = !PASSING.includes(word(error)) || map(error.said, 'running');
        if (isFinal || this.#panel.connection.phase.phase === 'ended') {
          job.hold = undefined;
          throw error;
        }
        mustGoOn(job);
        const isLost = !this.#panel.connection.online;
        job.hold = isLost ? t(LOST) : error.message;
        job.tell();
        await this.#pass(job, isLost ? undefined : ms);
        ms = Math.min(ms * 2, MOST_AGAIN_MS);
      }
    }
  }

  /** Waits so long, or until something wakes it. */
  async #pass(job: Job, ms?: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((done) => {
      job.wake = done;
      if (ms !== undefined) timer = setTimeout(done, ms);
    });
    clearTimeout(timer);
    mustGoOn(job);
  }

  /** Lets the server throw away what it has. Without a connection the next file does that. */
  async #leave(ask: 'import' | 'export', id: string): Promise<void> {
    try {
      await this.#panel.connection.ask({ ask, id, cancel: true });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      this.#left.add(id);
    }
  }
}

const NONE: readonly Upload[] = [];

const from = (answer: Fields): number => number(answer, 'at') ?? 0;

const damaged = () => t('The file did not arrive as it was sent. Try again.');

export const isOver = ({ stage: { kind } }: Upload): boolean =>
  kind === 'done' || kind === 'failed' || kind === 'canceled';

/** Read at once, so that nobody can change it on the way. */
async function contentOf(file: File): Promise<Bytes> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new NoAnswer(t('This browser cannot read the file any more. Choose it again.'));
  }
}

const MARKS: readonly Mark[] = ['normal', 'careful', 'private'];

const readPreview = (preview: Fields): Preview => ({
  text: text(preview, 'text') ?? '',
  mark: MARKS.find((mark) => mark === text(preview, 'mark')) ?? 'power',
  items: readItems(preview),
});

const all = new WeakMap<Panel, Transfers>();

/** Those of a session. `save` is given by tests. */
export function transfersOf(panel: Panel, save = saveFile): Transfers {
  let own = all.get(panel);
  if (!own) {
    own = new Transfers(panel, save);
    all.set(panel, own);
    const transfers = own;
    if (typeof window !== 'undefined') {
      addEventListener('beforeunload', (event) => {
        if (transfers.isBusy && panel.state.phase.phase !== 'ended') event.preventDefault();
      });
    }
  }
  return own;
}

export function useUploads(transfers: Transfers, where: Where, block: string): readonly Upload[] {
  return useSyncExternalStore(transfers.subscribe, () => transfers.uploads(keyFor(where, block)));
}

export function useDownload(transfers: Transfers, where: Where, block: string) {
  return useSyncExternalStore(transfers.subscribe, () => transfers.download(where, block));
}
