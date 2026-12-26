import { locale, t } from '../text.ts';
import { ago, dayOf } from '../values.ts';

/** A day and a time, `at` in seconds since 1970. */
export function moment(at: number): string {
  const day = dayOf(at);
  if (!day) return t('Not known');
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(day);
}

/** The same for a timeline, which cannot do without a day. */
export function onTimeline(at: number): { readonly dateTime: string; readonly time?: string } {
  const day = dayOf(at);
  return day ? { dateTime: day.toISOString() } : { dateTime: EPOCH, time: ago(at) };
}

const EPOCH = new Date(0).toISOString();
