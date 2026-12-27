// Opens pages on a phone and follows from picture to picture where everything stands that can be
// pressed: what has been seen once must not move by itself. Needs the built site.
// usage: node tests/speed/steady.ts <chromium>
import { Chromium, until } from '../talk/chromium.ts';
import { serve } from './serve.ts';

const [, , program] = process.argv;
if (!program) throw new Error('usage: steady.ts <chromium>');

const WIDTHS = [360, 390];
const PAGES = [
  '#/shop/settings',
  '#/souledit/settings',
  '#/soulguard/settings',
  '#/shop/stalls',
  '#/soulguard/regions',
  '#/sessions',
  '#/worlds/today',
];

/** `moved` is what has moved since `follow` was called. */
const FOLLOW = `
  const seen = new Map();
  window.moved = [];
  window.follow = () => (seen.clear(), (window.moved = []));
  const look = () => {
    for (const one of document.querySelectorAll('header button, main :is(a, button, input, select, summary), .sp-whose')) {
      const { left, top, width } = one.getBoundingClientRect();
      if (!width || getComputedStyle(one).visibility === 'hidden') continue;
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

async function visit(chromium: Chromium, width: number): Promise<string[]> {
  const { server, link, stop } = await serve({ trip: 80, rate: 1000 });
  server.on.delete('many');
  const page = await chromium.page('about:blank');
  const wrong: string[] = [];
  const check = async (what: string) => {
    await page.see(settled);
    const moved = await page.see<string[]>('window.moved');
    if (moved.length) wrong.push(`${width} px, ${what}: ${moved.slice(0, 3).join('; ')}`);
  };
  try {
    const size = { width, height: 844, deviceScaleFactor: 2, mobile: true };
    await page.call('Emulation.setDeviceMetricsOverride', size);
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source: FOLLOW });
    await page.call('Page.navigate', { url: await link() });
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
    await page.call('Page.reload');
    await until('the list of work', () => page.see<boolean>(isThere('main .sp-work-list')));
    await until('the start page', () => page.see<boolean>(isThere('main .sp-page-links a')));
    await check('start page while something goes on');
  } finally {
    stop();
    await page.call('Page.close');
  }
  return wrong;
}

const chromium = await Chromium.start(program);
try {
  const wrong = (await Promise.all(WIDTHS.map((width) => visit(chromium, width)))).flat();
  if (wrong.length) throw new Error(`something moves by itself:\n${wrong.join('\n')}`);
  console.log(`ok  ${PAGES.length + 2} pages hold still at ${WIDTHS.join(' and ')} px`);
} finally {
  await chromium.stop();
}
