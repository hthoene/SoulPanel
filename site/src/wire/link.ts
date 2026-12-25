import type { Bytes } from './bytes.ts';
import { Refused } from './refused.ts';

export type Link = {
  /** The name of the room at the service. */
  readonly room: Bytes;
  /** Goes into the keys: whoever does not know it cannot say a word. */
  readonly secret: Bytes;
  /** The first half of the SHA-256 of the game server's key. */
  readonly server: Bytes;
};

/** Reads what stands behind the `#`: the version and 64 letters of base64url. */
export function parseLink(text: string): Link {
  if (!/^[0-9][A-Za-z0-9_-]{64}$/.test(text)) throw new Refused('link');
  if (!text.startsWith('1')) throw new Refused('version');
  const letters = atob(text.slice(1).replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(letters, (letter) => letter.charCodeAt(0));
  return { room: bytes.slice(0, 16), secret: bytes.slice(16, 32), server: bytes.slice(32) };
}
