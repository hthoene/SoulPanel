import { locale } from '../text.ts';

/** A day and a time, `at` in seconds since 1970. */
export const moment = (at: number): string =>
  new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(at * 1000);
