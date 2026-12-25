import type { Arrangement, Names, Place, Value } from './protocol.ts';

/** The same content, whatever object holds it. */
export function same(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return (
      a instanceof Uint8Array &&
      b instanceof Uint8Array &&
      a.length === b.length &&
      a.every((byte, index) => byte === b[index])
    );
  }
  if (isList(a) || isList(b)) {
    return (
      isList(a) && isList(b) && a.length === b.length && a.every((x, i) => same(x, b[i] ?? null))
    );
  }
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && same(a[name] ?? null, b[name] ?? null))
  );
}

function isList(value: Value): value is readonly Value[] {
  return Array.isArray(value);
}

export function items(value: Value | undefined): readonly Value[] {
  return value !== undefined && isList(value) ? value : [];
}

/** The texts of a list; anything else is no list and has none. */
export const texts = (value: Value | undefined): readonly string[] =>
  items(value).filter((x) => typeof x === 'string');

/** A list with other texts. What stood in it and is no text, because it is newer, stays. */
export const withTexts = (value: Value, next: readonly string[]): Value => [
  ...next,
  ...items(value).filter((x) => typeof x !== 'string'),
];

export function record(value: Value | undefined): Readonly<Record<string, Value>> {
  return typeof value === 'object' &&
    value !== null &&
    !isList(value) &&
    !(value instanceof Uint8Array)
    ? value
    : {};
}

export function arrangement(value: Value | undefined): Arrangement {
  return Object.fromEntries(
    Object.entries(record(value)).map(([group, ids]) => [group, texts(ids)]),
  );
}

/** A key for a place or a value in it. Only the site itself reads it. */
export function keyOf({ plugin, page, object = '' }: Place, path?: string): string {
  return [plugin, page, object, ...(path === undefined ? [] : [path])].join('\n');
}

export const numbers = new Intl.NumberFormat('en', { maximumFractionDigits: 6 });

export function count(
  value: number,
  noun: { readonly one: string; readonly many: string },
): string {
  return `${numbers.format(value)} ${value === 1 ? noun.one : noun.many}`;
}

export const nameOf = (id: string, names?: Names): string => names?.get(id) ?? id;

/** A value as text; what is none as its content. */
export function textOf(value: Value | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return `${value.length} bytes`;
  return JSON.stringify(value, (_, part: unknown) =>
    typeof part === 'bigint' ? String(part) : part,
  );
}

/** What somebody has typed as a number, or the text itself while it is none. */
export function typedNumber(text: string): Value {
  const plain = text.trim().replaceAll(',', '');
  if (/^-?\d+$/.test(plain) && !Number.isSafeInteger(Number(plain))) return BigInt(plain);
  return plain !== '' && Number.isFinite(Number(plain)) ? Number(plain) : text;
}

/** How long ago something was, `at` in seconds since 1970. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.round((now / 1000 - at) / 60);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  return `${numbers.format(Math.round(hours / 24))} days ago`;
}
