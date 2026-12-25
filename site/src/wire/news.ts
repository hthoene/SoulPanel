import type { Bytes } from './bytes.ts';
import { type Cbor, decode } from './cbor.ts';
import { type Most, readMost } from './limits.ts';
import { Refused } from './refused.ts';

/** What the browser says about itself. It is shown in the game and never decides anything. */
export type Details = {
  /** Such as "Firefox on Linux", at most 64 bytes. */
  readonly browser: string;
  readonly language: string;
  /** The version of the site. */
  readonly site: string;
  /** What the site can do beyond the first version. */
  readonly can: readonly string[];
  /** What the site takes, if that is more than the least. */
  readonly most?: Most;
};

const REASONS = [
  /** Somebody said no, or typed too many wrong codes. */
  'refused',
  /** Another browser uses this link. */
  'used',
  /** Too many browsers wait at this link. */
  'full',
  'expired',
  /** This browser has opened the session in another tab. */
  'elsewhere',
  'here',
  'game',
  'idle',
  /** The game server stops, or loads the plugin anew. */
  'stopping',
] as const;

/** Why the session is over. `over`: a reason this site does not know. */
export type End = (typeof REASONS)[number] | 'over';

/** What the game server tells about the session itself. Other news belong to whoever knows them. */
export type SessionNews =
  | { readonly news: 'code'; readonly code: string }
  | {
      readonly news: 'open';
      readonly plugin: string;
      readonly can: readonly string[];
      /** What the plugin takes. */
      readonly most: Most;
    }
  | { readonly news: 'end'; readonly reason: End };

export type Fields = Readonly<Record<string, Cbor>>;

/** Reads news. Its word tells what the other fields are. */
export function readNews(body: Bytes): Fields & { readonly news: string } {
  const value = decode(body);
  if (typeof value !== 'object' || value === null || !('news' in value)) throw new Refused('body');
  const { news } = value;
  if (typeof news !== 'string') throw new Refused('body');
  return { ...value, news };
}

/** The news about the session among them, or `null` for all others. */
export function sessionNews(fields: Fields & { readonly news: string }): SessionNews | null {
  const { news, code, plugin, can, most, reason } = fields;
  if (news === 'code') {
    if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) throw new Refused('body');
    return { news, code };
  }
  if (news === 'open') {
    if (typeof plugin !== 'string' || !Array.isArray(can)) throw new Refused('body');
    return {
      news,
      plugin,
      can: can.filter((word) => typeof word === 'string'),
      most: readMost(most),
    };
  }
  if (news === 'end') return { news, reason: REASONS.find((known) => known === reason) ?? 'over' };
  return null;
}
