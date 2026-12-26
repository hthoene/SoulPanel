import type { Block, Noun } from '../protocol.ts';
import { given, readNoun, text } from '../read/parts.ts';
import { t } from '../text.ts';
import { blockKind, heavy } from './kind.ts';

export type TreeBlock = Block & {
  readonly noun: Noun;
  /** The path of the value that names the object above. */
  readonly parent: string;
  readonly empty?: string;
};

/** Objects below each other, such as regions with their parents. */
export const tree = blockKind<TreeBlock>({
  read: (raw, base) => {
    const parent = text(raw, 'parent');
    if (parent === undefined) return null;
    const noun = readNoun(raw, 'noun', { one: t('entry'), many: t('entries') });
    return { ...base, parent, noun, ...given({ empty: text(raw, 'empty') }) };
  },
  apart: true,
  ...heavy(() => import('./tree-view.tsx')),
});
