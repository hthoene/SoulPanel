import type { Field, Value } from '../protocol.ts';
import { given, number, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { textOf } from '../values.ts';
import { early, fieldKind } from './kind.ts';
import { t } from '../text.ts';

export type TextField = Field & {
  readonly least?: number;
  readonly most?: number;
};

/** Shapes whose value is a text. `checked`: only the owner knows what is right. */
const SHAPES = ['text', 'checked'];

export function readText(raw: Fields, base: Field): TextField | null {
  const { kind, shape } = shapeOf(raw);
  if (!SHAPES.includes(kind)) return null;
  return { ...base, ...given({ least: number(shape, 'least'), most: number(shape, 'most') }) };
}

export function textMistake({ least = 0, most = Infinity }: TextField, value: Value) {
  // As the owner counts them, which is not what `length` gives.
  const letters = Array.from(textOf(value)).length;
  if (letters > most) {
    return t('At most {most} characters, now {now}.', { most, now: letters });
  }
  if (letters < least) {
    return least === 1 ? t('This cannot be empty.') : t('At least {least} characters.', { least });
  }
  return undefined;
}

const show = (_: Field, value: Value) => textOf(value) || t('empty');

export const text = fieldKind<TextField>({
  read: readText,
  show,
  mistake: textMistake,
  start: () => '',
  Control: early((all) => all.TextControl),
});

export const longText = fieldKind<TextField>({
  read: readText,
  show,
  mistake: textMistake,
  start: () => '',
  Control: early((all) => all.LongTextControl),
});

/** A password: it can be replaced or taken away and is never shown. `true` says that there is one. */
export const secret = fieldKind<TextField>({
  read: readText,
  show: (_, value) => (value === true ? t('Is set') : t('a new one')),
  mistake: textMistake,
  secret: true,
  Control: early((all) => all.SecretControl),
});
