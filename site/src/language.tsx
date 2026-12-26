import { type Offered, languages } from 'languages';
import {
  type ComponentType,
  Fragment,
  type PropsWithChildren,
  type ReactNode,
  useSyncExternalStore,
} from 'react';
import { keep, kept } from './store.ts';
import { ENGLISH, onSpeak, speak, spoken } from './text.ts';

const KEY = 'soulpanel.language';
const ENGLISH_NAME = 'English';

let Theme: ComponentType<PropsWithChildren> = Fragment;

/** What the person has chosen, or else the first language of the browser that is here. */
function wanted(): Offered | undefined {
  const chosen = kept('localStorage', KEY);
  const all = chosen === null ? navigator.languages : [chosen];
  for (const tag of all) {
    const [main = ''] = tag.toLowerCase().split('-');
    if (main === ENGLISH.locale) return undefined;
    const found = languages.find(({ locale }) => locale === main);
    if (found) return found;
  }
  return undefined;
}

/** Fetches the texts, so that nothing is drawn in the wrong language first. */
export async function learn(): Promise<void> {
  const own = wanted();
  if (own) {
    try {
      const [texts, provider] = await own.load();
      Theme = provider;
      speak({ locale: own.locale, texts });
    } catch {
      return; // In English it can be used as well.
    }
  } else {
    Theme = Fragment;
    speak(ENGLISH);
  }
  document.documentElement.lang = spoken().locale;
}

/** `[tag, name]` of each language there is. With one there is nothing to choose. */
export const offered = (): readonly (readonly [string, string])[] => [
  [ENGLISH.locale, ENGLISH_NAME],
  ...languages.map(({ locale, name }) => [locale, name] as const),
];

export function choose(locale: string): void {
  keep('localStorage', KEY, locale);
  void learn();
}

/** Draws everything in it anew in another language. Nothing typed is lost: it is not kept here. */
export function Spoken({ children }: { readonly children: ReactNode }) {
  const { locale } = useSyncExternalStore(onSpeak, spoken);
  return <Theme key={locale}>{children}</Theme>;
}
