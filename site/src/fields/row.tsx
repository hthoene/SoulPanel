import { Button } from '@slop2gether/react/button';
import { memo, useMemo } from 'react';
import { LockIcon } from '../parts/icons.tsx';
import { type Entry, usePanel } from '../panel.ts';
import type { Field, Names } from '../protocol.ts';
import { same } from '../values.ts';
import { kindOf, show } from './register.ts';
import { anchorOf, useField, type Where } from './use-field.ts';

type Props = Where & {
  readonly field: Field;
  /** The key in the file adds nothing where the title already is the key. */
  readonly bare?: boolean;
  /** Nothing on this page may be changed. */
  readonly fixed?: boolean;
};

const COUNTS: Readonly<Record<Field['counts'], string>> = {
  now: '',
  reload: 'Counts after the plugin is reloaded',
  restart: 'Counts after a restart',
  unknown: 'It is not known when a change counts',
};

/** A setting with its explanation, its control and everything that can be said about its value. */
export const FieldRow = memo(function FieldRow({ field, bare, fixed, ...where }: Props) {
  const { key, value, now, draft, entry, set } = useField(where, field);
  const names: Names = useMemo(
    () => new Map([...(now?.names ?? []), ...(draft?.names ?? [])]),
    [now?.names, draft?.names],
  );
  const panel = usePanel();
  const id = anchorOf(where.place, field.path);
  const kind = kindOf(field);
  const Control = kind?.Control;
  const isPower = field.mark === 'power';
  const locked =
    fixed === true ||
    field.missing !== undefined ||
    field.mark === 'locked' ||
    Control === undefined;
  const notes = [
    !bare && <code key="path">{field.path}</code>,
    field.default !== undefined && !entry && now && !same(now.value, field.default) && (
      <span key="default">Default: {show(field, field.default)}</span>
    ),
    now?.until !== undefined && !entry && (
      <span key="until" data-strong="">
        {field.counts === 'reload' ? 'Waits until the plugin is reloaded' : 'Waits for a restart'}.
        Until then: {show(field, now.until, names)}
      </span>
    ),
    COUNTS[field.counts] && now?.until === undefined && (
      <span key="counts">{COUNTS[field.counts]}</span>
    ),
    now?.state && (
      <span key="state" data-strong="">
        {now.state}
      </span>
    ),
    field.mark === 'locked' && <span key="locked">Can only be changed in its file</span>,
    !kind && <span key="unknown">Needs a newer SoulPanel site to be changed here</span>,
    isPower && !locked && <span key="mark">Asks for your yes in the game</span>,
  ].filter(Boolean);
  const problem = entry && (entry.issue === 'mistake' || entry.issue === 'refused');
  const describedBy = [
    field.help && `${id}-help`,
    notes.length > 0 && `${id}-notes`,
    problem && `${id}-problem`,
  ]
    .filter(Boolean)
    .join(' ');

  const Title = kind?.named?.(field) || locked ? 'span' : 'label';
  return (
    <div
      className="sp-field"
      id={`${id}-row`}
      data-changed={entry ? '' : undefined}
      data-wide={kind?.wide && !locked ? '' : undefined}
      data-kind={field.kind}
    >
      <div className="sp-field-text">
        <div className="sp-field-title">
          <Title id={`${id}-title`} {...(Title === 'label' && { htmlFor: id })}>
            {field.title}
          </Title>
          {entry && entry.issue !== 'conflict' && (
            <span className="sp-was">
              <span>{kind?.parts ? 'Changed' : `was ${entry.was}`}</span>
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
            <span>
              {kind?.secret ? (now?.isSet ? 'Is set' : 'Not set') : show(field, value, names)}
            </span>
          </span>
        ) : (
          <Control
            field={field}
            place={where.place}
            value={value}
            now={now}
            names={names}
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
          <dd>
            {theirs?.isSet !== undefined && kindOf(draft.field)?.secret
              ? 'Another one'
              : show(draft.field, theirs?.value, theirs?.names)}
          </dd>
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
