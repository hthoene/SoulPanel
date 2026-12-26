/** Made by `build.mjs` from the files in `lang/`. */
declare module 'languages' {
  import type { ComponentType, PropsWithChildren } from 'react';

  export type Offered = {
    readonly locale: string;
    /** As those who speak it call it. */
    readonly name: string;
    /** The texts of the site (`Dictionary` of `text.ts`), and what gives those of the theme to everything in it. */
    readonly load: () => Promise<
      readonly [
        Readonly<Record<string, string | Partial<Record<Intl.LDMLPluralRule, string>>>>,
        ComponentType<PropsWithChildren>,
      ]
    >;
  };
  /** All languages besides English that are delivered. */
  export const languages: readonly Offered[];
}
