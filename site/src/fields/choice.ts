import type { Field, Option } from '../protocol.ts';
import { flag, readOptions, type ShapeOf, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { nameOf, textOf, texts } from '../values.ts';
import { early, fieldKind } from './kind.ts';
import { t } from '../text.ts';

export type ChoiceField = Field & {
  readonly options: readonly Option[];
  /** The owner is asked for the options while somebody searches. */
  readonly ask: boolean;
};

/** Shapes whose values are texts, so that the owner can propose some. */
const PROPOSED = ['text', 'word', 'player', 'world', 'id', 'color'];

function readChoice(raw: Fields, base: Field, { kind, shape }: ShapeOf): ChoiceField | null {
  const ask = flag(raw, 'options');
  if (kind !== 'word' && !(ask && PROPOSED.includes(kind))) return null;
  return { ...base, options: readOptions(shape, 'words'), ask };
}

const label = ({ options }: ChoiceField, value: string) =>
  options.find((option) => option.value === value)?.label;

/** Few words that are all visible at once. */
export const isShort = ({
  options,
  ask,
  none,
  noneTitle,
  default: standard,
}: ChoiceField): boolean =>
  !ask && options.length <= 3 && none === undefined && !noneTitle && standard !== undefined;

/** Few words that need a sentence each, which a menu would hide. */
export const isExplained = ({ options, ask }: ChoiceField): boolean =>
  !ask && options.length <= 4 && options.some(({ help }) => help !== undefined);

/** So few that ticking them is quicker than searching. */
export const isTicked = ({ options, ask }: ChoiceField): boolean => !ask && options.length <= 6;

export const choice = fieldKind<ChoiceField>({
  read: (raw, base) => readChoice(raw, base, shapeOf(raw)),
  show: (field, value, names) => {
    const text = textOf(value);
    return label(field, text) ?? nameOf(text, names);
  },
  start: ({ options }) => options[0]?.value ?? null,
  wide: isExplained,
  Control: early((all) => all.ChoiceControl),
});

/** Several words of a set. */
export const choices = fieldKind<ChoiceField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    return kind === 'list' ? readChoice(raw, base, shapeOf(shape, 'of')) : null;
  },
  start: () => [],
  show: (field, value, names) =>
    texts(value)
      .map((one) => label(field, one) ?? nameOf(one, names))
      .join(', ') || t('none'),
  Control: early((all) => all.ChoicesControl),
});

export const threeWay = fieldKind<ChoiceField>({
  read: (raw, base) => {
    const field = readChoice(raw, base, shapeOf(raw));
    // Three other words would be a choice.
    const fits = field?.options.every(({ value }) => value === 'allow' || value === 'deny');
    return field && fits ? field : null;
  },
  show: (_, value) =>
    value === 'allow' ? t('Allow') : value === 'deny' ? t('Deny') : textOf(value),
  Control: early((all) => all.ThreeWayControl),
});
