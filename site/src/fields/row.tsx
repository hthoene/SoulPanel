import { Button } from '@slop2gether/react/button';
import { memo } from 'react';
import { LockIcon } from '../parts/icons.tsx';
import { type Entry, usePanel } from '../panel.ts';
import type { Field } from '../protocol.ts';
import { show } from '../values.ts';
import { ControlOf, isNamed, isWide } from './controls.tsx';
import { anchorOf, useField, type Where } from './use-field.ts';

type Props = Where & {
  readonly field: Field;
  /** The key in the file adds nothing where the title already is the key. */
  readonly bare?: boolean;
};

/** A setting with its explanation, its control and everything that can be said about its value. */
export const FieldRow = memo(function FieldRow({ field, bare, ...where }: Props) {
  const { key, value, now, entry, set } = useField(where, field);
  const panel = usePanel();
  const id = anchorOf(where.place, field.path);
  const locked = field.missing !== undefined;
  const notes = [
    !bare && <code key="path">{field.path}</code>,
    field.default !== undefined && !entry && now && !Object.is(now.value, field.default) && (
      <span key="default">Default: {show(field, field.default)}</span>
    ),
    now?.stored !== undefined && !entry && (
      <span key="stored" data-strong="">
        Waits for a restart. Until then: {show(field, now.stored)}
      </span>
    ),
    field.counts === 'restart' && now?.stored === undefined && (
      <span key="counts">Counts after a restart</span>
    ),
    field.mark === 'power' && !locked && <span key="mark">Asks for your yes in the game</span>,
  ].filter(Boolean);
  const problem = entry && (entry.issue === 'mistake' || entry.issue === 'refused');
  const describedBy = [
    field.help && `${id}-help`,
    notes.length > 0 && `${id}-notes`,
    problem && `${id}-problem`,
  ]
    .filter(Boolean)
    .join(' ');

  const Title = isNamed(field) || locked ? 'span' : 'label';
  return (
    <div
      className="sp-field"
      id={`${id}-row`}
      data-changed={entry ? '' : undefined}
      data-wide={isWide(field) && !locked ? '' : undefined}
      data-kind={field.kind}
    >
      <div className="sp-field-text">
        <div className="sp-field-title">
          <Title id={`${id}-title`} {...(Title === 'label' && { htmlFor: id })}>
            {field.title}
          </Title>
          {entry && entry.issue !== 'conflict' && (
            <span className="sp-was">
              <span>{field.kind === 'people' ? 'Changed' : `was ${entry.was}`}</span>
              <TextButton label={`Undo the change of ${field.title}`} onClick={entry.undo}>
                Undo
              </TextButton>
            </span>
          )}
        </div>
        {field.help && (
          <p className="sp-help" id={`${id}-help`}>
            {field.help}
          </p>
        )}
        {notes.length > 0 && (
          <p className="sp-notes" id={`${id}-notes`}>
            {notes}
          </p>
        )}
      </div>
      <div className="sp-field-control">
        {locked ? (
          <span className="sp-locked">
            <LockIcon />
            <span>{field.kind === 'secret' ? 'Is set' : show(field, value)}</span>
          </span>
        ) : (
          <ControlOf
            field={field}
            value={value}
            present={now?.value ?? null}
            set={set}
            id={id}
            describedBy={describedBy || undefined}
            invalid={problem ?? false}
          />
        )}
      </div>
      {problem && (
        <p className="sp-problem" id={`${id}-problem`}>
          {entry.text}
        </p>
      )}
      {entry?.issue === 'conflict' && (
        <Conflict entry={entry} keep={() => panel.keepMine(key)} take={() => panel.undo(key)} />
      )}
    </div>
  );
});

/** Somebody else was faster: both values, and one press decides. */
export function Conflict({
  entry,
  keep,
  take,
}: {
  readonly entry: Entry;
  readonly keep: () => void;
  readonly take: () => void;
}) {
  const { draft, theirs, text, now, title } = entry;
  return (
    <div className="sp-conflict" role="group" aria-label={`Decide about ${title}`}>
      <p>
        <strong>Somebody else has changed this.</strong> {text}
      </p>
      <dl>
        <div>
          <dt>Yours</dt>
          <dd>{now}</dd>
          <Button onClick={keep}>Keep mine</Button>
        </div>
        <div>
          <dt>Now on the server</dt>
          <dd>{show(draft.field, theirs?.value)}</dd>
          <Button onClick={take}>Take theirs</Button>
        </div>
      </dl>
    </div>
  );
}

/** A small command inside a line of text, with a large area to hit. */
export function TextButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: string;
}) {
  return (
    <button type="button" className="sp-text-button" aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}
