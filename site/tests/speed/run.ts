// Measures goals G1 to G6 of the specification with the built site, 100 made-up plugins and a table
// of 10,000 rows. usage: node tests/speed/run.ts <chromium> [<rounds>]
//
// Times on the clock hang on what else the machine does, so the load stands beside them. The time of
// the processor hardly does: it is measured without a brake, and a phone needs four times as much.
// Added to the time of the line it is the most that a machine with nothing else to do needs.
import { loadavg } from 'node:os';
import { Chromium, type Page, pause, until, within } from '../talk/chromium.ts';
import { type Net, serve } from './serve.ts';

const [, , program, rounds = '3'] = process.argv;
if (!program) throw new Error('usage: run.ts <chromium> [<rounds>]');

type Kind = { readonly name: string; readonly net: Net; readonly slower: number };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
const DESK = { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false };
const desk: Kind = { name: 'desktop', net: { trip: 30, rate: 6250 }, slower: 1 };
const phone: Kind = { name: 'phone', net: { trip: 150, rate: 200 }, slower: 4 };

const text = (words: string) =>
  `!!document.querySelector('main')?.textContent.includes(${JSON.stringify(words)})`;
const some = (selector: string) => `!!document.querySelector('main ${selector}')`;
/** The start page with the plugins of the crowd, which the made-up server has beside its own. */
const CROWD = `document.querySelectorAll('main .sp-page-links').length > 100`;
const FIELD = 'main input:is([inputmode], [type=text])';

const LIMIT = 45;

/**
 * Looks before each picture until it holds, and gives the time of the clock. After the limit it says
 * what the page shows instead; a page that no longer answers at all is left to the limit of `call`.
 */
const when = (page: Page, holds: string) =>
  page.see<number>(`new Promise((done, failed) => {
    const end = performance.now() + ${LIMIT * 1000};
    const look = () => {
      if (${holds}) {
        performance.mark('seen');
        done(Date.now());
      } else if (performance.now() > end) {
        const shown = document.querySelector('main')?.innerText.slice(0, 300);
        failed(new Error(${JSON.stringify(`waited ${LIMIT} s for nothing: ${holds}`)} + '\\nat ' + location.hash + ' with: ' + shown));
      } else requestAnimationFrame(look);
    };
    look();
  })`);

/** Does something in the page and gives the ms until it holds. */
async function after(page: Page, act: string, holds: string): Promise<number> {
  const begun = await page.see<number>(`(() => { const now = Date.now(); ${act}; return now; })()`);
  return (await when(page, holds)) - begun;
}

const open = (hash: string) => `location.hash = '${hash}'`;
const search = (words: string) => `{
  const field = document.querySelector('main input[type=search]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '${words}');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}`;

type Around = (name: string, step: () => Promise<number>) => Promise<void>;

/** What a person does, step by step. `around` measures each. */
async function visit(chromium: Chromium, { net, slower }: Kind, isPhone: boolean, around: Around) {
  const { server, link, stop } = await serve(net);
  const page = await chromium.page('about:blank');
  await page.call('Emulation.setDeviceMetricsOverride', isPhone ? PHONE : DESK);
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: isPhone });
  await page.call('Emulation.setCPUThrottlingRate', { rate: slower });
  const press = async (key: string) => {
    await page.call('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key });
    await pause(60);
  };
  const address = await link();
  try {
    await around('G1 the code', async () => {
      const begun = Date.now();
      await page.call('Page.navigate', { url: address });
      await until('the page', () => page.see<boolean>("location.protocol === 'http:'"));
      return (await when(page, text('Is this you?'))) - begun;
    });
    // Typing the code takes a person longer than that.
    await pause(2500);
    await around('G2 the start page', async () => {
      const begun = Date.now();
      await server.typeCode();
      return (await when(page, CROWD)) - begun;
    });
    const step = async (name: string, act: string, holds: string) => {
      await pause(300);
      await around(name, () => after(page, act, holds));
    };
    await step('G3 50 settings', open('#/homes/general'), some('.sp-field'));
    await step('G5 table', open('#/chat/entries'), some('tbody tr'));
    const first = `document.querySelector('main tbody tr')?.textContent`;
    await page.see(`window.before = ${first}`);
    const sort = `[...document.querySelectorAll('main thead button')].at(-1).click()`;
    await step('G5 sorted', sort, `${first} && ${first} !== window.before`);
    await step('G5 searched', search('999'), text(' of 10,000 '));
    await page.call('Page.reload');
    await pause(100);
    await when(page, some('tbody tr'));
    await step('G4 the same again', open('#/homes/general'), some('.sp-field'));
    await pause(500);
    const isLong = 'PerformanceObserver((list) => window.long.push(...list.getEntries()))';
    await page.see(`window.long = []; new ${isLong}.observe({ type: 'longtask' }); 0`);
    const longest = () =>
      page.see<number>('Math.max(0, ...window.long.splice(0).map(({ duration }) => duration))');
    await around('G6 typing', async () => {
      await page.see(`document.querySelector('${FIELD}').focus()`);
      for (const key of '12345') await press(key);
      return longest();
    });
    await around('G6 scrolling', async () => {
      for (let count = 0; count < 6; count++) {
        const place = { x: 200, y: 400, deltaX: 0, deltaY: 500 };
        await page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...place });
        await pause(50);
      }
      return longest();
    });
    if (chromium.complaints.length) throw new Error(chromium.complaints.join('\n'));
  } finally {
    stop();
    // A page that stands still does not close either, and must not hide why.
    await page.call('Page.close').catch(() => undefined);
  }
}

type Task = { name: string; ts: number; tdur?: number; pid: number; tid: number };
type Work = { readonly until: number; readonly all: number; readonly longest: number };

/** What the page's own thread does during a step, in ms of the processor. */
async function workOf(chromium: Chromium, act: () => Promise<unknown>): Promise<Work> {
  const events: Task[] = [];
  let finish: () => void = () => undefined;
  const complete = new Promise<void>((done) => (finish = done));
  chromium.onEvent = (method, params) => {
    if (method === 'Tracing.dataCollected') events.push(...(params.value as Task[]));
    if (method === 'Tracing.tracingComplete') finish();
  };
  const categories = 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing';
  await chromium.call('Tracing.start', { categories, transferMode: 'ReportEvents' });
  await act();
  // What follows the first picture belongs to it.
  await pause(250);
  await chromium.call('Tracing.end');
  await within(() => 'the end of the trace', complete);
  // Steps that wait for a picture mark it, in the thread of the page.
  const seen = events.find(({ name }) => name === 'seen');
  const styles = seen ? [seen] : events.filter(({ name }) => name === 'UpdateLayoutTree');
  const threads = new Set(styles.map(({ pid, tid }) => `${pid} ${tid}`));
  const tasks = events.filter(
    ({ name, pid, tid }) => name === 'RunTask' && threads.has(`${pid} ${tid}`),
  );
  const sum = (list: readonly Task[]) =>
    list.reduce((total, { tdur = 0 }) => total + tdur, 0) / 1000;
  return {
    until: sum(tasks.filter(({ ts }) => ts <= (seen?.ts ?? 0))),
    all: sum(tasks),
    longest: Math.max(0, ...tasks.map(({ tdur = 0 }) => tdur / 1000)),
  };
}

const middle = (list: readonly number[]) =>
  list.toSorted((one, other) => one - other)[list.length >> 1] ?? NaN;
const ms = (value: number) => `${Math.round(value)}`.padStart(6);

async function clock(kind: Kind): Promise<string> {
  const chromium = await Chromium.start(program ?? '');
  const times = new Map<string, number[]>();
  try {
    for (let round = 0; round < Number(rounds); round++) {
      await visit(chromium, kind, kind === phone, async (name, step) => {
        times.set(name, [...(times.get(name) ?? []), await step()]);
      });
    }
  } finally {
    await chromium.stop();
  }
  const lines = [...times].map(
    ([name, all]) => `${name.padEnd(20)}${ms(middle(all))}${ms(Math.min(...all))}`,
  );
  return [`${kind.name}, ms on the clock: middle, least`, ...lines].join('\n');
}

async function processor(kind: Kind): Promise<string> {
  const chromium = await Chromium.start(program ?? '');
  const steps = new Map<string, (Work & { readonly time: number })[]>();
  try {
    for (let round = 0; round < Number(rounds); round++) {
      await visit(chromium, { ...kind, slower: 1 }, kind === phone, async (name, step) => {
        let time = 0;
        const work = await workOf(chromium, async () => (time = await step()));
        steps.set(name, [...(steps.get(name) ?? []), { ...work, time }]);
      });
    }
  } finally {
    await chromium.stop();
  }
  const { slower } = kind;
  const lines = [...steps].map(([name, all]) => {
    const least = Math.min(...all.map(({ time }) => time));
    const most = least + (slower - 1) * middle(all.map(({ until }) => until));
    const cells = [
      slower * middle(all.map((work) => work.all)),
      slower * middle(all.map(({ longest }) => longest)),
      ...(name.startsWith('G6') ? [] : [most]),
    ];
    return `${name.padEnd(20)}${cells.map(ms).join('')}`;
  });
  const head = 'ms of the processor: together, longest task; ms of line and processor added';
  return [`${kind.name}, ${head}`, ...lines].join('\n');
}

const load = () => loadavg().map(Math.round).join(' ');
console.log(`Load before: ${load()}`);
const all = [processor(desk), processor(phone), clock(desk), clock(phone)];
// All of them end, so that no browser is left behind.
for (const one of await Promise.allSettled(all)) {
  if (one.status === 'fulfilled') console.log(`\n${one.value}`);
  else {
    console.error('\n', one.reason);
    process.exitCode = 1;
  }
}
console.log(`\nLoad after: ${load()}`);
