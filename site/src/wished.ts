import { type Offered, languages } from 'languages';
import { kept } from './store.ts';

/** Without React and without any texts: the greeting of a session needs it before they are here. */
export const CHOSEN = 'soulpanel.language';

/** The languages of the person, the best one first: the one they have chosen here, or the browser's. */
const own = (): readonly string[] => {
  const chosen = kept('localStorage', CHOSEN);
  return chosen === null ? navigator.languages : [chosen];
};

const main = (tag: string): string => tag.toLowerCase().split('-')[0] ?? '';

/** The first of them this site has. `undefined`: English, which needs no file. */
export function wanted(): Offered | undefined {
  for (const tag of own()) {
    if (main(tag) === 'en') return undefined;
    const found = languages.find(({ locale }) => locale === main(tag));
    if (found) return found;
  }
  return undefined;
}

/**
 * The language plugins are asked for. It is the one this site is in, so that a page and what stands
 * around it are in the same one. Only if the site has none of theirs, a plugin may still have it.
 * A site in English alone asks for the best one: whoever runs the server may have added it.
 */
export function wished(): string {
  const all = own();
  if (languages.length === 0) return (all[0] ?? 'en').slice(0, 35);
  const here = ['en', ...languages.map(({ locale }) => locale)];
  return (all.find((tag) => here.includes(main(tag))) ?? all[0] ?? 'en').slice(0, 35);
}
