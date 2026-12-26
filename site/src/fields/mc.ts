import { COLORS } from './color.ts';

/** How the game writes colours into a text. Everything here only reads; nothing is made of it but text. */

export type Look = {
  readonly color?: string;
  readonly bold?: true;
  readonly italic?: true;
  readonly underlined?: true;
  readonly strikethrough?: true;
  readonly obfuscated?: true;
};
export type Run = { readonly text: string; readonly look: Look };
export type Markup = 'minimessage' | 'legacy';

/** The words MiniMessage has for each look, the first of which is written. */
const LOOKS = {
  bold: ['bold', 'b'],
  italic: ['italic', 'i', 'em'],
  underlined: ['underlined', 'u'],
  strikethrough: ['strikethrough', 'st'],
  obfuscated: ['obfuscated', 'obf'],
} as const;
export type LookName = keyof typeof LOOKS;
const LOOK_NAMES = Object.keys(LOOKS) as LookName[];

const LEGACY_LOOKS: Readonly<Record<string, LookName>> = {
  l: 'bold',
  o: 'italic',
  n: 'underlined',
  m: 'strikethrough',
  k: 'obfuscated',
};

const nameOf = (word: string): string | undefined => {
  const plain = word === 'grey' ? 'gray' : word === 'dark_grey' ? 'dark_gray' : word;
  if (/^#[0-9a-f]{6}$/i.test(plain)) return plain;
  return COLORS.find(([name]) => name === plain)?.[1];
};

/** A longer text stays as it is written: no player reads it, and each piece is an element. */
const MOST = 10_000;

/** Tags that change nothing about how the text looks here. */
const SILENT = new Set(['click', 'hover', 'insertion', 'insert', 'font', 'shadow', 'reset']);

/** What a tag does: another look, a line, nothing, or `null` if it is none. */
function tag(word: string, rest: string): Look | '\n' | null {
  const color = nameOf(word === 'color' || word === 'colour' || word === 'c' ? rest : word);
  if (color) return { color };
  const look = LOOK_NAMES.find((name) => (LOOKS[name] as readonly string[]).includes(word));
  if (look) return { [look]: true };
  if (word === 'newline' || word === 'br') return '\n';
  // Shown in its first colour, which says enough.
  if (word === 'gradient' || word === 'transition') {
    const first = rest.split(':').map(nameOf).find(Boolean);
    return { color: first ?? '#ffffff' };
  }
  if (word === 'rainbow') return { color: '#ff5555' };
  return SILENT.has(word) ? {} : null;
}

function miniMessage(text: string): Run[] {
  const runs: Run[] = [];
  /** With the look of all around them. */
  let open: { readonly word: string; readonly look: Look }[] = [];
  const say = (piece: string) => {
    if (!piece) return;
    runs.push({ text: piece.replaceAll('\\<', '<'), look: open.at(-1)?.look ?? {} });
  };
  let from = 0;
  for (const found of text.matchAll(/(?<!\\)<(\/?)([a-z_#!][\w#]*)(?::([^>]{0,1000}))?\/?>/gi)) {
    const [whole, closing, name = '', rest = ''] = found;
    const word = name.toLowerCase();
    const does = tag(word, rest.toLowerCase());
    if (does === null) continue; // Such as a placeholder: it stays text.
    say(text.slice(from, found.index));
    from = found.index + whole.length;
    if (does === '\n') say('\n');
    else if (word === 'reset') open = [];
    else if (closing) {
      const last = open.findLastIndex((one) => one.word === word);
      if (last >= 0) open = open.slice(0, last);
    } else open.push({ word, look: { ...open.at(-1)?.look, ...does } });
  }
  say(text.slice(from));
  return runs;
}

function legacy(text: string): Run[] {
  const runs: Run[] = [];
  let look: Look = {};
  let from = 0;
  for (const found of text.matchAll(/[&§](?:(#[0-9a-f]{6})|([0-9a-fk-or]))/gi)) {
    if (found.index > from) runs.push({ text: text.slice(from, found.index), look });
    from = found.index + found[0].length;
    const [, hex, code = ''] = found;
    const sign = code.toLowerCase();
    const color = hex ?? COLORS[Number.parseInt(sign, 16)]?.[1];
    const more = LEGACY_LOOKS[sign];
    // A colour ends what came before it, in the game as well.
    if (more) look = { ...look, [more]: true };
    else look = color && (hex || sign !== 'r') ? { color } : {};
  }
  if (from < text.length) runs.push({ text: text.slice(from), look });
  return runs;
}

/** A text in pieces of the same look. */
export function runsOf(text: string, markup: Markup): readonly Run[] {
  if (text.length > MOST) return [{ text, look: {} }];
  return markup === 'legacy' ? legacy(text) : miniMessage(text);
}

/** What stands before and after a text so that it gets a colour or a look. */
export function around(
  markup: Markup,
  look: LookName | { readonly color: string },
): readonly [string, string] {
  if (typeof look === 'string') {
    if (markup === 'minimessage') return [`<${LOOKS[look][0]}>`, `</${LOOKS[look][0]}>`];
    const sign = Object.keys(LEGACY_LOOKS).find((one) => LEGACY_LOOKS[one] === look) ?? 'r';
    return [`&${sign}`, '&r'];
  }
  const index = COLORS.findIndex(([name]) => name === look.color);
  if (markup === 'minimessage') return [`<${look.color}>`, `</${look.color}>`];
  return [index < 0 ? `&${look.color}` : `&${index.toString(16)}`, '&r'];
}
