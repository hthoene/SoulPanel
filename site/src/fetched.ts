/** Tries until it is there: the network may be gone for a moment. */
export async function fetched<T>(load: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await load();
    } catch {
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
