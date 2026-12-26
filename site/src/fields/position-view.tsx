import { Button } from '@slop2gether/react/button';
import { TextField } from '@slop2gether/react/text-field';
import { type ClipboardEvent, useState } from 'react';
import type { Value } from '../protocol.ts';
import { t } from '../text.ts';
import { readNumber, record, textOf, typable } from '../values.ts';
import { FromGame } from './here.tsx';
import type { ControlProps } from './kind.ts';
import { NameInput } from './named-view.tsx';
import type { PositionField } from './position.ts';

const AXES = ['x', 'y', 'z'] as const;

export default function PositionControl({
  field,
  value,
  set,
  id,
  names,
  ...props
}: ControlProps<PositionField>) {
  const own = record(value);
  const [typed, setTyped] = useState<{
    readonly name: string;
    readonly text: string;
    readonly value: Value;
  }>();
  const isWrong = props['aria-invalid'] === true;
  const change = (part: Readonly<Record<string, Value>>) => {
    const all = Object.entries({ ...own, ...part }).filter(([, one]) => one !== null && one !== '');
    set(all.length || !field.optional ? Object.fromEntries(all) : null);
  };
  // The game copies a place as one text.
  const paste = (event: ClipboardEvent) => {
    const copied = event.clipboardData.getData('text').match(/-?\d+(\.\d+)?/g);
    if (!copied || copied.length < 3) return;
    event.preventDefault();
    const [x = 0, y = 0, z = 0, yaw, pitch] = copied.map(Number);
    change({
      x,
      y,
      z,
      ...(field.turned && yaw !== undefined && pitch !== undefined && { yaw, pitch }),
    });
  };
  const line = (name: string, label: string, isNeeded: boolean) => {
    const now = own[name] ?? null;
    return (
      <label key={name} className="sp-part">
        <span>{label}</span>
        <TextField
          id={name === 'x' ? id : undefined}
          aria-describedby={name === 'x' ? props['aria-describedby'] : undefined}
          aria-invalid={
            (isWrong && typeof now !== 'number' && (isNeeded || now !== null)) || undefined
          }
          inputMode="decimal"
          autoComplete="off"
          // What somebody types stays as it is, such as 1. on the way to 1.5.
          value={typed?.name === name && typed.value === now ? typed.text : typable(now)}
          onPaste={paste}
          onBlur={() => setTyped(undefined)}
          onChange={(event) => {
            const text = event.currentTarget.value;
            const next = text === '' ? null : readNumber(text);
            setTyped({ name, text, value: next });
            change({ [name]: next });
          }}
        />
      </label>
    );
  };
  return (
    <div className="sp-area">
      <div className="sp-axes">{AXES.map((axis) => line(axis, axis.toUpperCase(), true))}</div>
      {!field.plain && (
        <label className="sp-part">
          <span>{t('World')}</span>
          <NameInput
            id={`${id}-world`}
            of="world"
            title={t('World')}
            value={textOf(own.world)}
            names={names}
            aria-invalid={(isWrong && !own.world) || undefined}
            set={(world) => change({ world })}
          />
        </label>
      )}
      {field.turned && (
        <div className="sp-axes" data-two="">
          {line('yaw', t('Turn (yaw)'), false)}
          {line('pitch', t('Tilt (pitch)'), false)}
        </div>
      )}
      <div className="sp-actions">
        <FromGame
          what="position"
          title={field.title}
          set={(here) => {
            const { x, y, z, world, yaw, pitch } = record(here);
            change({
              x: x ?? null,
              y: y ?? null,
              z: z ?? null,
              ...(!field.plain && { world: world ?? null }),
              ...(field.turned && { yaw: yaw ?? null, pitch: pitch ?? null }),
            });
          }}
        />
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
