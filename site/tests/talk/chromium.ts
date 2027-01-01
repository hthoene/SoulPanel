// Drives Chromium through its own protocol, as far as service.ts needs it.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Reply = { result?: unknown; error?: { message: string } };
type Said = { id?: number; sessionId?: string; method?: string; params?: Record<string, unknown> };

export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Asks again and again until there is an answer. */
export async function until<T>(
  what: string,
  look: () => Promise<T | undefined | false>,
  seconds = 20,
): Promise<T> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await look();
    if (found !== undefined && found !== false) return found;
    if (Date.now() > end) throw new Error(`waited for nothing: ${what}`);
    await pause(20);
  }
}

/** Waits for an answer, but not for ever. */
export async function within<T>(what: () => string, answer: Promise<T>, seconds = 60): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const end = new Promise<never>((_, failed) => {
    timer = setTimeout(() => {
      failed(new Error(`waited ${seconds} s for nothing: ${what()}`));
    }, seconds * 1000);
  });
  return Promise.race([answer, end]).finally(() => clearTimeout(timer));
}

export class Chromium {
  readonly #process: ChildProcess;
  readonly #profile: string;
  readonly #socket: WebSocket;
  readonly #open = new Map<number, (reply: Reply) => void>();
  /** The document each page shows, by its session: a new one has another name, also after a reload. */
  readonly #documents = new Map<string, string>();
  #next = 1;
  /** What pages complain about, among it everything their policy has stopped. */
  readonly complaints: string[] = [];
  /** Told about events, for measurements. */
  onEvent: ((method: string, params: Record<string, unknown>) => void) | undefined;

  private constructor(process: ChildProcess, profile: string, socket: WebSocket) {
    this.#process = process;
    this.#profile = profile;
    this.#socket = socket;
    socket.onmessage = ({ data }) => {
      const said = JSON.parse(String(data)) as Said & Reply;
      if (said.id !== undefined) this.#open.get(said.id)?.(said);
      else if (said.method === 'Log.entryAdded' || said.method === 'Runtime.exceptionThrown') {
        const text = JSON.stringify(said.params);
        // A service that is restarting is not there for a moment, as it should be.
        if (!text.includes('"source":"network"')) this.complaints.push(text);
      } else if (said.method) {
        if (said.method === 'Page.frameNavigated') {
          const { frame } = said.params as { frame: { parentId?: string; loaderId: string } };
          if (!frame.parentId) this.#documents.set(said.sessionId ?? '', frame.loaderId);
        }
        this.onEvent?.(said.method, said.params ?? {});
      }
    };
  }

  static async start(program: string): Promise<Chromium> {
    const profile = await mkdtemp(join(tmpdir(), 'soulpanel-trial-'));
    const process = spawn(
      program,
      [
        '--headless',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        // The proxies of the trial have made their certificates themselves.
        '--ignore-certificate-errors',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
      ],
      { stdio: 'ignore' },
    );
    const [port, path] = await until('Chromium', async () => {
      const text = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      return text.includes('/') && text.split('\n');
    });
    const socket = new WebSocket(`ws://127.0.0.1:${port ?? ''}${path ?? ''}`);
    await new Promise((done, failed) => {
      socket.onopen = done;
      socket.onerror = failed;
    });
    return new Chromium(process, profile, socket);
  }

  async call(method: string, params: object = {}, sessionId?: string): Promise<unknown> {
    const id = this.#next++;
    const answer = new Promise<Reply>((done) => {
      this.#open.set(id, done);
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const what = () => `${method} ${JSON.stringify(params).slice(0, 300)}`;
    const reply = await within(what, answer).finally(() => this.#open.delete(id));
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result;
  }

  documentOf(sessionId: string): string | undefined {
    return this.#documents.get(sessionId);
  }

  /** Opens a page in a browser of its own, which shares nothing with the others. */
  async page(address: string): Promise<Page> {
    const context = (await this.call('Target.createBrowserContext')) as {
      browserContextId: string;
    };
    const target = (await this.call('Target.createTarget', { url: 'about:blank', ...context })) as {
      targetId: string;
    };
    const { sessionId } = (await this.call('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: true,
    })) as { sessionId: string };
    const page = new Page(this, sessionId);
    for (const domain of ['Log', 'Runtime', 'Page']) await page.call(`${domain}.enable`);
    await page.open(address);
    return page;
  }

  async stop(): Promise<void> {
    const gone = new Promise((done) => this.#process.on('close', done));
    this.#socket.close();
    this.#process.kill();
    await gone;
    await rm(this.#profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

export class Page {
  readonly #browser: Chromium;
  readonly #session: string;

  constructor(browser: Chromium, session: string) {
    this.#browser = browser;
    this.#session = session;
  }

  call(method: string, params: object = {}): Promise<unknown> {
    return this.#browser.call(method, params, this.#session);
  }

  /** Until the new document is there: what is asked while it replaces the old one fails. */
  async open(url: string): Promise<void> {
    const { loaderId, errorText } = (await this.call('Page.navigate', { url })) as {
      loaderId?: string;
      errorText?: string;
    };
    if (errorText) throw new Error(`${url}: ${errorText}`);
    // Without one only the part behind the # is new.
    if (!loaderId) return;
    await until(`the document of ${url}`, () =>
      Promise.resolve(this.#browser.documentOf(this.#session) === loaderId),
    );
  }

  /** Until the new document is there, as `open`. */
  async reload(): Promise<void> {
    const before = this.#browser.documentOf(this.#session);
    await this.call('Page.reload');
    await until('the document after a reload', () =>
      Promise.resolve(this.#browser.documentOf(this.#session) !== before),
    );
  }

  /** A page that stands still does not close either, and must not hide why. */
  async close(): Promise<void> {
    await this.call('Page.close').catch(() => undefined);
  }

  /** The value of an expression in the page. */
  async see<T>(expression: string): Promise<T> {
    const { result, exceptionDetails } = (await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? 'the page has failed');
    }
    return result.value;
  }
}
