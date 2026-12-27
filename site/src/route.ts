import { useSyncExternalStore } from 'react';
import type { Place } from './protocol.ts';

/**
 * Pages have addresses of the form `#/plugin/page/object?search=…`, so that Back, reloading and
 * bookmarks work without asking the service for anything.
 */
/** What SoulPanel shows of itself, beside the pages of plugins: `#/log?search=…`. */
const OWN = ['proposals', 'log', 'sessions', 'settings-file'] as const;
export type Own = (typeof OWN)[number];

export type Route = {
  readonly place?: Place;
  readonly own?: Own;
  readonly query: URLSearchParams;
};

export function addressOf(place?: Place, query?: URLSearchParams): string {
  const parts = place ? [place.plugin, place.page, ...(place.object?.split('/') ?? [])] : [];
  const search = query?.toString();
  return `#/${parts.map(encodeURIComponent).join('/')}${search ? `?${search}` : ''}`;
}

export const ownAddress = (own: Own, query?: URLSearchParams): string => {
  const search = query?.toString();
  return `#/${own}${search ? `?${search}` : ''}`;
};

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function read(hash: string): Route {
  const [path = '', search] = hash.replace(/^#\/?/, '').split('?');
  const [plugin, page, ...object] = path.split('/').filter(Boolean).map(decode);
  const query = new URLSearchParams(search);
  const own = page === undefined && OWN.find((one) => one === plugin);
  if (own) return { own, query };
  if (!plugin || !page) return { query };
  return { place: { plugin, page, ...(object.length && { object: object.join('/') }) }, query };
}

let hash = location.hash;
let route = read(hash);
/** What the address does not say yet. */
let unsaid: string | undefined;

export function now(): Route {
  if (location.hash !== hash) {
    hash = location.hash;
    route = read(hash);
    unsaid = undefined;
  }
  return route;
}

const ears = new Set<() => void>();
addEventListener('hashchange', () => ears.forEach((ear) => ear()));

export function useRoute(): Route {
  return useSyncExternalStore((ear) => {
    ears.add(ear);
    return () => ears.delete(ear);
  }, now);
}

export function go(address: string): void {
  location.hash = address;
}

/** Changes the address without a step for Back, such as while somebody types a search. */
export function replace(address: string): void {
  now();
  route = read(address);
  unsaid = address;
  say();
  ears.forEach((ear) => ear());
}

/** Safari refuses more than 100 changes in 10 s. The page goes on, and its address follows. */
function say(): void {
  now();
  if (unsaid === undefined) return;
  try {
    history.replaceState(history.state, '', unsaid);
    hash = location.hash;
    unsaid = undefined;
  } catch {
    clearTimeout(again);
    again = setTimeout(say, 1000);
  }
}
let again: ReturnType<typeof setTimeout> | undefined;
