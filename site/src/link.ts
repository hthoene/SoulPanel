import { type Link, parseLink } from './wire/link.ts';

const KEPT = 'soulpanel.link';
const OPENED = 'soulpanel.opened';

/** Addresses of pages begin with `#/`, links of sessions with their version. */
const isLink = (hash: string) => /^#[^/]/.test(hash);

/** Whether this tab has a session already and only draws its page again. */
export const isBack = (): boolean =>
  !isLink(location.hash) && sessionStorage.getItem(KEPT) !== null;

/**
 * The link this page was opened with. It is taken out of the address at once, so that neither the
 * history nor a shared screen shows it, and stays with the tab, so that reloading goes on.
 */
export function takeLink(): Link | null | 'damaged' {
  if (isLink(location.hash)) {
    sessionStorage.setItem(KEPT, location.hash.slice(1));
    sessionStorage.removeItem(OPENED);
    history.replaceState(null, '', '#/');
  }
  const text = sessionStorage.getItem(KEPT);
  if (text === null) return null;
  try {
    return parseLink(text);
  } catch {
    return 'damaged';
  }
}

export const dropLink = (): void => sessionStorage.removeItem(KEPT);

/** Whether the session of this link was open in this tab, before it was loaded again. */
export const wasOpened = (): boolean => sessionStorage.getItem(OPENED) !== null;
export const nowOpened = (): void => sessionStorage.setItem(OPENED, 'yes');

/** A new link opened in the same tab begins a new session. */
export function watchLinks(): void {
  addEventListener('hashchange', () => {
    if (isLink(location.hash)) location.reload();
  });
}
