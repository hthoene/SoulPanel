import { BarChart } from '@slop2gether/react/bar-chart';
import { Heatmap } from '@slop2gether/react/heatmap';
import { LineChart } from '@slop2gether/react/line-chart';
import { list, maps, text } from '../read/parts.ts';
import { locale, t } from '../text.ts';
import { dayOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { display } from './shown.tsx';
import { wordsOf } from './show-views.tsx';

const MOST_SERIES = 5;
const MOST_POINTS = 500;
/** A table of days and hours has more rows than lines in one picture. */
const MOST_ROWS = 31;

const seriesOf = (from: Fields, most: number) =>
  maps(from, 'series')
    .slice(0, most)
    .map((one) => ({
      label: text(one, 'title') ?? '',
      values: list(one, 'values')
        .slice(-MOST_POINTS)
        .map((value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)),
    }));

/** Four steps from the least to the most, for colours. */
function scaleOf(values: readonly number[], unit: string | undefined) {
  const [least, most] = [Math.min(...values), Math.max(...values)];
  const step = (most - least || 1) / 4;
  const band = (index: number) => {
    const from = least + step * index;
    return { from, label: wordsOf(Number(from.toPrecision(3)), unit) };
  };
  return [band(0), band(1), band(2), band(3)] as const;
}

/** A course, a comparison, or values by two things such as day and hour. */
export default display(({ has, block }) => {
  const unit = text(has, 'unit');
  const look = text(has, 'look');
  const formatValue = (value: number) => wordsOf(value, unit);
  const labels = list(has, 'labels').slice(-MOST_POINTS);
  const times = list(has, 'times').slice(-MOST_POINTS);
  const series = seriesOf(has, look === 'heatmap' ? MOST_ROWS : MOST_SERIES);
  const all = series.flatMap(({ values }) => values).filter((value) => value !== null);
  if (!all.length) return <p className="sp-help">{t('There is nothing to show yet.')}</p>;

  const when = new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeStyle: 'short' });
  const nameAt = (index: number): string => {
    const [label, time] = [labels[index], times[index]];
    if (typeof label === 'string') return label;
    const day = typeof time === 'number' ? dayOf(time) : undefined;
    return day ? when.format(day) : String(index + 1);
  };

  if (look === 'heatmap') {
    const count = Math.max(...series.map(({ values }) => values.length));
    return (
      <Heatmap
        caption={block.title}
        rowHeading={text(has, 'row-title') ?? ''}
        columns={Array.from({ length: count }, (_, index) => nameAt(index))}
        rows={series}
        scale={scaleOf(all, unit)}
        format={formatValue}
      />
    );
  }
  if (look === 'bars') {
    const bars = series.map(({ label, values }) => ({
      label,
      items: values.map((value, index) => ({ id: String(index), label: nameAt(index), value })),
    }));
    const [only] = bars;
    return only && bars.length === 1 ? (
      <BarChart items={only.items} formatValue={formatValue} />
    ) : (
      <BarChart series={bars} formatValue={formatValue} />
    );
  }
  const lines = series.map(({ label, values }) => ({
    label,
    items: values.map((value, index) => {
      const time = times[index];
      const day = typeof time === 'number' ? dayOf(time) : undefined;
      return { time: day?.getTime() ?? index, label: nameAt(index), value };
    }),
  }));
  const [only] = lines;
  return only && lines.length === 1 ? (
    <LineChart label={block.title} items={only.items} formatValue={formatValue} interactive />
  ) : (
    <LineChart label={block.title} series={lines} formatValue={formatValue} interactive />
  );
});
