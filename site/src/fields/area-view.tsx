import { Button } from '@slop2gether/react/button';
import { FormGroup } from '@slop2gether/react/form-group';
import { TextField } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import { type ClipboardEvent, useState } from 'react';
import { textOf } from '../values.ts';
import {
  AXES,
  type Box,
  type Corner,
  EMPTY,
  isPoint,
  isWhole,
  part,
  type Polygon,
  readArea,
  sizeOf,
  spaced,
  writeArea,
} from './area.ts';
import { FromGame } from './here.tsx';
import type { ControlProps } from './kind.ts';
import { t } from '../text.ts';

export function AreaControl({ field, value, set, id, ...props }: ControlProps) {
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
      <div className="sp-actions">
        <FromGame what="selection" title={field.title} set={set} />
        {field.optional && value !== null && (
          <Button
            aria-label={t('Remove {title}', { title: field.title })}
            onClick={() => set(null)}
          >
            {t('Remove')}
          </Button>
        )}
      </div>
    </div>
  );
}
