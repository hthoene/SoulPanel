/** So long a font that this browser has kept may take to be read. */
const KEPT_MS = 300;

// `document.fonts.check` is not asked: Safari says yes while the font is still on its way.
let isThere = false;

/** Until the font is there, or is not to be waited for. */
export function fontIsNear(): Promise<unknown> {
  const coming = document.fonts.load("1em 'Mona Sans'").then(
    (all) => (isThere = all.length > 0),
    () => undefined,
  );
  return Promise.race([coming, new Promise((done) => setTimeout(done, KEPT_MS))]);
}

/** A font that comes after the page would move all of it, so this page then does without. The next one
 * finds it in the browser. */
export function settleFont(): void {
  if (!isThere) document.documentElement.dataset.plainFont = '';
}
