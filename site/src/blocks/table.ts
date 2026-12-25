import type { Block, Field, Noun } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { readItem } from '../read/page.ts';
import { flag, given, maps, readNoun, shapeOf, text } from '../read/parts.ts';
import type { ChoiceField } from '../fields/choice.tsx';
import { blockKind, heavy } from './kind.ts';

export type Column = {
  /** What its values are, to say them in words. */
  readonly field: Field;
  readonly unit?: string;
  readonly numeric: boolean;
  readonly sort: boolean;
  /** Whether the search looks into it. */
  readonly search: boolean;
  /** Stays on a narrow screen. */
  readonly narrow: boolean;
};

export type TableBlock = Block & {
  readonly noun: Noun;
  readonly columns: readonly Column[];
  readonly filters: readonly ChoiceField[];
  /** What to do while there is nothing. */
  readonly empty?: string;
};

const isChoice = (field: Field): field is ChoiceField => field.kind === 'choice';

/** Objects of a plugin, which searches, sorts and filters itself. */
export const table = blockKind<TableBlock>({
  read: (raw, base, read) => ({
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
          search: flag(column, 'search'),
          narrow: flag(column, 'narrow'),
          ...given({ unit: text(column, 'unit') }),
        },
      ];
    }),
    filters: read(raw, 'filters').filter(isField).filter(isChoice),
    ...given({ empty: text(raw, 'empty') }),
  }),
  ...heavy(() => import('./table-view.tsx')),
});
