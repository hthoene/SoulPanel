import { type Block, type Field, isField, type Noun } from '../protocol.ts';
import { readNoun, text } from '../read/parts.ts';
import { t } from '../text.ts';
import { blockKind, light } from './kind.ts';

export type FlagsBlock = Block & { readonly fields: readonly Field[]; readonly noun: Noun };

/** A field that says something about another flag, such as for whom it holds. */
export const aboutOf = ({ raw }: Field): string | undefined => text(raw, 'of');

/** Many settings of which few are set: only those are shown, the others are found by searching. */
export const flags = blockKind<FlagsBlock>({
  read: (raw, base, read) => ({
    ...base,
    fields: read(raw, 'blocks').filter(isField),
    noun: readNoun(raw, 'noun', { one: t('setting'), many: t('settings') }),
  }),
  items: ({ fields }) => fields,
  apart: true,
  ...light((all) => all.FlagsView),
});
