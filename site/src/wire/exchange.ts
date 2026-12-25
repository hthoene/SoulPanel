import { type Bytes, join, same, sha256, utf8 } from './bytes.ts';
import { encode } from './cbor.ts';
import { Channel } from './channel.ts';
import { LEAST, VERSION } from './limits.ts';
import type { Link } from './link.ts';
import type { Details } from './news.ts';
import { Refused } from './refused.ts';

const POINT = 65;
const ANSWER = 1 + POINT + POINT + 64;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

const raw = async (key: CryptoKey): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.exportKey('raw', key));

/** A connection that waits for the answer of the game server. */
export type Begun = {
  /** The first message, to be sent. */
  readonly hello: Bytes;
  /** Checks the answer, and gives the channel and the greeting, to be sent. */
  greet(
    answer: Bytes,
    browser: CryptoKeyPair,
    details: Details,
  ): Promise<{ channel: Channel; greeting: Bytes }>;
};

/** The key by which a browser is known again. No script can read its private half. */
export const makeBrowserKey = (): Promise<CryptoKeyPair> =>
  crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify']);

/** The browser's side of the key exchange. `own` is given by tests only. */
export async function begin(link: Link, own?: CryptoKeyPair): Promise<Begun> {
  const pair = own ?? (await crypto.subtle.generateKey(ECDH, false, ['deriveBits']));
  const hello = join([VERSION], await raw(pair.publicKey));

  return {
    hello,
    async greet(answer, browser, details) {
      if (answer.length > 0 && answer[0] !== VERSION) throw new Refused('version');
      if (answer.length !== ANSWER) throw new Refused('length');
      const fresh = answer.slice(1, 1 + POINT);
      const server = answer.slice(1 + POINT, 1 + 2 * POINT);
      const signature = answer.slice(1 + 2 * POINT);

      // Whom the link names. Everything else only counts once this is certain.
      if (!same((await sha256(server)).subarray(0, 16), link.server)) throw new Refused('key');
      const transcript = await sha256(
        utf8('soulpanel 1 exchange'),
        link.room,
        hello,
        fresh,
        server,
      );
      const load = (key: Bytes, algorithm: typeof ECDH | typeof ECDSA, uses: KeyUsage[]) =>
        crypto.subtle.importKey('raw', key, algorithm, false, uses).catch(() => {
          throw new Refused('key');
        });
      const signed = join(utf8('soulpanel 1 server'), transcript);
      const serverKey = await load(server, ECDSA, ['verify']);
      if (!(await crypto.subtle.verify(SIGN, serverKey, signature, signed))) {
        throw new Refused('proof');
      }

      const shared = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: await load(fresh, ECDH, []) },
        pair.privateKey,
        256,
      );
      const keys = await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: link.secret,
          info: join(utf8('soulpanel 1 keys'), transcript),
        },
        await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']),
        512,
      );
      const channel = await Channel.from(new Uint8Array(keys));

      const proof = await crypto.subtle.sign(
        SIGN,
        browser.privateKey,
        join(utf8('soulpanel 1 browser'), transcript),
      );
      const body = join(await raw(browser.publicKey), new Uint8Array(proof), encode(details));
      if (details.most) channel.allow(details.most, LEAST);
      return { channel, greeting: join(...(await channel.seal('greeting', 0, body))) };
    },
  };
}
