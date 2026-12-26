import { Card } from '@slop2gether/react/card';
import { DescriptionList } from '@slop2gether/react/description-list';
import { useMemo } from 'react';
import { usePart } from '../panel.ts';
import { addressOf } from '../route.ts';
import { keyOf } from '../values.ts';
import type { BlockProps } from './kind.ts';
import { type MapBlock, readContent, type Shape } from './map.ts';
import { t } from '../text.ts';

const WIDTH = 320;
const HEIGHT = 200;

/** Steps of the grid that leave a readable distance between its lines. */
function stepFor(blocks: number): number {
  const power = 10 ** Math.floor(Math.log10(blocks));
  return [1, 2, 5, 10].map((n) => n * power).find((step) => blocks / step <= 5) ?? 10 * power;
}

function lines(from: number, length: number, step: number): number[] {
  const first = Math.ceil(from / step) * step;
  return Array.from(
    { length: Math.floor((from + length - first) / step) + 1 },
    (_, i) => first + i * step,
  );
}

/** The shapes of a world seen from above, north at the top, with the object of the page marked. */
export default function MapView({ block, place }: BlockProps<MapBlock>) {
  const value = usePart((state) => state.values[keyOf(place)]?.get(block.content)?.value);
  const { shapes, facts } = useMemo(() => readContent(value), [value]);
  const own = shapes.find(({ id }) => id === place.object);
  if (!own) return null;
  const size = [
    Math.max(own.to[0] - own.from[0], 1),
    Math.max(own.to[1] - own.from[1], 1),
  ] as const;
  const scale = Math.min(WIDTH / (size[0] * 1.6), HEIGHT / (size[1] * 1.6));
  const [wide, high] = [WIDTH / scale, HEIGHT / scale];
  const left = (own.from[0] + own.to[0] - wide) / 2;
  const top = (own.from[1] + own.to[1] - high) / 2;
  const step = stepFor(wide);
  const box = ({ from, to }: Shape) => ({
    x: (from[0] - left) * scale,
    y: (from[1] - top) * scale,
    width: Math.max((to[0] - from[0]) * scale, 3),
    height: Math.max((to[1] - from[1]) * scale, 3),
  });
  const area = ({ from, to }: Shape) => (to[0] - from[0]) * (to[1] - from[1]);
  const others = shapes.filter((shape) => shape !== own).sort((a, b) => area(b) - area(a));

  const draw = (shape: Shape, className: string) => {
    const at = box(shape);
    const fits = at.width > shape.title.length * 6.2 + 8 && at.height > 18;
    return (
      <g className={className}>
        <title>{shape.title}</title>
        <rect {...at} rx="1" />
        {fits && (
          <text x={Math.max(at.x, 0) + 5} y={Math.max(at.y, 0) + 14}>
            {shape.title}
          </text>
        )}
      </g>
    );
  };

  return (
    <Card id={block.id} heading={block.title} headingAs="h2">
      <svg
        className="sp-map"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-label={t('{title} and what is around it', { title: own.title })}
      >
        <g className="sp-map-grid" aria-hidden="true">
          {lines(left, wide, step).map((x) => (
            <g key={`x${x}`}>
              <path d={`M${(x - left) * scale} 0V${HEIGHT}`} />
              <text x={(x - left) * scale + 3} y={HEIGHT - 4}>
                {x}
              </text>
            </g>
          ))}
          {lines(top, high, step).map((z) => (
            <path key={`z${z}`} d={`M0 ${(z - top) * scale}H${WIDTH}`} />
          ))}
        </g>
        {others
          .filter((shape) => area(shape) >= area(own))
          .map((shape) => (
            <a key={shape.id} href={addressOf({ ...place, object: shape.id })}>
              {draw(shape, 'sp-map-other')}
            </a>
          ))}
        {draw(own, 'sp-map-own')}
        {others
          .filter((shape) => area(shape) < area(own))
          .map((shape) => (
            <a key={shape.id} href={addressOf({ ...place, object: shape.id })}>
              {draw(shape, 'sp-map-other')}
            </a>
          ))}
      </svg>
      <DescriptionList
        compact
        items={facts.map(({ title, text }) => ({ id: title, label: title, value: text }))}
      />
    </Card>
  );
}
