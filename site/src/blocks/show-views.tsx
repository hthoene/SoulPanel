import { Badge } from '@slop2gether/react/badge';
import { DescriptionList } from '@slop2gether/react/description-list';
import { Meter } from '@slop2gether/react/meter';
import { Metric } from '@slop2gether/react/metric';
import { Notice } from '@slop2gether/react/notice';
import { Sparkline } from '@slop2gether/react/sparkline';
import { Words } from '../parts/prose.tsx';
import type { Value } from '../protocol.ts';
import { given, list, map, maps, number, text } from '../read/parts.ts';
import { number as write, t } from '../text.ts';
import { textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { display, toneOf, valueIn } from './shown.tsx';

/** A value nobody can change here, in words. */
export function wordsOf(value: Value, unit?: string): string {
  const words =
    value === null
      ? t('none')
      : typeof value === 'boolean'
        ? value
          ? t('yes')
          : t('no')
        : typeof value === 'number' || typeof value === 'bigint'
          ? write(value)
          : textOf(value);
  return unit === undefined || value === null ? words : `${words} ${unit}`;
}

/** An explanation. */
export const TextView = display(({ has }) => (
  <Words text={text(has, 'text') ?? text(has, 'value') ?? ''} />
));

/** The same, so that it is seen. */
export const NoticeView = display(
  ({ has, block }) => {
    const tone = toneOf(has) ?? 'info';
    return (
      <Notice
        variant={tone === 'success' ? 'info' : tone}
        label={
          block.title ||
          {
            info: t('Note'),
            success: t('Note'),
            warning: t('Careful'),
            error: t('Something is wrong'),
          }[tone]
        }
      >
        <Words text={text(has, 'text') ?? text(has, 'value') ?? ''} />
      </Notice>
    );
  },
  { named: true },
);

export const factsIn = (from: Fields, name = 'facts') =>
  maps(from, name).map((fact, index) => {
    const help = text(fact, 'help');
    return {
      id: String(index),
      label: text(fact, 'title') ?? '',
      value: (
        <>
          {wordsOf(valueIn(fact), text(fact, 'unit'))}
          {help !== undefined && <span className="sp-help"> {help}</span>}
        </>
      ),
    };
  });

/** Things to know at a glance. */
export const FactsView = display(({ has }) => {
  const items = factsIn(has);
  return items.length ? (
    <DescriptionList compact items={items} />
  ) : (
    <p className="sp-help">{t('There is nothing to show yet.')}</p>
  );
});

/** In what state something is. */
export const BadgeView = display(
  ({ has, block }) => (
    <p className="sp-badge">
      {block.title && <span>{block.title}</span>}
      <Badge variant={toneOf(has) ?? 'neutral'}>{text(has, 'text') ?? wordsOf(valueIn(has))}</Badge>
    </p>
  ),
  { named: true },
);

const DIRECTIONS = ['up', 'down', 'unchanged'] as const;

/** One number, with what it was before. */
export const MetricView = display(
  ({ has, block }) => {
    const unit = text(has, 'unit');
    const before = map(has, 'compare');
    const direction = DIRECTIONS.find((one) => before && one === text(before, 'direction'));
    const course = list(has, 'course')
      .slice(-500)
      .map((one) => (typeof one === 'number' && Number.isFinite(one) ? one : null));
    return (
      <div className="sp-metric">
        <Metric
          label={block.title}
          value={wordsOf(valueIn(has), unit)}
          {...(before && {
            comparison: { text: text(before, 'text') ?? '', ...given({ direction }) },
          })}
        />
        {course.some((one) => one !== null) && (
          <Sparkline
            label={t('Course of {title}', { title: block.title })}
            values={course}
            highlightLatest
            formatValue={(value) => wordsOf(value, unit)}
          />
        )}
      </div>
    );
  },
  { named: true },
);

/** How full something is. */
export const MeterView = display(
  ({ has, block }) => {
    const value = number(has, 'value');
    const [from = 0, to = 100, unit] = [number(has, 'from'), number(has, 'to'), text(has, 'unit')];
    const good = map(has, 'good');
    const [lower, upper] = [good && number(good, 'from'), good && number(good, 'to')];
    if (value === undefined || to <= from) return <p className="sp-help">{t('Not known')}</p>;
    const shown = Math.min(Math.max(value, from), to);
    return (
      <Meter
        label={block.title}
        min={from}
        max={to}
        value={shown}
        // One beyond the scale is said as it is.
        formatValue={(one) => wordsOf(one === shown ? value : one, unit)}
        {...(good &&
          (lower !== undefined || upper !== undefined) && {
            targetRange: {
              label: text(good, 'title') ?? t('Good'),
              lower: lower ?? from,
              upper: upper ?? to,
            },
            showTargetRangeStatus: true,
          })}
      />
    );
  },
  { named: true },
);
