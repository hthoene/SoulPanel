import { useEffect, useState } from 'react';
import { fetched } from './fetched.ts';

/** Something in a file of its own. `load` tries once, `ready` gives it as soon as it was here. */
export type Separate<T> = { readonly load: () => Promise<T>; readonly ready: () => T | undefined };

export function separate<T>(load: () => Promise<T>): Separate<T> {
  let found: T | undefined;
  return { load: async () => (found ??= await load()), ready: () => found };
}

/**
 * Fetches it and draws again when it is here. Not with `lazy`: React shows what has waited there
 * 300 ms later, unless something else comes meanwhile.
 */
export function useSeparate<T>(file: Separate<T>, isWanted = true): T | undefined {
  const [, setHere] = useState(false);
  useEffect(() => {
    if (isWanted && !file.ready()) void fetched(file.load).then(() => setHere(true));
  }, [file, isWanted]);
  return file.ready();
}
