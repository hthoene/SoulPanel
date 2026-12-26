import { shapeOf, readOptions, text } from '../read/parts.ts';
import type { Option } from '../protocol.ts';
import { textOf } from '../values.ts';
import { t } from '../text.ts';
import { fieldKind, late } from './kind.ts';
import { type Markup, runsOf } from './mc.ts';
import { readText, type TextField, textMistake } from './text.ts';

export type McTextField = TextField & {
  readonly markup: Markup;
  readonly hasLines: boolean;
  /** Where players see it, for the preview. */
  readonly look: 'chat' | 'title' | 'sign' | 'item';
  /** What the owner puts in when it is shown, such as `%player%`. */
  readonly placeholders: readonly Option[];
};

const LOOKS = ['chat', 'title', 'sign', 'item'] as const;

/** A text of the game with colours, and what players will see of it. */
export const mcText = fieldKind<McTextField>({
  read: (raw, base) => {
    const field = readText(raw, base);
    const markup = text(shapeOf(raw).shape, 'markup');
    if (!field || (markup !== 'minimessage' && markup !== 'legacy')) return null;
    const look = LOOKS.find((one) => one === text(raw, 'look'));
    const hasLines = text(raw, 'kind') === 'long-text' || look === 'sign';
    return {
      ...field,
      markup,
      hasLines,
      look: look ?? 'chat',
      placeholders: readOptions(raw, 'placeholders'),
    };
  },
  show: ({ markup }, value) =>
    runsOf(textOf(value), markup)
      .map((run) => run.text)
      .join('') || t('empty'),
  mistake: textMistake,
  start: () => '',
  wide: true,
  Control: late(() => import('./mc-text-view.tsx')),
});
