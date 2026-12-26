import type { Block } from '../protocol.ts';
import { flag, given, number, text, texts } from '../read/parts.ts';
import { blockKind, heavy } from './kind.ts';

type FileBlock = Block & {
  /** The right somebody lacks. */
  readonly missing?: string;
};

export type ImportBlock = FileBlock & {
  /** Endings in small letters, without a dot. */
  readonly kinds: readonly string[];
  /** Bytes of one file. */
  readonly most: number;
  readonly several: boolean;
  readonly isCareful: boolean;
};

/** Takes files. What one would do is shown first, and happens only after a yes. */
export const importBlock = blockKind<ImportBlock>({
  read: (raw, base) =>
    base.title
      ? {
          ...base,
          kinds: texts(raw, 'kinds').map((kind) => kind.toLowerCase()),
          most: number(raw, 'most') ?? Infinity,
          several: flag(raw, 'several'),
          isCareful: text(raw, 'mark') === 'careful',
          ...given({ missing: text(raw, 'missing') }),
        }
      : null,
  ...heavy<ImportBlock>(() => import('./import-view.tsx')),
});

/** Gives a file. */
export const exportBlock = blockKind<FileBlock>({
  read: (raw, base) =>
    base.title ? { ...base, ...given({ missing: text(raw, 'missing') }) } : null,
  ...heavy<FileBlock>(() => import('./export-view.tsx')),
});

export type { FileBlock };
