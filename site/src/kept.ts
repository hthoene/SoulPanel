import { decode, encode } from './wire/cbor.ts';
import { type Bytes, utf8 } from './wire/bytes.ts';
import type { Fields } from './wire/news.ts';
import { isFields } from './read/parts.ts';

const DATABASE = 'soulpanel-kept';
const STORE = 'sealed';
const DAY = 24 * 60 * 60 * 1000;
const DAYS = 30;
const MOST_BYTES = 20 * 1024 * 1024;

/** What lies in the database: noise under a name that is noise, too. It goes 30 days after `at`. */
type Sealed = { readonly at: number; readonly iv: Bytes; readonly bytes: Bytes };

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((done, failed) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => failed(request.error ?? new Error('IndexedDB'));
  });
}

/**
 * Keeps descriptions and unsaved changes in the browser, sealed with a key the game server hands out
 * after the code and the browser never stores. Without an open session they tell nobody anything.
 * Where the browser keeps nothing, everything here says so and does no harm.
 */
export class KeptStore {
  readonly #database: IDBDatabase | null;
  readonly #seal: CryptoKey;
  readonly #name: CryptoKey;
  /** One after the other, so that the last content wins. */
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(database: IDBDatabase | null, seal: CryptoKey, name: CryptoKey) {
    this.#database = database;
    this.#seal = seal;
    this.#name = name;
  }

  static async open(secret: Bytes): Promise<KeptStore> {
    const source = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
    const derive = (use: string, algorithm: AesKeyGenParams | HmacKeyGenParams, uses: KeyUsage[]) =>
      crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8(use) },
        source,
        algorithm,
        false,
        uses,
      );
    const seal = await derive('soulpanel 1 kept', { name: 'AES-GCM', length: 256 }, [
      'encrypt',
      'decrypt',
    ]);
    const hmac = { name: 'HMAC', hash: 'SHA-256', length: 256 };
    const name = await derive('soulpanel 1 kept names', hmac, ['sign']);
    let database: IDBDatabase | null = null;
    try {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      database = await result(request);
      // Another tab may want to remove everything.
      database.onversionchange = () => database?.close();
    } catch {
      // Some private windows have none.
    }
    const store = new KeptStore(database, seal, name);
    void store.#tidy();
    return store;
  }

  /** What was kept under this name, or `null`, also if it is damaged. */
  async read(name: string): Promise<Fields | null> {
    try {
      const id = await this.#id(name);
      const sealed = (await result(this.#records('readonly').get(id))) as Sealed | undefined;
      if (!sealed) return null;
      const { iv, bytes } = sealed;
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: utf8(name) },
        this.#seal,
        bytes,
      );
      const content = decode(new Uint8Array(plain));
      return isFields(content) ? content : null;
    } catch {
      return null;
    }
  }

  /** Says whether it is kept now. What is kept for fewer days is also the first to go for want of room. */
  write(name: string, content: Fields | null, days = DAYS): Promise<boolean> {
    const next = this.#writing.then(async () => {
      try {
        const id = await this.#id(name);
        if (!content) {
          await result(this.#records('readwrite').delete(id));
          return true;
        }
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const bytes = new Uint8Array(
          await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: utf8(name) },
            this.#seal,
            encode(content),
          ),
        );
        const sealed: Sealed = { at: Date.now() - (DAYS - days) * DAY, iv, bytes };
        await result(this.#records('readwrite').put(sealed, id));
        return true;
      } catch {
        return false;
      }
    });
    this.#writing = next;
    return next;
  }

  close(): void {
    this.#database?.close();
  }

  #records(mode: IDBTransactionMode): IDBObjectStore {
    if (!this.#database) throw new Error('nothing is kept here');
    return this.#database.transaction(STORE, mode).objectStore(STORE);
  }

  async #id(name: string): Promise<string> {
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', this.#name, utf8(name)));
    return Array.from(bytes.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  /** Removes what is older than 30 days, and the oldest while all are more than 20 MB. */
  async #tidy(): Promise<void> {
    try {
      const records = this.#records('readwrite');
      const [ids, all] = await Promise.all([
        result(records.getAllKeys()),
        result(records.getAll() as IDBRequest<Sealed[]>),
      ]);
      const list = all
        .map(({ at, bytes }, index) => ({ id: ids[index], at, size: bytes.length }))
        .sort((a, b) => b.at - a.at);
      let size = 0;
      for (const one of list) {
        size += one.size;
        const isOld = one.at < Date.now() - DAYS * DAY;
        if (one.id !== undefined && (isOld || size > MOST_BYTES)) records.delete(one.id);
      }
    } catch {
      // Nothing is kept here, or another tab is faster.
    }
  }
}

/** Removes everything, whoever it belongs to. */
export async function forgetKept(): Promise<void> {
  await result(indexedDB.deleteDatabase(DATABASE)).catch(() => undefined);
}
