import { makeBrowserKey } from './exchange.ts';

const STORE = 'keys';
const NAME = 'browser';

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((done, failed) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => failed(request.error ?? new Error('IndexedDB'));
  });
}

function database(): Promise<IDBDatabase> {
  const request = indexedDB.open('soulpanel', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return result(request);
}

/**
 * The key by which the game server knows this browser again. It says "the same browser as before",
 * never more. Where the browser keeps nothing, such as in some private windows, the key lives as
 * long as the page, and a code is needed after each reload.
 */
export async function browserKey(): Promise<CryptoKeyPair> {
  let store: IDBDatabase;
  try {
    store = await database();
  } catch {
    return makeBrowserKey();
  }
  try {
    const read = (mode: IDBTransactionMode) => store.transaction(STORE, mode).objectStore(STORE);
    const kept = (await result(read('readonly').get(NAME))) as CryptoKeyPair | undefined;
    if (kept) return kept;
    const made = await makeBrowserKey();
    // Another tab may have been faster: whoever comes second takes the key of the first.
    const keys = read('readwrite');
    const first = (await result(keys.get(NAME))) as CryptoKeyPair | undefined;
    if (first) return first;
    await result(keys.put(made, NAME));
    return made;
  } catch {
    return await makeBrowserKey();
  } finally {
    store.close();
  }
}

/** The next session needs a code again. */
export async function forgetBrowser(): Promise<void> {
  await result(indexedDB.deleteDatabase('soulpanel'));
}
