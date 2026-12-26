import type { Block, Item } from '../protocol.ts';
import { flag, given, text } from '../read/parts.ts';
import { blockKind, heavy, light } from './kind.ts';

export type ButtonBlock = Block & {
  /** What is asked for first. */
  readonly items: readonly Item[];
  readonly isCareful: boolean;
  /** Has to be typed before something large is gone. */
  readonly word?: string;
  /** The right somebody lacks. */
  readonly missing?: string;
};

const readButton = (raw: ButtonBlock['raw']) => ({
  isCareful: text(raw, 'mark') === 'careful' || flag(raw, 'confirm'),
  ...given({ word: text(raw, 'type-to-confirm'), missing: text(raw, 'missing') }),
});

/** An action of the plugin. Its title says what happens. */
export const button = blockKind<ButtonBlock>({
  read: (raw, base, read) =>
    base.title ? { ...base, ...readButton(raw), items: read(raw, 'blocks') } : null,
  ...light((all) => all.ButtonView),
});

/** Something with several decisions. Each block in it is a step; nothing happens before the last. */
export const steps = blockKind<ButtonBlock>({
  read: (raw, base, read) => {
    const items = read(raw, 'blocks');
    return base.title && items.length ? { ...base, ...readButton(raw), items } : null;
  },
  ...light((all) => all.StepsButton),
  Full: heavy<ButtonBlock>(() => import('./steps-view.tsx')).Draw,
});
