// A browser for scripts/trial.py: usage: node browser.ts <chromium> | firefox | webkit | chrome. The
// last three go through Playwright, `chrome` is the one of the system; PLAYWRIGHT names the folder of its package playwright-core. Each line of
// stdin is one order as JSON, answered by one line with `is` or `failed`.
//   {open: address}            a page in a browser of its own; the later orders are about it
//   {see: expression}          its value in the page
//   {until: expression}        waits until it is something, and gives it
//   {type: text, into: selector}   replaces what is in a field, as a person does
//   {call: method, with: {...}}    keys, mouse, finger and the size of the screen, only in Chromium
import { createInterface } from 'node:readline';
import { Chromium, until } from '../site/tests/talk/chromium.ts';

type Order = Partial<Record<'open' | 'see' | 'until' | 'type' | 'into' | 'call', string>> & {
  with?: object;
};
type Tab = {
  see<T>(expression: string): Promise<T>;
  type(text: string, into: string): Promise<unknown>;
  call?(method: string, params?: object): Promise<unknown>;
};
type Browser = {
  complaints: string[];
  page(address: string): Promise<Tab>;
  stop(): Promise<void>;
};

async function chromium(program: string): Promise<Browser> {
  const browser = await Chromium.start(program);
  return {
    complaints: browser.complaints,
    stop: () => browser.stop(),
    async page(address) {
      const page = await browser.page(address);
      return {
        see: (expression) => page.see(expression),
        call: (method, params) => page.call(method, params),
        async type(text, into) {
          const field = `document.querySelector(${JSON.stringify(into)})`;
          await page.see(`${field}.focus(); ${field}.select()`);
          return page.call(text ? 'Input.insertText' : 'Input.dispatchKeyEvent', {
            ...(text
              ? { text }
              : {
                  type: 'keyDown',
                  key: 'Delete',
                  windowsVirtualKeyCode: 46,
                }),
          });
        },
      };
    },
  };
}

async function playwright(name: string): Promise<Browser> {
  const all = await import(`${process.env['PLAYWRIGHT'] ?? 'no PLAYWRIGHT'}/index.mjs`);
  const browser = await (name === 'chrome'
    ? all.chromium.launch({ channel: name })
    : all[name].launch());
  const complaints: string[] = [];
  const complain = (text: string) => {
    // A service that is restarting is not there for a moment, as it should be; then the proxy has a
    // page of its own. The rest is advice Firefox and WebKit give.
    const isKnown =
      /websocket|failed to load|loading failed|connection|networkerror|quirks mode|microtasks|cross-origin isolated/i;
    if (!isKnown.test(text) || /content.security/i.test(text)) complaints.push(text);
  };
  return {
    complaints,
    stop: () => browser.close(),
    async page(address) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      page.on('pageerror', (error: unknown) => complain(String(error)));
      page.on('console', (said: { type(): string; text(): string }) => {
        if (['error', 'warning'].includes(said.type())) complain(said.text());
      });
      await page.goto(address);
      return {
        see: (expression) => page.evaluate(expression),
        async type(text, into) {
          const field = page.locator(into).first();
          await field.fill(text);
          // Seen in WebKit once in some fifty times: the field keeps what it had.
          await new Promise((done) => setTimeout(done, 50));
          if ((await field.inputValue()) === text) return;
          console.log(`typed again: ${text} into ${into}`);
          await field.fill(text);
        },
      };
    },
  };
}

const kind = process.argv[2] ?? '';
const browser = await (['firefox', 'webkit', 'chrome'].includes(kind) ? playwright(kind) : chromium(kind));
let page: Tab | undefined;

async function follow({
  open,
  see,
  until: wanted,
  type,
  into,
  call,
  with: params,
}: Order): Promise<unknown> {
  if (open !== undefined) {
    page = await browser.page(open);
    return null;
  }
  const here = page;
  if (!here) throw new Error('no page is open');
  if (wanted !== undefined) {
    // While a page is being loaded there is nothing to see.
    const look = () =>
      here.see<unknown>(wanted).then(
        (is) => is || undefined,
        () => undefined,
      );
    try {
      return await until(wanted, look, 35);
    } catch (error) {
      throw new Error(`${String(error)}\n${await here.see<string>('document.body.innerText')}`);
    }
  }
  if (call !== undefined) {
    if (!here.call) throw new Error('only Chromium can do this');
    return here.call(call, params);
  }
  return type === undefined ? here.see(see ?? '') : here.type(type, into ?? '');
}

process.on('SIGTERM', () => void browser.stop().finally(() => process.exit()));
console.log(JSON.stringify({ is: 'ready' }));
for await (const line of createInterface({ input: process.stdin })) {
  const answer = await follow(JSON.parse(line) as Order).then(
    (is) => ({ is, complaints: browser.complaints.splice(0) }),
    (error: unknown) => ({ failed: String(error) }),
  );
  console.log(JSON.stringify(answer));
}
await browser.stop();
