import { wished } from './wished.ts';
import type { Details } from './wire/news.ts';

/** Set by `build.mjs`. */
declare const SITE_VERSION: string;

const BROWSERS = [
  ['Firefox', /Firefox\//],
  ['Edge', /Edg\//],
  ['Opera', /OPR\//],
  ['Chrome', /Chrome\//],
  ['Safari', /Safari\//],
] as const;
const SYSTEMS = [
  ['Android', /Android/],
  ['iPhone', /iPhone/],
  ['iPad', /iPad/],
  ['Windows', /Windows/],
  ['macOS', /Mac OS/],
  ['Linux', /Linux/],
] as const;

/** What the person sees in the game about this browser, such as "Firefox on Linux". */
export function details(): Omit<Details, 'can'> {
  const { userAgent } = navigator;
  const name = (list: typeof BROWSERS | typeof SYSTEMS, other: string) =>
    list.find(([, sign]) => sign.test(userAgent))?.[0] ?? other;
  return {
    browser: `${name(BROWSERS, 'A browser')} on ${name(SYSTEMS, 'another system')}`,
    language: wished(),
    site: SITE_VERSION,
  };
}
