import { blockKinds } from '../blocks/register.ts';
import { readField as readEditor } from '../fields/register.ts';
import type { Block, Condition, Field, Item, Mark, Page, Size } from '../protocol.ts';
import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';
import {
  at,
  flag,
  given,
  isFields,
  isList,
  list,
  map,
  maps,
  MOST_ELSE,
  readCounts,
  text,
  texts,
} from './parts.ts';

const MOST_ITEMS = 400;
const MOST_LEVELS = 8;

const MARKS: readonly Mark[] = ['normal', 'careful', 'private', 'power', 'locked'];

const SIZES: readonly Size[] = ['short', 'half', 'full'];

/** A description beyond the limits. It is named as wrong instead of being drawn slowly. */
export class TooMuch extends Error {}

/** Reads the parts of a page or of a block, one or a list. Blocks that hold others get it for them. */
export type ReadItems = (from: Fields, name: string) => readonly Item[];

export function readPage(raw: Fields): Page {
  const read = reader();
  const making = map(raw, 'making') ?? {};
  return {
    ...columns(read(raw, 'blocks')),
    ...(isList(at(raw, 'object')) && {
      object: { ...columns(read(raw, 'object')), ...given({ removal: text(raw, 'removal') }) },
    }),
    making: given({
      title: text(making, 'title'),
      help: text(making, 'help'),
      options: text(making, 'options'),
    }),
    gone: new Map(
      Object.entries(map(raw, 'gone') ?? {}).map(([path, why]) => [
        path,
        typeof why === 'string' ? why : '',
      ]),
    ),
  };
}

/** What stands beside the others on a wide screen says so itself. */
const columns = (all: readonly Item[]) => ({
  items: all.filter(({ raw }) => !flag(raw, 'aside')),
  aside: all.filter(({ raw }) => flag(raw, 'aside')),
});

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
 * Reads a field or block. If its kind is not known here, then the one it names in `else`, and without
 * that a plain field or section if it says enough for one. Anything else is `unknown`: shown as text
 * and never changed.
 */
export function readItem(raw: Fields, read: ReadItems = reader()): Item {
  let present = raw;
  for (let step = 0; step <= MOST_ELSE; step++) {
    const item = readKnown(present, read);
    if (item) return { ...item, raw };
    const { else: simpler, ...rest } = present;
    if (!isFields(simpler)) break;
    // What the simpler one does not say itself is as here.
    present = { ...rest, ...simpler };
  }
  const plain = readPlain(present, read);
  if (plain) return { ...plain, raw };
  return text(raw, 'path') === undefined
    ? { ...readBlock(raw), kind: 'unknown' }
    : { ...readField(raw), kind: 'unknown' };
}

/** The blocks of an answer, which are described there and then. */
export const readItems = (from: Fields): readonly Item[] => reader()(from, 'blocks');

function readKnown(raw: Fields, read: ReadItems): Item | null {
  const kind = text(raw, 'kind') ?? '';
  if (text(raw, 'path') !== undefined) {
    return readEditor(kind, raw, readField(raw));
  }
  return blockKinds.get(kind)?.read(raw, readBlock(raw), read) ?? null;
}

function readPlain(raw: Fields, read: ReadItems): Item | null {
  if (text(raw, 'path') !== undefined) return readKnown({ ...raw, kind: 'field' }, read);
  const kind = text(raw, 'kind') ?? '';
  // The fields in a button are asked for when it is pressed, and those in a block that is known but
  // cannot be drawn belong to its objects. Neither are values of the page.
  if (kind === 'button' || blockKinds.has(kind) || !isList(at(raw, 'blocks'))) return null;
  return readKnown({ ...raw, kind: 'section' }, read);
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
  const size = text(raw, 'size');
  return {
    ...readCommon(raw),
    path: text(raw, 'path') ?? '',
    // Neither a missing nor an unknown word makes a change easier.
    mark: MARKS.find((known) => known === mark) ?? 'power',
    counts: counts === undefined ? 'now' : readCounts(counts),
    ...given({
      default: at(raw, 'default'),
      none: at(raw, 'none'),
      noneTitle: text(raw, 'none-title'),
      missing: text(raw, 'missing'),
      size: SIZES.find((known) => known === size),
    }),
    proposes: flag(raw, 'proposes'),
    optional: flag(raw, 'optional'),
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
