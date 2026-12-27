import { keep, kept } from './store.ts';

const RENEWED = 'soulpanel-renewed';

/** Loads the page anew if the service has another website by now, whose files have other names. The
 * session goes on, with what was typed. Only once for each website, and not where the browser would
 * forget the session. */
async function renew(): Promise<void> {
  const own = document.querySelector('script[type=module]')?.getAttribute('src');
  if (!own || kept('sessionStorage', RENEWED) === own) return;
  const answer = await fetch(location.pathname, { cache: 'no-store' });
  const page = answer.ok ? await answer.text() : '';
  if (!page.includes('id="root"') || page.includes(`"${own}"`)) return;
  keep('sessionStorage', RENEWED, own);
  if (kept('sessionStorage', RENEWED) === own) location.reload();
}

/** Tries until it is there: the network may be gone for a moment. */
export async function fetched<T>(load: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await load();
    } catch {
      await renew().catch(() => undefined);
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
}

const worn = new Map<string, Promise<void>>();

/**
 * Styles that come later than the page: `inside` is behind the door, `more` belongs to the kinds of
 * fields and blocks few pages have. `build.mjs` names their files; the demo has them from the start.
 */
export function dress(name: 'inside' | 'more'): Promise<void> {
  const known = worn.get(name);
  if (known) return known;
  const href = document.documentElement.dataset[name];
  const coming = href ? fetched(() => link(href)) : Promise.resolve();
  worn.set(name, coming);
  return coming;
}

const link = (href: string) =>
  new Promise<void>((done, failed) => {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = href;
    sheet.onload = () => done();
    sheet.onerror = () => {
      sheet.remove();
      failed(new Error(href));
    };
    document.head.append(sheet);
  });
