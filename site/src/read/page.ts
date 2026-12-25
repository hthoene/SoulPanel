import { blockKinds } from '../blocks/register.ts';
import { fieldKinds } from '../fields/register.ts';
import type { Block, Condition, Counts, Field, Item, Mark, Page } from '../protocol.ts';
import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';
import { at, given, isFields, isList, list, map, maps, text, texts } from './parts.ts';

/** How many simpler blocks one may name to be shown in its place. */
const MOST_ELSE = 3;
const MOST_ITEMS = 400;
const MOST_LEVELS = 8;

const MARKS: readonly Mark[] = ['normal', 'careful', 'private', 'power', 'locked'];
const COUNTS: readonly Counts[] = ['now', 'reload', 'restart'];

/** A description beyond the limits. It is named as wrong instead of being drawn slowly. */
export class TooMuch extends Error {}

/** Reads the parts of a page or of a block, one or a list. Blocks that hold others get it for them. */
export type ReadItems = (from: Fields, name: string) => readonly Item[];

export function readPage(raw: Fields): Page {
  const read = reader();
  const object = map(raw, 'object');
  return {
    ...given({ title: text(raw, 'title') ?? '', help: text(raw, 'help') }),
    items: read(raw, 'blocks'),
    aside: read(raw, 'aside'),
    ...(object && {
      object: {
        items: read(object, 'blocks'),
        aside: read(object, 'aside'),
        ...given({ removal: text(object, 'removal') }),
      },
    }),
    gone: new Map(
      Object.entries(map(raw, 'gone') ?? {}).map(([path, why]) => [
        path,
        typeof why === 'string' ? why : '',
      ]),
    ),
  };
}

function reader(): ReadItems {
  let count = 0;
  let level = 0;
  const read: ReadItems = (from, name) => {
    if (++level > MOST_LEVELS) throw new TooMuch();
    const one = map(from, name);
    const items = (one ? [one] : maps(from, name)).map((raw) => {
      if (++count > MOST_ITEMS) throw new TooMuch();
      return readItem(raw, read);
    });
    level--;
    return items;
  };
  return read;
}

/**
 * Reads a field or block. If its kind, or the shape of its value, is not known here, then the one it
 * names in `else`, and otherwise as `unknown`: shown as text and never changed.
 */
export function readItem(raw: Fields, read: ReadItems = reader()): Item {
  let present = raw;
  for (let step = 0; step <= MOST_ELSE; step++) {
    const item = readKnown(present, read);
    if (item) return { ...item, raw };
    const { else: simpler, ...rest } = present;
    // What the simpler one does not say itself is as here.
    if (typeof simpler === 'string') present = { ...rest, kind: simpler };
    else if (isFields(simpler)) present = { ...rest, ...simpler };
    else break;
  }
  return text(raw, 'path') === undefined
    ? { ...readBlock(raw), kind: 'unknown' }
    : { ...readField(raw), kind: 'unknown' };
}

function readKnown(raw: Fields, read: ReadItems): Item | null {
  const kind = text(raw, 'kind') ?? '';
  if (text(raw, 'path') !== undefined) {
    return fieldKinds.get(kind)?.read(raw, readField(raw)) ?? null;
  }
  return blockKinds.get(kind)?.read(raw, readBlock(raw), read) ?? null;
}

function readCommon(raw: Fields) {
  return {
    kind: text(raw, 'kind') ?? '',
    title: text(raw, 'title') ?? text(raw, 'path') ?? '',
    raw,
    ...given({ help: text(raw, 'help'), when: readCondition(at(raw, 'when')) }),
  };
}

export function readBlock(raw: Fields): Block {
  return { ...readCommon(raw), id: text(raw, 'id') ?? text(raw, 'title') ?? '' };
}

export function readField(raw: Fields): Field {
  const mark = text(raw, 'mark');
  const counts = at(raw, 'counts');
  return {
    ...readCommon(raw),
    path: text(raw, 'path') ?? '',
    // Neither a missing nor an unknown word makes a change easier.
    mark: MARKS.find((known) => known === mark) ?? 'power',
    counts: counts === undefined ? 'now' : (COUNTS.find((known) => known === counts) ?? 'unknown'),
    ...given({
      default: at(raw, 'default'),
      none: at(raw, 'none'),
      noneTitle: text(raw, 'none-title'),
      missing: text(raw, 'missing'),
    }),
    was: texts(raw, 'was'),
  };
}

/** A condition with a part that is not known here does not hold anything back. */
function readCondition(value: Cbor | undefined): Condition | undefined {
  if (!isFields(value)) return undefined;
  const field = text(value, 'field');
  if (field !== undefined && isList(value.is)) return { field, is: value.is };
  const not = readCondition(at(value, 'not'));
  if (not) return { not };
  for (const word of ['all', 'any'] as const) {
    const parts = list(value, word).map(readCondition);
    if (!parts.length) continue;
    const known = parts.filter((part) => part !== undefined);
    if (known.length < parts.length) return undefined;
    return word === 'all' ? { all: known } : { any: known };
  }
  return undefined;
}
