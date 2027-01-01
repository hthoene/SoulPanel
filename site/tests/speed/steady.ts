// Opens pages on a phone and on a desk and follows from picture to picture where everything stands that can be
// pressed: what has been seen once must not move by itself. Needs the built site.
// usage: node tests/speed/steady.ts <chromium> | firefox | webkit. The last two go through Playwright;
// PLAYWRIGHT names the folder of its package playwright-core.
import { Chromium, until } from '../talk/chromium.ts';
import { serve } from './serve.ts';

const [, , program] = process.argv;
if (!program) throw new Error('usage: steady.ts <chromium> | firefox | webkit');

const WIDTHS = [360, 390, 1280];
const PAGES = [
  '#/shop/settings',
  '#/souledit/settings',
  '#/soulguard/settings',
  '#/shop/stalls',
  '#/soulguard/regions',
  '#/worlds/groups',
  '#/sessions',
  '#/worlds/today',
];

/** `moved` is what has moved since `follow` was called. */
const FOLLOW = `
  const seen = new Map();
  window.moved = [];
  window.follow = () => (seen.clear(), (window.moved = []));
  const waits = () => document.querySelector('main :is(.s2g-skeleton, .sp-start[data-waits])');
  const look = () => {
    for (const one of document.querySelectorAll('header button, main :is(a, button, input, select, summary, thead th), .sp-whose')) {
      const { left, top, width } = one.getBoundingClientRect();
      if (!width || getComputedStyle(one).visibility === 'hidden') continue;
      // After two seconds it is shown although the page is not complete, and has to give way to the rest.
      if (one.matches('.sp-whose[data-late]') && waits()) continue;
      const before = seen.get(one);
      const isInView = Math.min(top, before?.top ?? top) < innerHeight;
      if (before && isInView && Math.hypot(left - before.left, top - before.top) > 1) {
        const name = one.innerText || one.ariaLabel || one.id;
        moved.push(name + ': ' + [before.left, before.top, left, top].map(Math.round).join(' '));
      }
      seen.set(one, { left, top });
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);`;

const isThere = (selector: string) => `!!document.querySelector('${selector}')`;
/** Until nothing has come for some time. */
const settled = `new Promise((done) => {
  let timer = setTimeout(done, 500);
  new MutationObserver(() => (clearTimeout(timer), (timer = setTimeout(done, 500))))
    .observe(document.getElementById('root'), { childList: true, subtree: true });
})`;

type Tab = {
  see<T>(expression: string): Promise<T>;
  open(address: string): Promise<unknown>;
  reload(): Promise<unknown>;
  close(): Promise<unknown>;
};
type Browser = { tab(width: number): Promise<Tab>; stop(): Promise<void> };

async function chromium(path: string): Promise<Browser> {
  const browser = await Chromium.start(path);
  return {
    stop: () => browser.stop(),
    async tab(width) {
      const page = await browser.page('about:blank');
      const isPhone = width < 720;
      await page.call('Emulation.setDeviceMetricsOverride', {
        width,
        height: 844,
        deviceScaleFactor: isPhone ? 2 : 1,
        mobile: isPhone,
      });
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: FOLLOW });
      return {
        see: (expression) => page.see(expression),
        open: (url) => page.open(url),
        reload: () => page.reload(),
        close: () => page.close(),
      };
    },
  };
}

/** What is needed of it: it is not among the packages of the site. */
type Playwright = Record<
  'firefox' | 'webkit',
  {
    launch(): Promise<{
      newPage(of: { viewport: { width: number; height: number } }): Promise<{
        addInitScript(script: string): Promise<unknown>;
        evaluate<T>(expression: string): Promise<T>;
        goto(address: string): Promise<unknown>;
        reload(): Promise<unknown>;
        close(): Promise<unknown>;
      }>;
      close(): Promise<void>;
    }>;
  }
>;

async function playwright(name: keyof Playwright): Promise<Browser> {
  const all = (await import(
    `${process.env.PLAYWRIGHT ?? 'no PLAYWRIGHT'}/index.mjs`
  )) as Playwright;
  const browser = await all[name].launch();
  return {
    stop: () => browser.close(),
    async tab(width) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      await page.addInitScript(FOLLOW);
      return {
        see: (expression) => page.evaluate(expression),
        open: (address) => page.goto(address),
        reload: () => page.reload(),
        // Must not hide what went wrong before.
        close: () => page.close().catch(() => undefined),
      };
    },
  };
}

async function visit(browser: Browser, width: number): Promise<string[]> {
  const { server, link, stop } = await serve({ trip: 80, rate: 1000 });
  server.on.delete('many');
  const page = await browser.tab(width);
  const wrong: string[] = [];
  const check = async (what: string) => {
    await page.see(settled);
    const moved = await page.see<string[]>('window.moved');
    if (moved.length) wrong.push(`${width} px, ${what}: ${moved.slice(0, 3).join('; ')}`);
  };
  try {
    await page.open(await link());
    await until('the code', () =>
      page.see<boolean>(`!!document.body?.textContent.includes('Is this you?')`),
    );
    await server.typeCode();
    await until('the start page', () => page.see<boolean>(isThere('main .sp-page-links a')));
    await check('start page');
    for (const address of PAGES) {
      await page.see(`follow(); location.hash = '${address}'; 0`);
      await until(address, () =>
        page.see<boolean>(isThere('main :is(input, tbody tr, .s2g-card)')),
      );
      await check(address);
    }
    // What goes on stands above the plugins, and its list is a file of its own.
    await page.see(`location.hash = '#/worlds/worlds/arena'; 0`);
    const draw = `[...document.querySelectorAll('main button')].find((one) => one.innerText === 'Draw the map')`;
    await until('the button', () => page.see<boolean>(`!!${draw}`));
    await page.see(`${draw}.click()`);
    await until('the work', () =>
      page.see<boolean>(isThere('main progress, main [role=progressbar]')),
    );
    await page.see(`location.hash = '#/'; 0`);
    await page.reload();
    await until('the list of work', () => page.see<boolean>(isThere('main .sp-work-list')));
    await until('the start page', () => page.see<boolean>(isThere('main .sp-page-links a')));
    await check('start page while something goes on');
    // A game server that never sends all of a page cannot hide whose page it is.
    await page.see(`location.hash = '#/shop/settings'; 0`);
    await until('the page', () => page.see<boolean>(isThere('main input')));
    await page.see(
      `document.getElementById('main').append(Object.assign(document.createElement('i'), { className: 's2g-skeleton' })); 0`,
    );
    const whose = `getComputedStyle(document.querySelector('.sp-whose')).visibility === 'visible'`;
    await until('whose page it is', () => page.see<boolean>(whose));
  } finally {
    stop();
    await page.close();
  }
  return wrong;
}

/** On a slow computer or line the font comes when the page with the code or the start page is there already. */
async function lateFont(browser: Browser, width: number, on: 'code' | 'start'): Promise<string[]> {
  const { server, link, holdFont, stop } = await serve({ trip: 0, rate: 10_000 });
  const release = holdFont();
  const page = await browser.tab(width);
  try {
    await page.open(await link());
    await until('the code', () =>
      page.see<boolean>(`!!document.body?.textContent.includes('Is this you?')`),
    );
    if (on === 'start') {
      await server.typeCode();
      await until('the start page', () => page.see<boolean>(isThere('main .sp-page-links a')));
    }
    await page.see(settled);
    await page.see('follow(); 0');
    release();
    const isLoaded = `[...document.fonts].some((one) => one.status === 'loaded')`;
    await until('the font', () => page.see<boolean>(isLoaded));
    await page.see(settled);
    const moved = await page.see<string[]>('window.moved');
    return moved.length
      ? [
          `${width} px, ${on === 'code' ? 'page with the code' : 'start page'} with a late font: ${moved.slice(0, 3).join('; ')}`,
        ]
      : [];
  } finally {
    release();
    stop();
    await page.close();
  }
}

/** A page that is open while the service gets a newer website, and needs a file of its own that is gone. */
async function update(browser: Browser): Promise<void> {
  const { server, link, update: renew, stop } = await serve({ trip: 0, rate: 10_000 });
  const page = await browser.tab(1280);
  try {
    await page.open(await link());
    await until('the code', () =>
      page.see<boolean>(`!!document.body?.textContent.includes('Is this you?')`),
    );
    await server.typeCode();
    await until('the start page', () => page.see<boolean>(isThere('main .sp-page-links a')));
    await page.see(`location.hash = '#/shop/settings'; 0`);
    const field = `document.querySelector('main input[inputmode]')`;
    await until('the page', () => page.see<boolean>(`!!${field}`));
    await page.see(
      `${field}.focus(); ${field}.select(); document.execCommand('insertText', false, '77')`,
    );
    const unsaved = `document.body.innerText.includes('Review and save')`;
    await until('what is typed', () => page.see<boolean>(unsaved));
    await page.see(settled);
    renew();
    await page.see(`location.hash = '#/log'; 0`);
    const isLog = `${isThere('main h1')} && ${isThere('script[src$="?new"]')} && ${unsaved}`;
    // Between the two pages there is nothing to look at.
    const look = () => page.see<boolean>(isLog).catch(() => false);
    await until('the log, from the newer website', look);
  } finally {
    stop();
    await page.close();
  }
}

const browser = await (program === 'firefox' || program === 'webkit'
  ? playwright(program)
  : chromium(program));
try {
  const visits = WIDTHS.flatMap((width) => [
    visit(browser, width),
    lateFont(browser, width, 'code'),
    lateFont(browser, width, 'start'),
  ]);
  const wrong = (await Promise.all(visits)).flat();
  if (wrong.length) throw new Error(`something moves by itself:\n${wrong.join('\n')}`);
  await update(browser);
  console.log('ok  an open page goes on after an update of the website, with what was typed');
  console.log('ok  the page with the code and the start page hold still when the font comes late');
  console.log(`ok  ${PAGES.length + 2} pages hold still at ${WIDTHS.join(', ')} px`);
} finally {
  await browser.stop();
}
