import type { Block, Field, Noun } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { flag, given, maps, readNoun, text } from '../read/parts.ts';
import type { ChoiceField } from '../fields/choice.tsx';
import { blockKind, heavy } from './kind.ts';

export type Column = {
  readonly path: string;
  readonly title: string;
  readonly unit?: string;
  readonly numeric: boolean;
  readonly sort: boolean;
  /** Stays on a narrow screen. */
  readonly phone: boolean;
};

export type TableBlock = Block & {
  readonly noun: Noun;
  readonly columns: readonly Column[];
  readonly filters: readonly ChoiceField[];
  /** What the search looks at, such as "regions or owners". */
  readonly searches?: string;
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
      const path = text(column, 'path');
      return path === undefined
        ? []
        : [
            {
              path,
              title: text(column, 'title') ?? path,
              numeric: flag(column, 'numeric'),
              sort: flag(column, 'sort'),
              phone: flag(column, 'phone'),
              ...given({ unit: text(column, 'unit') }),
            },
          ];
    }),
    filters: read(raw, 'filters').filter(isField).filter(isChoice),
    ...given({ searches: text(raw, 'searches'), empty: text(raw, 'empty') }),
  }),
  ...heavy(() => import('./table-view.tsx')),
});
