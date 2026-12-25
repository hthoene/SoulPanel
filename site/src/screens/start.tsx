import { ActivityTimeline } from '@slop2gether/react/activity-timeline';
import { Card } from '@slop2gether/react/card';
import { Notice } from '@slop2gether/react/notice';
import { PageHeader } from '@slop2gether/react/page-header';
import { Skeleton } from '@slop2gether/react/skeleton';
import { TextLink } from '@slop2gether/react/text-link';
import { usePart } from '../panel.ts';
import { addressOf } from '../route.ts';
import { count } from '../values.ts';

/** What waits, what there is, and what was done last. */
export function StartScreen() {
  const start = usePart((state) => state.start);
  const { waiting = [], plugins = [], log = [] } = start ?? {};
  return (
    <>
      <PageHeader
        heading={
          <span data-page-title="" tabIndex={-1}>
            Overview
          </span>
        }
        description={
          start
            ? `${count(plugins.length, { one: 'plugin', many: 'plugins' })} of ${start.server} can be set up here.`
            : 'Asking your server …'
        }
      />
      {waiting.length > 0 && (
        <Notice
          variant="info"
          label={`${count(waiting.length, { one: 'setting waits', many: 'settings wait' })} for a restart`}
        >
          <ul className="sp-plain-list">
            {waiting.map(({ text, place, path }) => (
              <li key={`${place.plugin} ${path}`}>
                <TextLink href={addressOf(place, new URLSearchParams({ at: path }))}>
                  {text}
                </TextLink>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <div className="sp-start">
        <section aria-label="Plugins" className="sp-plugins">
          {!start && [1, 2, 3].map((n) => <Skeleton key={n} variant="image" />)}
          {plugins.map(({ id, title, version, help, pages }) => (
            <Card key={id} heading={title} headingAs="h2">
              <p className="sp-help">
                {help} · {version}
              </p>
              <ul className="sp-page-links">
                {pages.map((page) => (
                  <li key={page.id}>
                    <a href={addressOf({ plugin: id, page: page.id })}>
                      <span>{page.title}</span>
                      {page.count !== undefined && <span>{page.count.toLocaleString('en')}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </section>
        {log.length > 0 && (
          <section className="sp-log">
            <h2>Last changes</h2>
            <ActivityTimeline
              items={log.map(({ id, time, text, detail }) => ({
                id,
                dateTime: '',
                time,
                event: text,
                details: detail,
              }))}
            />
          </section>
        )}
      </div>
    </>
  );
}
