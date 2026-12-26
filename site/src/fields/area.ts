import { shapeOf } from '../read/parts.ts';
import type { Value } from '../protocol.ts';
import { textOf } from '../values.ts';
import { early, fieldKind } from './kind.ts';
import { number, plural, t } from '../text.ts';

/**
 * An area as a text: `cuboid <world> x,y,z x,y,z` or `poly2d <world> min-y max-y x,z x,z x,z …`.
 * While somebody types, parts of it are empty or no numbers; so all of them are texts here.
 */
export type Box = {
  readonly kind: 'cuboid';
  readonly world: string;
  readonly corners: readonly Corner[];
};
export type Corner = readonly [string, string, string];
export type Polygon = {
  readonly kind: 'poly2d';
  readonly world: string;
  readonly heights: readonly [string, string];
  readonly corners: readonly string[];
};

export const AXES = ['X', 'Y', 'Z'] as const;
const NO_CORNER: Corner = ['', '', ''];
export const EMPTY: Box = { kind: 'cuboid', world: '', corners: [NO_CORNER, NO_CORNER] };
/** The numbers of a place in the game are whole and have 32 bits. */
const FAR = 2 ** 31;

function readCorner(text: string): Corner | null {
  const [x, y, z, ...more] = text.split(',');
  return x === undefined || y === undefined || z === undefined || more.length ? null : [x, y, z];
}

/** `null`: a shape this site does not know. */
export function readArea(text: string): Box | Polygon | null {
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
export const part = (text: string) => text.replace(/[\s,]/g, '');

export function writeArea(area: Box | Polygon): string {
  const corners =
    area.kind === 'cuboid'
      ? area.corners.map((corner) => corner.map(part).join(','))
      : [...area.heights.map(part), ...area.corners];
  return [area.kind, area.world.replace(/\s/g, ''), ...corners].join(' ');
}

export const isWhole = (text: string) =>
  /^-?\d+$/.test(text) && Number(text) >= -FAR && Number(text) < FAR;
export const isPoint = (text: string) => {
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
export function sizeOf(area: Box | Polygon): string | undefined {
  if (area.kind !== 'cuboid' || !area.corners.flat().every(isWhole)) return undefined;
  const [a = NO_CORNER, b = NO_CORNER] = area.corners;
  const sides = a.map((one, axis) => Math.abs(Number(one) - Number(b[axis])) + 1);
  return t('{size} blocks', { size: sides.map((side) => number(side)).join(' × ') });
}

export const spaced = (corner: string) => corner.split(',').join(', ');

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
  start: () => '',
  wide: true,
  Control: early((all) => all.AreaControl),
});
