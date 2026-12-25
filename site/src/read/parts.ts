import type { Noun } from '../protocol.ts';
import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';

/** Reads single parts of messages. What is missing or of another type is `undefined`, never an error. */

export function at(from: Fields, name: string): Cbor | undefined {
  return Object.hasOwn(from, name) ? from[name] : undefined;
}

export function isFields(value: Cbor | undefined): value is Fields {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Uint8Array)
  );
}

export function isList(value: Cbor | undefined): value is readonly Cbor[] {
  return Array.isArray(value);
}

export function text(from: Fields, name: string): string | undefined {
  const value = at(from, name);
  return typeof value === 'string' ? value : undefined;
}

export function number(from: Fields, name: string): number | undefined {
  const value = at(from, name);
  // A bound beyond 2^53 is none anybody could type past.
  const plain = typeof value === 'bigint' ? Number(value) : value;
  return typeof plain === 'number' && !Number.isNaN(plain) ? plain : undefined;
}

export const flag = (from: Fields, name: string): boolean => at(from, name) === true;

export function list(from: Fields, name: string): readonly Cbor[] {
  const value = at(from, name);
  return isList(value) ? value : [];
}

export const texts = (from: Fields, name: string): readonly string[] =>
  list(from, name).filter((one) => typeof one === 'string');

export const maps = (from: Fields, name: string): readonly Fields[] =>
  list(from, name).filter(isFields);

export function map(from: Fields, name: string): Fields | undefined {
  const value = at(from, name);
  return isFields(value) ? value : undefined;
}

/** Leaves out what is `undefined`, so that optional parts are missing instead. */
export function given<T extends object>(
  parts: T,
): { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
} {
  return Object.fromEntries(
    Object.entries(parts).filter(([, value]) => value !== undefined),
  ) as ReturnType<typeof given<T>>;
}

/** What a value may be, by its word. */
export function shapeOf(raw: Fields): { readonly is: string; readonly shape: Fields } {
  const shape = map(raw, 'shape') ?? {};
  return { is: text(shape, 'is') ?? '', shape };
}

/** Words with names. A word alone is its own name. */
export function readOptions(from: Fields, name: string) {
  return list(from, name).flatMap((one) => {
    if (typeof one === 'string') return [{ value: one, label: one }];
    const value = isFields(one) ? text(one, 'word') : undefined;
    if (!isFields(one) || value === undefined) return [];
    return [{ value, label: text(one, 'title') ?? value, ...given({ help: text(one, 'help') }) }];
  });
}

export function readNoun(from: Fields, name: string, other: Noun): Noun {
  const noun = map(from, name);
  const [one, many] = [noun && text(noun, 'one'), noun && text(noun, 'many')];
  return one !== undefined && many !== undefined ? { one, many } : other;
}
