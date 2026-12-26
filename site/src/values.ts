import type { Arrangement, Names, Place, Value } from './protocol.ts';
import { number, plural, t } from './text.ts';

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

export function count(
  value: number,
  noun: { readonly one: string; readonly many: string },
): string {
  return `${number(value)} ${value === 1 ? noun.one : noun.many}`;
}

export const nameOf = (id: string, names?: Names): string => names?.get(id) ?? id;

/** A value as text; what is none as its content. */
export function textOf(value: Value | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return t('{n} bytes', { n: value.length });
  return JSON.stringify(value, (_, part: unknown) =>
    typeof part === 'bigint' ? String(part) : part,
  );
}

/** What nobody sees, or what turns letters round: as `exactly` of the plugin has it. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800§]|[^\S \n]/gu;

/** A text of which something depends on every letter: hidden ones are written as their number. */
export const exactly = (text: string): string =>
  text.replace(HIDDEN, (one) =>
    one === '\n' ? one : `\\u{${(one.codePointAt(0) ?? 0).toString(16)}}`,
  );

/** A number as a text, or the text itself if it is none. */
export function typedNumber(text: string): Value {
  const plain = text.trim().replaceAll(',', '');
  if (/^-?\d+$/.test(plain) && !Number.isSafeInteger(Number(plain))) return BigInt(plain);
  return plain !== '' && Number.isFinite(Number(plain)) ? Number(plain) : text;
}

/** The sign between a number and its decimals. */
const point = () => number(1.5).charAt(1);

/** A number as somebody would type it, or the text of anything else. */
export function typable(value: Value | undefined): string {
  return typeof value === 'number' ? String(value).replace('.', point()) : textOf(value);
}

/** What somebody has typed as a number in their language, or the text itself while it is none. */
export function readNumber(text: string): Value {
  if (point() === '.') return typedNumber(text);
  // A point in front of three digits stands between thousands, any other in front of decimals.
  const plain = text.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const value = typedNumber(plain);
  return value === plain ? text : value;
}

/** `at` in seconds since 1970. `undefined`: so far away that there is no such day. */
export function dayOf(at: number): Date | undefined {
  const day = new Date(at * 1000);
  return Number.isNaN(day.getTime()) ? undefined : day;
}

/** How long ago something was, `at` in seconds since 1970. */
export function ago(at: number, now = Date.now()): string {
  if (!dayOf(at)) return t('Not known');
  const minutes = Math.round((now / 1000 - at) / 60);
  if (minutes < 1) return t('just now');
  if (minutes < 60) return plural(minutes, '{n} minute ago', '{n} minutes ago');
  const hours = Math.round(minutes / 60);
  if (hours < 48) return plural(hours, '{n} hour ago', '{n} hours ago');
  return plural(Math.round(hours / 24), '{n} day ago', '{n} days ago');
}
