import type { Field, Value } from '../protocol.ts';
import { flag, shapeOf } from '../read/parts.ts';
import { later, t } from '../text.ts';
import { textOf } from '../values.ts';
import { fieldKind, late } from './kind.ts';

export type ColorField = Field & { readonly bold: boolean };

/** The colours the chat of the game knows by a name, as it shows them. */
export const COLORS: readonly (readonly [name: string, hex: string, title: string])[] = [
  ['black', '#000000', later('Black')],
  ['dark_blue', '#0000aa', later('Dark blue')],
  ['dark_green', '#00aa00', later('Dark green')],
  ['dark_aqua', '#00aaaa', later('Dark aqua')],
  ['dark_red', '#aa0000', later('Dark red')],
  ['dark_purple', '#aa00aa', later('Dark purple')],
  ['gold', '#ffaa00', later('Gold')],
  ['gray', '#aaaaaa', later('Gray')],
  ['dark_gray', '#555555', later('Dark gray')],
  ['blue', '#5555ff', later('Blue')],
  ['green', '#55ff55', later('Green')],
  ['aqua', '#55ffff', later('Aqua')],
  ['red', '#ff5555', later('Red')],
  ['light_purple', '#ff55ff', later('Light purple')],
  ['yellow', '#ffff55', later('Yellow')],
  ['white', '#ffffff', later('White')],
];

const HEX = /^#[0-9a-f]{6}$/i;

export type Color = { readonly name: string; readonly isBold: boolean };

export function readColor(value: Value): Color {
  const text = textOf(value);
  const isBold = text.endsWith(' bold');
  return { name: isBold ? text.slice(0, -5) : text, isBold };
}

export const hexOf = (name: string): string | undefined =>
  HEX.test(name) ? name : COLORS.find(([one]) => one === name)?.[1];

function show(_: unknown, value: Value): string {
  const { name, isBold } = readColor(value);
  const title = COLORS.find(([one]) => one === name)?.[2];
  const colour = name === 'none' ? t('No colour') : title ? t(title) : name;
  return isBold ? t('{colour}, bold', { colour }) : colour || t('empty');
}

/** A colour of the chat: a name of the game or `#rrggbb`, and bold where the owner allows it. */
export const color = fieldKind<ColorField>({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    return kind === 'color' ? { ...base, bold: flag(shape, 'bold') } : null;
  },
  show,
  mistake: ({ bold }, value) => {
    const { name, isBold } = readColor(value);
    const fits = (hexOf(name) !== undefined && (bold || !isBold)) || (name === 'none' && isBold);
    return fits ? undefined : t('Choose a colour, or type one such as #e6b04a.');
  },
  Control: late(() => import('./color-view.tsx')),
});
