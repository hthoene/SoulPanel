import { makeBrowserKey } from './exchange.ts';
import type { Link } from './link.ts';

const DATABASE = 'soulpanel';
const STORE = 'sessions';
/** More sessions than anybody has at the same time. */
const MOST = 32;
const DAYS_30 = 30 * 24 * 60 * 60 * 1000;

/** `opened`: the game server has let this browser in. */
type Kept = { readonly pair: CryptoKeyPair; readonly at: number; readonly opened: boolean };

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((done, failed) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => failed(request.error ?? new Error('IndexedDB'));
  });
}

function database(): Promise<IDBDatabase> {
  // Version 1 had one key for all game servers.
  const request = indexedDB.open(DATABASE, 2);
  request.onupgradeneeded = () => {
    const { result: made } = request;
    for (const old of Array.from(made.objectStoreNames)) made.deleteObjectStore(old);
    made.createObjectStore(STORE);
  };
  return new Promise((done, failed) => {
    // A tab that has the old one open must not hold up this page.
    let isLate = false;
    request.onblocked = () => {
      isLate = true;
      failed(new Error('IndexedDB'));
    };
    request.onerror = () => failed(request.error ?? new Error('IndexedDB'));
    request.onsuccess = () => {
      const { result: opened } = request;
      opened.onversionchange = () => opened.close();
      if (isLate) opened.close();
      else done(opened);
    };
  });
}

async function withKeys<T>(
  mode: IDBTransactionMode,
  work: (keys: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const store = await database();
  try {
    return await work(store.transaction(STORE, mode).objectStore(STORE));
  } finally {
    store.close();
  }
}

/** The room besides the server's key: servers that share a key are still told apart. */
const nameOf = ({ room, server }: Link): string =>
  Array.from([...room, ...server], (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Puts one in, and takes out what is too old or too much: first those that were never let in, so that
 * many links nobody has confirmed cannot push out a session that is open. */
async function put(keys: IDBObjectStore, name: string, kept: Kept): Promise<void> {
  await result(keys.put(kept, name));
  const [names, all] = await Promise.all([
    result(keys.getAllKeys()),
    result(keys.getAll() as IDBRequest<Kept[]>),
  ]);
  const others = all
    .map(({ at, opened }, index) => ({ name: names[index], at, opened }))
    .filter((one) => one.name !== name)
    .sort((a, b) => Number(b.opened) - Number(a.opened) || b.at - a.at);
  for (const [index, one] of others.entries()) {
    const isTooMuch = index >= MOST - 1 || one.at < Date.now() - DAYS_30;
    if (isTooMuch && one.name !== undefined) keys.delete(one.name);
  }
}

/**
 * The key by which the game server knows this browser again within the session of this link. Each
 * session has its own, so game servers cannot tell together that it is the same browser. A server
 * cannot get that of another: the key is only shown to who has proved to be the one the link names.
 *
 * Where the browser keeps nothing, such as in some private windows, the key lives as long as the
 * page, and a code is needed after each reload.
 */
export async function browserKey(link: Link): Promise<CryptoKeyPair> {
  const name = nameOf(link);
  const find = async (keys: IDBObjectStore) =>
    (await result(keys.get(name) as IDBRequest<Kept | undefined>))?.pair;
  try {
    const kept = await withKeys('readonly', find);
    if (kept) return kept;
    const pair = await makeBrowserKey();
    return await withKeys('readwrite', async (keys) => {
      // Another tab may have been faster: whoever comes second takes the key of the first.
      const first = await find(keys);
      if (!first) await put(keys, name, { pair, at: Date.now(), opened: false });
      return first ?? pair;
    });
  } catch {
    return await makeBrowserKey();
  }
}

/** The game server has let this browser in, now or again. */
export async function browserIsIn(link: Link): Promise<void> {
  const name = nameOf(link);
  await withKeys('readwrite', async (keys) => {
    const kept = await result(keys.get(name) as IDBRequest<Kept | undefined>);
    if (kept) await put(keys, name, { pair: kept.pair, at: Date.now(), opened: true });
  }).catch(() => undefined);
}

/** This session is over. */
export async function dropKey(link: Link): Promise<void> {
  await withKeys('readwrite', (keys) => result(keys.delete(nameOf(link)))).catch(() => undefined);
}

/** No session knows this browser any more. */
export async function forgetBrowser(): Promise<void> {
  await result(indexedDB.deleteDatabase(DATABASE));
}
