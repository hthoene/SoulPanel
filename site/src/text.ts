import { createElement, Fragment, type ReactNode } from 'react';

/**
 * The words of the site itself. The English text in the code is the key, so that English costs
 * nothing and a text nobody has translated yet still says something. We deliver no other language.
 * One of your own is a file in `site/lang/`, with these texts and what they are there. `tests/texts.test.ts` compares both.
 */
export type Dictionary = Readonly<Record<string, string | Plural>>;

/** For texts with a number: a form for each case of the language. */
export type Plural = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>>;

type Parts = Readonly<Record<string, string | number | undefined>>;

export type Language = { readonly locale: string; readonly texts: Dictionary };

export const ENGLISH: Language = { locale: 'en', texts: {} };

let language = ENGLISH;
let plurals = new Intl.PluralRules('en');
let formats = new Map<string, Intl.NumberFormat>();
const ears = new Set<() => void>();

export function speak(next: Language): void {
  language = next;
  plurals = new Intl.PluralRules(next.locale);
  formats = new Map();
  for (const ear of ears) ear();
}

export const onSpeak = (ear: () => void): (() => void) => {
  ears.add(ear);
  return () => ears.delete(ear);
};

export const spoken = (): Language => language;
export const locale = (): string => language.locale;

/** A number for people. The options are the key, so that none is made twice. */
export function number(value: number | bigint, options?: Intl.NumberFormatOptions): string {
  const key = options ? JSON.stringify(options) : '';
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(language.locale, { maximumFractionDigits: 6, ...options });
    formats.set(key, format);
  }
  return format.format(value);
}

/** They turn the letters round that follow, also those of the sentence around them. */
const TURNING = /[\u202a-\u202e\u2066-\u2069]/g;

export const said = (part: string | number | undefined) =>
  typeof part === 'number' ? number(part) : (part ?? '').replace(TURNING, '\ufffd');

const filled = (text: string, parts: Parts): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(parts, name) ? said(parts[name]) : whole,
  );

const translated = (text: string): string => {
  const other = Object.hasOwn(language.texts, text) ? language.texts[text] : undefined;
  return typeof other === 'string' ? other : text;
};

/** A text in the language of the person, with `{name}` replaced. */
export function t(text: string, parts?: Parts): string {
  const own = translated(text);
  return parts ? filled(own, parts) : own;
}

/** A text for a number, which stands in it as `{n}`. The one for many is the key. */
export function plural(n: number, one: string, many: string, parts?: Parts): string {
  const other = Object.hasOwn(language.texts, many) ? language.texts[many] : undefined;
  const form =
    typeof other === 'object' ? (other[plurals.select(n)] ?? other.other) : (other ?? undefined);
  return filled(form ?? (n === 1 ? one : many), { n, ...parts });
}

/** Marks a text that is translated where it is used, because it is written down earlier. */
export const later = <T extends string>(text: T): T => text;

type Draw = (inner: string) => ReactNode;

/** A text with elements in it: `<name>…</name>` is drawn by the part of that name. */
export function rich(
  text: string,
  draw: Readonly<Record<string, Draw>>,
  parts: Parts = {},
): ReactNode {
  const pieces = translated(text).split(/<(\w+)>(.*?)<\/\1>/g);
  return pieces.map((piece, index) => {
    if (index % 3 === 1) return null;
    const inner = filled(piece, parts);
    const own = index % 3 === 2 ? draw[pieces[index - 1] ?? ''] : undefined;
    return createElement(Fragment, { key: index }, own ? own(inner) : inner);
  });
}

/** A title in the middle of a sentence. English writes it small there, German for one does not. */
export const amid = (title: string): string =>
  language.locale === ENGLISH.locale ? title.toLowerCase() : title;

/** Things joined as the language does it: "a, b and c". */
export const listed = (all: readonly string[]): string =>
  new Intl.ListFormat(language.locale, { type: 'conjunction' }).format(all.map(said));
