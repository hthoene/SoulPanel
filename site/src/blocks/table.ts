import type { Block, Field, Noun, Sort } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { readItem } from '../read/page.ts';
import { flag, given, map, maps, readNoun, shapeOf, text, texts } from '../read/parts.ts';
import { t } from '../text.ts';
import type { Fields } from '../wire/news.ts';
import type { ButtonBlock } from './button.ts';
import { blockKind, heavy } from './kind.ts';

export type Column = {
  /** What its values are, to say them in words. */
  readonly field: Field;
  readonly unit?: string;
  readonly numeric: boolean;
  /** Can be changed in the row. */
  readonly edit: boolean;
  readonly sort: boolean;
  /** Stays on a narrow screen. */
  readonly narrow: boolean;
};

/** `list`: narrow, beside the object that is open. */
export type Look = 'table' | 'cards' | 'list';

export type TableBlock = Block & {
  readonly look: Look;
  readonly noun: Noun;
  readonly columns: readonly Column[];
  /** The paths of values it can be narrowed by. */
  readonly filters: readonly string[];
  /** How the owner sorts it if nobody says otherwise. */
  readonly sort: readonly Sort[];
  /**
   * People put the objects in order: the path of the number, and of the value whose groups have an
   * order of their own.
   */
  readonly order?: { readonly path: string; readonly within?: string };
  /** Buttons for the objects somebody has selected. */
  readonly chosen: readonly ButtonBlock[];
  /** What to do while there is nothing. */
  readonly empty?: string;
};

function readOrder(from: Fields | undefined): TableBlock['order'] {
  const path = from && text(from, 'path');
  if (!from || path === undefined) return undefined;
  return { path, ...given({ within: text(from, 'within') }) };
}

const tableAs = (look: Look) =>
  blockKind<TableBlock>({
    read: (raw, base, read) => ({
      ...base,
      look,
      sort: maps(raw, 'sort').flatMap((one) => {
        const path = text(one, 'path');
        return path === undefined ? [] : [{ path, down: flag(one, 'down') }];
      }),
      noun: readNoun(raw, 'noun', { one: t('entry'), many: t('entries') }),
      columns: maps(raw, 'columns').flatMap((column) => {
        const field = readItem({ ...column, kind: 'field' });
        if (!isField(field)) return [];
        return [
          {
            field,
            numeric: ['whole', 'decimal'].includes(shapeOf(column).kind),
            sort: flag(column, 'sort'),
            edit: flag(column, 'edit'),
            narrow: flag(column, 'narrow'),
            ...given({ unit: text(column, 'unit') }),
          },
        ];
      }),
      filters: texts(raw, 'filters'),
      chosen: read(raw, 'chosen').filter((item): item is ButtonBlock => item.kind === 'button'),
      ...given({ empty: text(raw, 'empty'), order: readOrder(map(raw, 'order')) }),
    }),
    apart: true,
    ...heavy(() => import('./table-view.tsx')),
  });

/** Objects of a plugin, which searches, sorts and filters itself. */
export const table = tableAs('table');
/** The same for few objects of which each says more. */
export const cards = tableAs('cards');
/** The same, and it stays beside the object that is open where there is room. */
export const beside = tableAs('table');
