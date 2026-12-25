import { type Bytes, join, utf8 } from './bytes.ts';
import { Refused } from './refused.ts';

/** What the bodies of messages hold: CBOR (RFC 8949) without tags, with names as keys. */
export type Cbor =
  | null
  | boolean
  | number
  /** Whole numbers a `number` cannot hold exactly. */
  | bigint
  | string
  | Bytes
  | readonly Cbor[]
  | { readonly [name: string]: Cbor };

const MOST_LEVELS = 32;
const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function head(major: number, value: number | bigint): Bytes {
  const small = Number(value);
  const size = small < 24 ? 0 : small < 2 ** 8 ? 1 : small < 2 ** 16 ? 2 : small < 2 ** 32 ? 4 : 8;
  const bytes = new Uint8Array(1 + size);
  const view = new DataView(bytes.buffer);
  bytes[0] = (major << 5) | (size === 0 ? small : 24 + Math.log2(size));
  if (size === 1) view.setUint8(1, small);
  if (size === 2) view.setUint16(1, small);
  if (size === 4) view.setUint32(1, small);
  if (size === 8) view.setBigUint64(1, BigInt(value));
  return bytes;
}

function whole(value: number | bigint): Bytes {
  if (value >= 0) return head(0, value);
  return head(1, typeof value === 'bigint' ? -1n - value : -1 - value);
}

export function encode(value: Cbor): Bytes {
  if (value === null) return new Uint8Array([0xf6]);
  if (typeof value === 'boolean') return new Uint8Array([value ? 0xf5 : 0xf4]);
  if (typeof value === 'bigint') {
    if (value >= 2n ** 64n || value < -(2n ** 64n)) throw new Refused('body');
    return whole(value);
  }
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && !Object.is(value, -0)) return whole(value);
    const bytes = new Uint8Array(9);
    bytes[0] = 0xfb;
    new DataView(bytes.buffer).setFloat64(1, value);
    return bytes;
  }
  if (typeof value === 'string') {
    const bytes = utf8(value);
    return join(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return join(head(2, value.length), value);
  if (Array.isArray(value)) {
    const items = value as readonly Cbor[];
    return join(head(4, items.length), ...items.map(encode));
  }
  const entries = Object.entries(value);
  return join(head(5, entries.length), ...entries.flatMap(([k, v]) => [encode(k), encode(v)]));
}

/** A number of 16 bits. Browsers have read them by themselves only since 2025. */
function half(bits: number): number {
  const sign = bits >> 15 ? -1 : 1;
  const exponent = (bits >> 10) & 31;
  const fraction = bits & 1023;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  return sign * (1024 + fraction) * 2 ** (exponent - 25);
}

function letters(bytes: Bytes): string {
  try {
    return text.decode(bytes);
  } catch {
    throw new Refused('body');
  }
}

/** Reads a body to its end. Nothing is reserved before it is there, and depth is bounded. */
export function decode(bytes: Bytes): Cbor {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 0;

  const take = (length: number): Bytes => {
    if (length > bytes.length - at) throw new Refused('body');
    at += length;
    return bytes.slice(at - length, at);
  };
  const isBreak = () => {
    if (at >= bytes.length) throw new Refused('body');
    if (bytes[at] !== 0xff) return false;
    at += 1;
    return true;
  };

  const read = (level: number): Cbor => {
    if (level > MOST_LEVELS) throw new Refused('body');
    const start = at;
    const first = take(1)[0] ?? 0;
    const major = first >> 5;
    const info = first & 31;
    const size = info < 24 || info === 31 ? 0 : 2 ** (info - 24);
    if (info > 27 && info < 31) throw new Refused('body');
    take(size);
    if (major === 7) {
      if (info === 20 || info === 21) return info === 21;
      if (info === 22) return null;
      if (info === 25) return half(view.getUint16(start + 1));
      if (info === 26) return view.getFloat32(start + 1);
      if (info === 27) return view.getFloat64(start + 1);
      throw new Refused('body');
    }
    let value: number | bigint = info;
    if (size === 1) value = view.getUint8(start + 1);
    if (size === 2) value = view.getUint16(start + 1);
    if (size === 4) value = view.getUint32(start + 1);
    if (size === 8) value = view.getBigUint64(start + 1);

    const open = info === 31;
    if (major < 2) {
      if (open) throw new Refused('body');
      const number = major === 0 ? BigInt(value) : -1n - BigInt(value);
      return Number.isSafeInteger(Number(number)) ? Number(number) : number;
    }
    const length = Number(value);
    if (major < 4) {
      if (open) {
        // Pieces of the same kind, each with its length.
        const parts: Bytes[] = [];
        while (!isBreak()) {
          const piece = bytes[at] ?? 0;
          if (piece >> 5 !== major || (piece & 31) === 31) throw new Refused('body');
          const part = read(level + 1);
          parts.push(typeof part === 'string' ? utf8(part) : (part as Bytes));
        }
        const all = join(...parts);
        return major === 2 ? all : letters(all);
      }
      const part = take(length);
      return major === 2 ? part : letters(part);
    }
    if (major === 4) {
      const items: Cbor[] = [];
      while (open ? !isBreak() : items.length < length) items.push(read(level + 1));
      return items;
    }
    if (major === 5) {
      const entries = new Map<string, Cbor>();
      for (let count = 0; open ? !isBreak() : count < length; count++) {
        const name = read(level + 1);
        if (typeof name !== 'string' || entries.has(name)) throw new Refused('body');
        entries.set(name, read(level + 1));
      }
      return Object.fromEntries(entries);
    }
    throw new Refused('body');
  };

  const value = read(0);
  if (at !== bytes.length) throw new Refused('body');
  return value;
}
