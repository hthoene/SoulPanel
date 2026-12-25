import type { Block, Field, Noun } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { readItem } from '../read/page.ts';
import { flag, given, maps, readNoun, shapeOf, text, texts } from '../read/parts.ts';
import { blockKind, heavy } from './kind.ts';

export type Column = {
  /** What its values are, to say them in words. */
  readonly field: Field;
  readonly unit?: string;
  readonly numeric: boolean;
  readonly sort: boolean;
  /** Stays on a narrow screen. */
  readonly narrow: boolean;
};

export type TableBlock = Block & {
  readonly noun: Noun;
  readonly columns: readonly Column[];
  /** The paths of values it can be narrowed by. */
  readonly filters: readonly string[];
  /** What to do while there is nothing. */
  readonly empty?: string;
};

/** Objects of a plugin, which searches, sorts and filters itself. */
export const table = blockKind<TableBlock>({
  read: (raw, base) => ({
    ...base,
    noun: readNoun(raw, 'noun', { one: 'entry', many: 'entries' }),
    columns: maps(raw, 'columns').flatMap((column) => {
      const field = readItem({ ...column, kind: 'field' });
      if (!isField(field)) return [];
      return [
        {
          field,
          numeric: ['whole', 'decimal'].includes(shapeOf(column).kind),
          sort: flag(column, 'sort'),
          narrow: flag(column, 'narrow'),
          ...given({ unit: text(column, 'unit') }),
        },
      ];
    }),
    filters: texts(raw, 'filters'),
    ...given({ empty: text(raw, 'empty') }),
  }),
  ...heavy(() => import('./table-view.tsx')),
});
