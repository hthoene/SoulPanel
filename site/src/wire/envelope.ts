import { type Bytes, join } from './bytes.ts';
import { MAX_BROWSERS, MAX_SEALED, VERSION } from './limits.ts';
import { Refused } from './refused.ts';

const JOIN = 1;
const PASS = 3;
const HERE = 4;
const AWAY = 5;

/** Words and fields from here on may be passed over by whoever does not know them. */
const SKIPPED = 128;
const CAN = 128;
const MESSAGE = 129;
const BROWSERS = 130;

/** The longest message that is none to be passed on. */
const MAX_WORD = 1024;

/** What the service says about itself. Whatever it does not say is as in the first version. */
export type About = {
  readonly can: readonly string[];
  /** The largest sealed message it passes on. */
  readonly message: number;
  /** How many browsers it takes in a room. */
  readonly browsers: number;
};

/** What the service says to a browser. `null`: a later version's, to be passed over. */
export type ToBrowser =
  | { readonly word: 'here'; readonly about: About }
  | { readonly word: 'away' }
  | { readonly word: 'pass'; readonly bytes: Bytes }
  | null;

/** Goes through the fields at the end of a message. `known` says whether it knows a kind. */
function fields(bytes: Bytes, known: (kind: number, value: Bytes) => boolean): void {
  let at = 0;
  while (at < bytes.length) {
    const [kind, high, low] = bytes.subarray(at, at + 3);
    if (kind === undefined || high === undefined || low === undefined) throw new Refused('length');
    const end = at + 3 + high * 256 + low;
    if (end > bytes.length) throw new Refused('length');
    if (!known(kind, bytes.subarray(at + 3, end)) && kind < SKIPPED) throw new Refused('order');
    at = end;
  }
}

function number(value: Bytes, size: number): number {
  if (value.length !== size) throw new Refused('length');
  return value.reduce((all, byte) => all * 256 + byte, 0);
}

function words(value: Bytes): string[] {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(value);
    return text.split(' ').filter((word) => word !== '');
  } catch {
    throw new Refused('body');
  }
}

function readAbout(bytes: Bytes): About {
  let about: About = { can: [], message: MAX_SEALED, browsers: MAX_BROWSERS };
  fields(bytes, (kind, value) => {
    if (kind === CAN) about = { ...about, can: words(value) };
    else if (kind === MESSAGE) {
      about = { ...about, message: Math.max(number(value, 4), MAX_SEALED) };
    } else if (kind === BROWSERS) {
      about = { ...about, browsers: Math.max(number(value, 2), MAX_BROWSERS) };
    } else return false;
    return true;
  });
  return about;
}

export function readEnvelope(bytes: Bytes): ToBrowser {
  const [word] = bytes;
  if (word === undefined) throw new Refused('length');
  const rest = bytes.subarray(1);
  if (word === PASS) {
    if (rest.length === 0) throw new Refused('length');
    return { word: 'pass', bytes: rest };
  }
  if (bytes.length > MAX_WORD) throw new Refused('too-large');
  if (word === HERE) return { word: 'here', about: readAbout(rest) };
  if (word === AWAY) {
    fields(rest, () => false);
    return { word: 'away' };
  }
  if (word < SKIPPED) throw new Refused('order');
  return null;
}

/** The first message: into this room. */
export const joinRoom = (room: Bytes): Bytes => join([JOIN, VERSION], room);

/** For the game server. */
export const passOn = (sealed: Bytes): Bytes => join([PASS], sealed);
