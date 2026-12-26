import { keep, kept } from './store.ts';
import { type Link, parseLink } from './wire/link.ts';

const KEPT = 'soulpanel.link';
const OPENED = 'soulpanel.opened';

/** Addresses of pages begin with `#/`, links of sessions with their version. */
const isLink = (hash: string) => /^#[^/]/.test(hash);

/** Whether this tab has a session already and only draws its page again. */
export const isBack = (): boolean =>
  !isLink(location.hash) && kept('sessionStorage', KEPT) !== null;

/**
 * The link this page was opened with. It is taken out of the address at once, so that neither the
 * history nor a shared screen shows it, and stays with the tab, so that reloading goes on.
 */
export function takeLink(): Link | null | 'damaged' {
  let opened: string | undefined;
  if (isLink(location.hash)) {
    opened = location.hash.slice(1);
    // Before anything that can fail.
    history.replaceState(null, '', '#/');
    keep('sessionStorage', KEPT, opened);
    keep('sessionStorage', OPENED, null);
  }
  const text = opened ?? kept('sessionStorage', KEPT);
  if (text === null) return null;
  try {
    return parseLink(text);
  } catch {
    return 'damaged';
  }
}

export const dropLink = (): void => keep('sessionStorage', KEPT, null);

/** Whether the session of this link was open in this tab, before it was loaded again. */
export const wasOpened = (): boolean => kept('sessionStorage', OPENED) !== null;
export const nowOpened = (): void => keep('sessionStorage', OPENED, 'yes');

/** A new link opened in the same tab begins a new session. */
export function watchLinks(): void {
  addEventListener('hashchange', () => {
    if (isLink(location.hash)) location.reload();
  });
}
