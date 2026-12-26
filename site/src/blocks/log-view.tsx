import { ActivityTimeline } from '@slop2gether/react/activity-timeline';
import { maps, number, text } from '../read/parts.ts';
import { locale, t } from '../text.ts';
import { ago } from '../values.ts';
import { display } from './shown.tsx';

const MOST = 100;

/** What has happened, the newest first. */
export default display(({ has }) => {
  const entries = maps(has, 'entries').slice(0, MOST);
  if (!entries.length) return <p className="sp-help">{t('Nothing has happened yet.')}</p>;
  return (
    <ActivityTimeline
      locale={locale()}
      items={entries.map((entry, index) => {
        const at = number(entry, 'at') ?? 0;
        return {
          id: text(entry, 'id') ?? `${at} ${index}`,
          dateTime: new Date(at * 1000).toISOString(),
          time: ago(at),
          event: text(entry, 'text') ?? '',
          details: text(entry, 'detail'),
        };
      })}
    />
  );
});
