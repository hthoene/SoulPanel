import { Button } from '@slop2gether/react/button';
import { FormGroup } from '@slop2gether/react/form-group';
import { TextField } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import { type ClipboardEvent, useState } from 'react';
import { shapeOf } from '../read/parts.ts';
import type { Value } from '../protocol.ts';
import { textOf } from '../values.ts';
import { type ControlProps, fieldKind } from './kind.ts';
import { number, plural, t } from '../text.ts';

/**
 * An area as a text: `cuboid <world> x,y,z x,y,z` or `poly2d <world> min-y max-y x,z x,z x,z …`.
 * While somebody types, parts of it are empty or no numbers; so all of them are texts here.
 */
type Box = { readonly kind: 'cuboid'; readonly world: string; readonly corners: readonly Corner[] };
type Corner = readonly [string, string, string];
type Polygon = {
  readonly kind: 'poly2d';
  readonly world: string;
  readonly heights: readonly [string, string];
  readonly corners: readonly string[];
};

const AXES = ['X', 'Y', 'Z'] as const;
const NO_CORNER: Corner = ['', '', ''];
const EMPTY: Box = { kind: 'cuboid', world: '', corners: [NO_CORNER, NO_CORNER] };
/** The numbers of a place in the game are whole and have 32 bits. */
const FAR = 2 ** 31;

function readCorner(text: string): Corner | null {
  const [x, y, z, ...more] = text.split(',');
  return x === undefined || y === undefined || z === undefined || more.length ? null : [x, y, z];
}

/** `null`: a shape this site does not know. */
function readArea(text: string): Box | Polygon | null {
  if (!text) return EMPTY;
  const [kind, world = '', ...rest] = text.split(' ');
  const [first = '', second = '', ...corners] = rest;
  if (kind === 'cuboid' && rest.length === 2) {
    const [a, b] = [readCorner(first), readCorner(second)];
    return a && b && { kind, world, corners: [a, b] };
  }
  if (kind === 'poly2d' && rest.length >= 2) {
    return { kind, world, heights: [first, second], corners };
  }
  return null;
}

/** What separates the parts cannot stand in one of them. */
const part = (text: string) => text.replace(/[\s,]/g, '');

function writeArea(area: Box | Polygon): string {
  const corners =
    area.kind === 'cuboid'
      ? area.corners.map((corner) => corner.map(part).join(','))
      : [...area.heights.map(part), ...area.corners];
  return [area.kind, area.world.replace(/\s/g, ''), ...corners].join(' ');
}

const isWhole = (text: string) =>
  /^-?\d+$/.test(text) && Number(text) >= -FAR && Number(text) < FAR;
const isPoint = (text: string) => {
  const parts = text.split(',');
  return parts.length === 2 && parts.every(isWhole);
};

function wrong(area: Box | Polygon): string | undefined {
  if (!area.world) return t('Type the world, such as minecraft:overworld.');
  if (area.kind === 'cuboid') {
    const index = area.corners.findIndex((corner) => !corner.every(isWhole));
    return index < 0
      ? undefined
      : index
        ? t('The second corner needs three whole numbers.')
        : t('The first corner needs three whole numbers.');
  }
  if (!area.heights.every(isWhole)) return t('The lowest and highest block are whole numbers.');
  const line = area.corners.findIndex((corner) => !isPoint(corner));
  if (line >= 0)
    return t('Corner {number} needs two whole numbers, such as 10, -5.', { number: line + 1 });
  return area.corners.length < 3 ? t('An area needs at least three corners.') : undefined;
}

/** How large it is, once that can be said. */
function sizeOf(area: Box | Polygon): string | undefined {
  if (area.kind !== 'cuboid' || !area.corners.flat().every(isWhole)) return undefined;
  const [a = NO_CORNER, b = NO_CORNER] = area.corners;
  const sides = a.map((one, axis) => Math.abs(Number(one) - Number(b[axis])) + 1);
  return t('{size} blocks', { size: sides.map((side) => number(side)).join(' × ') });
}

const spaced = (corner: string) => corner.split(',').join(', ');

function show(_: unknown, value: Value): string {
  const text = textOf(value);
  const area = text ? readArea(text) : null;
  if (!area) return text || t('empty');
  const world = area.world || '…';
  if (area.kind === 'cuboid') {
    const [from, to] = area.corners.map((corner) => corner.map((one) => one || '…').join(', '));
    return t('{world}: {from} to {to}', { world, from, to });
  }
  const [from, to] = area.heights.map((one) => one || '…');
  return plural(
    area.corners.length,
    '{world}: {n} corner, from height {from} to {to}',
    '{world}: {n} corners, from height {from} to {to}',
    { world, from, to },
  );
}

function AreaControl({ field, value, set, id, ...props }: ControlProps) {
  const text = textOf(value);
  const area = readArea(text);
  const isWrong = props['aria-invalid'] === true;
  const [lines, setLines] = useState<{ readonly text: string; readonly of: string }>();

  if (!area) {
    return (
      <div className="sp-area">
        <code>{text}</code>
        <p className="sp-help">
          {t('This site cannot draw an area of this shape. It stays as it is.')}
        </p>
        <Button id={id} onClick={() => set(writeArea(EMPTY))}>
          {t('Set two corners instead')}
        </Button>
      </div>
    );
  }

  const change = (next: Box | Polygon) => {
    const written = writeArea(next);
    const isEmpty = written === writeArea(EMPTY);
    set(isEmpty && field.optional ? null : isEmpty ? '' : written);
    return written;
  };
  const line = (own: string, setOwn: (text: string) => void, bad: boolean) => ({
    value: own,
    spellCheck: false,
    autoComplete: 'off',
    'aria-invalid': (isWrong && bad) || undefined,
    onChange: (event: { currentTarget: { value: string } }) => setOwn(event.currentTarget.value),
  });
  const world = (
    <label className="sp-part">
      <span>{t('World')}</span>
      <TextField
        id={id}
        placeholder="minecraft:overworld"
        aria-describedby={props['aria-describedby']}
        {...line(area.world, (own) => change({ ...area, world: own }), !area.world)}
      />
    </label>
  );

  if (area.kind === 'poly2d') {
    const { heights, corners } = area;
    const typed = corners.map(spaced).join('\n');
    const setHeight = (index: number) => (own: string) =>
      change({
        ...area,
        heights: index ? [heights[0], part(own)] : [part(own), heights[1]],
      });
    return (
      <div className="sp-area">
        {world}
        {heights.map((height, index) => (
          <label key={index} className="sp-part" data-half="">
            <span>{index ? t('Highest block (Y)') : t('Lowest block (Y)')}</span>
            <TextField {...line(height, setHeight(index), !isWhole(height))} />
          </label>
        ))}
        <label className="sp-part">
          <span>{t('Corners, one in a line: X, Z')}</span>
          <Textarea
            rows={3}
            autoGrow
            {...line(
              lines?.of === text ? lines.text : typed,
              (own) => {
                const points = own
                  .split('\n')
                  .map((one) => one.trim().replace(/\s*[,\s]\s*/g, ','))
                  .filter(Boolean);
                setLines({ text: own, of: change({ ...area, corners: points }) });
              },
              !corners.every(isPoint) || corners.length < 3,
            )}
          />
        </label>
      </div>
    );
  }

  const setCorner = (index: number, corner: Corner) =>
    change({ ...area, corners: area.corners.map((old, i) => (i === index ? corner : old)) });
  // The game copies a place as one text, also with parts of a block.
  const paste = (event: ClipboardEvent, index: number) => {
    const copied = event.clipboardData.getData('text').match(/-?\d+(\.\d+)?/g);
    if (!copied || copied.length < 3) return;
    event.preventDefault();
    const [x = '', y = '', z = ''] = copied.map((one) => String(Math.floor(Number(one))));
    setCorner(index, [x, y, z]);
  };
  return (
    <div className="sp-area">
      {world}
      {area.corners.map((corner, index) => (
        <FormGroup key={index} legend={index ? t('Second corner') : t('First corner')}>
          <div className="sp-axes">
            {AXES.map((axis, at) => (
              <label key={axis} className="sp-part">
                <span>{axis}</span>
                <TextField
                  aria-label={
                    index
                      ? t('{axis} of the second corner', { axis })
                      : t('{axis} of the first corner', { axis })
                  }
                  onPaste={(event) => paste(event, index)}
                  {...line(
                    corner[at] ?? '',
                    (own) => {
                      const [x, y, z] = corner.map((old, i) => (i === at ? part(own) : old));
                      setCorner(index, [x ?? '', y ?? '', z ?? '']);
                    },
                    !isWhole(corner[at] ?? ''),
                  )}
                />
              </label>
            ))}
          </div>
        </FormGroup>
      ))}
      <p className="sp-help" role="status">
        {sizeOf(area) ?? t('Two opposite corners. Both blocks belong to the area.')}
      </p>
      {field.optional && value !== null && (
        <Button aria-label={t('Remove {title}', { title: field.title })} onClick={() => set(null)}>
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}

/** A part of a world: a box between two corners, or an outline between two heights. */
export const area = fieldKind({
  read: (raw, base) => (shapeOf(raw).kind === 'area' ? base : null),
  show,
  mistake: (_, value) => {
    const text = textOf(value);
    const known = readArea(text);
    // Only the owner can check what is not known here.
    return known ? wrong(known) : undefined;
  },
  wide: true,
  Control: AreaControl,
});
