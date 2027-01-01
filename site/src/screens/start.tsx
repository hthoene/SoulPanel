import { ActivityTimeline } from '@slop2gether/react/activity-timeline';
import { Card } from '@slop2gether/react/card';
import { EmptyState } from '@slop2gether/react/empty-state';
import { Notice } from '@slop2gether/react/notice';
import { PageHeader } from '@slop2gether/react/page-header';
import { Skeleton } from '@slop2gether/react/skeleton';
import { TextLink } from '@slop2gether/react/text-link';
import { createElement, useEffect } from 'react';
import { dress } from '../fetched.ts';
import { separate, useSeparate } from '../separate.ts';
import { drawCardLater } from '../parts/draw-later.ts';
import { usePanel, usePart } from '../panel.ts';
import { addressOf, ownAddress } from '../route.ts';
import { onTimeline } from './moment.ts';
import { ownPages } from './own-pages.ts';
import { ago } from '../values.ts';
import { number, plural, t } from '../text.ts';

const workList = separate(async () => {
  const [file] = await Promise.all([import('./work-list.tsx'), dress('more')]);
  return file.default;
});

const skeletons = [1, 2, 3].map((n) => <Skeleton key={n} variant="image" />);

/** What waits, what there is, and what was done last. */
export function StartScreen() {
  const panel = usePanel();
  const start = usePart((state) => state.start);
  const log = usePart((state) => state.log);
  const { waiting = [], plugins = [] } = start ?? {};
  const hasWork = usePart((state) => state.work.length > 0);
  const toDecide = usePart((state) => state.toDecide);
  const isKnown = start !== undefined;
  // What is said above the plugins would push them down, so all of it comes at once.
  const isComplete = usePart((state) => state.isLookedAt) && isKnown;
  const WorkList = useSeparate(workList, isComplete && hasWork);
  useEffect(() => {
    if (isKnown) void panel.loadLog();
  }, [panel, isKnown]);
  return (
    <>
      <PageHeader
        heading={
          <span data-page-title="" tabIndex={-1}>
            {t('Overview')}
          </span>
        }
        description={
          start
            ? plural(
                plugins.filter(({ pages }) => pages.length).length,
                '{n} plugin of {server} can be set up here.',
                '{n} plugins of {server} can be set up here.',
                { server: start.server },
              )
            : t('Asking your server …')
        }
      />
      {isComplete && toDecide > 0 && (
        <Notice
          variant="info"
          label={plural(
            toDecide,
            '{n} proposal waits for your decision',
            '{n} proposals wait for your decision',
          )}
        >
          <TextLink href={ownAddress('proposals')}>{t('Look at them')}</TextLink>
        </Notice>
      )}
      {isComplete && waiting.length > 0 && (
        <Notice
          variant="info"
          label={plural(
            waiting.length,
            '{n} setting waits for a restart',
            '{n} settings wait for a restart',
          )}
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
      {/* The list of work comes in a file of its own, and the plugins stand below it. */}
      {isComplete && hasWork && !WorkList ? (
        <div className="sp-plugins">{skeletons}</div>
      ) : (
        <>
          {isComplete && hasWork && WorkList && createElement(WorkList)}
          <div className="sp-start" data-waits={log ? undefined : ''}>
            <section aria-label={t('Plugins')} className="sp-plugins">
              {isComplete && !plugins.length && (
                <EmptyState
                  heading={t('No plugin has pages yet')}
                  description={t(
                    'Plugins that can be set up here appear by themselves as soon as they are on your server.',
                  )}
                />
              )}
              {!isComplete && skeletons}
              {(isComplete ? plugins : []).map(
                ({ id, title, version, help, state, pages, settings }) => (
                  <Card key={id} ref={drawCardLater} heading={title} headingAs="h2">
                    <p className="sp-help">{[help, version].filter(Boolean).join(' · ')}</p>
                    {state && <p>{state}</p>}
                    <ul className="sp-page-links">
                      {pages.map((page) => (
                        <li key={page.id}>
                          <a href={addressOf({ plugin: id, page: page.id })}>
                            <span>{page.title}</span>
                            {page.count !== undefined && <span>{number(page.count)}</span>}
                          </a>
                        </li>
                      ))}
                      {settings.size > 0 && (
                        <li>
                          <a
                            href={ownAddress('settings-file', new URLSearchParams({ plugin: id }))}
                          >
                            <span>{t('Settings as a file')}</span>
                          </a>
                        </li>
                      )}
                    </ul>
                  </Card>
                ),
              )}
            </section>
            {log !== undefined && log.length > 0 && (
              <section className="sp-log">
                <h2>{t('Last changes')}</h2>
                <ActivityTimeline
                  items={log.map(({ id, at, person, text, detail }) => ({
                    id,
                    ...onTimeline(at),
                    time: ago(at),
                    event: [person, text].filter(Boolean).join(' · '),
                    details: detail?.replaceAll('\n', '; '),
                  }))}
                />
                {ownPages(panel).includes('log') && (
                  <TextLink href={ownAddress('log')}>{t('The whole log')}</TextLink>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </>
  );
}
