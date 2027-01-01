import type { ReactNode } from 'react';
import { ArrowIcon } from '../parts/icons.tsx';
import { type Entry, usePanel } from '../panel.ts';
import { isOrder } from '../fields/objects.ts';
import type { Place } from '../protocol.ts';
import { keyOf } from '../values.ts';
import { plural, t } from '../text.ts';

/** Changes of one plugin and place, in the order in which they were made. */
function grouped(entries: readonly Entry[]) {
  return [...Map.groupBy(entries, ({ draft }) => draft.place.plugin)].map(([plugin, list]) => ({
    plugin,
    places: [
      ...Map.groupBy(list, ({ draft }) =>
        // New and removed objects and their order belong to their page.
        isOrder(draft.field) || draft.field.path.startsWith('@')
          ? keyOf(draft.home)
          : keyOf(draft.place),
      ),
    ].map(([key, changes]) => ({ key, changes })),
  }));
}

function placeName(entry: Entry, titleOf: (place: Place) => string): string {
  return isOrder(entry.draft.field) || !entry.draft.field.path.startsWith('@')
    ? entry.where
    : titleOf(entry.draft.home);
}

export function changesAsText(entries: readonly Entry[]): string {
  return entries
    .map(({ draft, where, title, was, now, issue, text }) =>
      [draft.place.plugin, where, `${title}:`, was && `${was} →`, now, issue === 'unadded' && text]
        .filter(Boolean)
        .join(' '),
    )
    .join('\n');
}

/** Numbers nobody asked for, but which change as well. */
function Shifted({ count }: { readonly count: number }) {
  if (!count) return null;
  return (
    <p className="sp-help">
      {plural(
        count,
        'One more gets another number to make room. It stays in the same order.',
        '{n} more get another number to make room. They stay in the same order.',
      )}
    </p>
  );
}

/** Old and new values, grouped by plugin and place. */
export function ChangeList({
  entries,
  extra,
}: {
  readonly entries: readonly Entry[];
  /** What stands below a change, such as a decision to make. */
  readonly extra?: (entry: Entry) => ReactNode;
}) {
  const panel = usePanel();
  return (
    <div className="sp-changes">
      {grouped(entries).map(({ plugin, places }) => (
        <section key={plugin}>
          <h3>{panel.title(plugin)}</h3>
          {places.map(({ key, changes }) => (
            <div key={key}>
              {changes[0] && <h4>{placeName(changes[0], (place) => panel.titleOf(place))}</h4>}
              <ul>
                {changes.map((entry) => (
                  <li key={entry.key} data-issue={entry.issue}>
                    <span className="sp-change-title">{entry.title}</span>
                    <span className="sp-change-values">
                      {entry.was && (
                        <>
                          <del>{entry.was}</del>
                          <ArrowIcon />
                          <span className="sp-hidden">{t('becomes')}</span>
                        </>
                      )}
                      <ins>{entry.now}</ins>
                    </span>
                    {extra?.(entry)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Shifted count={panel.shifted(plugin)} />
        </section>
      ))}
    </div>
  );
}
