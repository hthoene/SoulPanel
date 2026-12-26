/** What the browser keeps as texts. Where it allows nothing, the page goes on without. */

type Area = 'localStorage' | 'sessionStorage';

export function kept(area: Area, name: string): string | null {
  try {
    return window[area].getItem(name);
  } catch {
    return null;
  }
}

/** `null` removes it. */
export function keep(area: Area, name: string, text: string | null): void {
  try {
    if (text === null) window[area].removeItem(name);
    else window[area].setItem(name, text);
  } catch {
    // It is forgotten with the page.
  }
}
