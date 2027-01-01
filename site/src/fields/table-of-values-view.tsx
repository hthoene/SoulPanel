import { Button } from '@slop2gether/react/button';
import { Disclosure } from '@slop2gether/react/disclosure';
import { IconButton } from '@slop2gether/react/icon-button';
import { TextField } from '@slop2gether/react/text-field';
import { useId, useRef } from 'react';
import { RemoveIcon } from '../parts/icons.tsx';
import type { Value } from '../protocol.ts';
import { record } from '../values.ts';
import { t } from '../text.ts';
import type { ControlProps } from './kind.ts';
import { Part, startOf } from './part.tsx';
import { mistake, show } from './register.ts';
import type { MapField } from './table-of-values.ts';
import { UnaddedIn, useUnadded } from './unadded.tsx';

export default function MapControl({
  field,
  place,
  value,
  names,
  set,
  id,
  ...props
}: ControlProps<MapField>) {
  const { of, most, nameTitle = t('Name') } = field;
  const own = record(value);
  const all = Object.entries(own);
  const { text: name, type: setName, move } = useUnadded();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const problem = useId();
  const plain = name.trim();
  const isTaken = Object.hasOwn(own, plain);
  const isFolded = ['record', 'table-of-values', 'list'].includes(of.kind);

  const change = (next: readonly (readonly [string, Value])[]) =>
    set(next.length || !field.optional ? Object.fromEntries(next) : null);

  function add() {
    if (!plain || isTaken || all.length >= most) return;
    change([...all, [plain, startOf(of)]]);
    setName('');
    setTimeout(() =>
      list.current
        ?.querySelector<HTMLElement>('.sp-entry:last-of-type :is(input, textarea, select)')
        ?.focus(),
    );
  }

  return (
    <div className="sp-list">
      <div ref={list} className="sp-map-rows" role="group" aria-label={field.title}>
        {all.map(([key, one]) => {
          const part = (
            <UnaddedIn part={key}>
              <Part
                field={{ ...of, title: key }}
                place={place}
                value={one}
                names={names}
                bare={isFolded}
                tell={props['aria-invalid'] === true && mistake(of, one) !== undefined}
                set={(next, more) =>
                  set(
                    Object.fromEntries(
                      all.map(([other, old]) => [other, other === key ? next : old]),
                    ),
                    more,
                  )
                }
              />
            </UnaddedIn>
          );
          return (
            <div key={key} className="sp-entry">
              {isFolded ? (
                <Disclosure summary={`${key} · ${show(of, one, names)}`}>{part}</Disclosure>
              ) : (
                part
              )}
              <IconButton
                label={t('Remove {title}', { title: key })}
                onClick={() => {
                  change(all.filter(([other]) => other !== key));
                  move((part) => (part === key ? undefined : part));
                  input.current?.focus();
                }}
              >
                <RemoveIcon />
              </IconButton>
            </div>
          );
        })}
      </div>
      {(all.length < most || name !== '') && (
        <div className="sp-add" data-unadded={plain ? '' : undefined}>
          <TextField
            ref={input}
            id={id}
            aria-label={t('{name} to add to {title}', { name: nameTitle, title: field.title })}
            aria-describedby={isTaken ? problem : props['aria-describedby']}
            aria-invalid={isTaken || undefined}
            placeholder={nameTitle}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              add();
            }}
          />
          <Button
            aria-disabled={!plain || isTaken || all.length >= most || undefined}
            onClick={add}
          >
            {t('Add')}
          </Button>
          <p id={problem} className="sp-problem" role="status">
            {isTaken && t('There is “{name}” already.', { name: plain })}
          </p>
        </div>
      )}
    </div>
  );
}
