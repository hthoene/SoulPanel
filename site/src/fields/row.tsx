import { Button } from '@slop2gether/react/button';
import { SettingRow } from '@slop2gether/react/setting-row';
import { memo, type ReactNode, useMemo } from 'react';
import { LockIcon } from '../parts/icons.tsx';
import { type Entry, usePanel } from '../panel.ts';
import type { Field, Names } from '../protocol.ts';
import { same } from '../values.ts';
import { kindOf, show } from './register.ts';
import { anchorOf, controlOf, useField, type Where } from './use-field.ts';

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
  const isBarred = fixed === true || field.missing !== undefined || field.mark === 'locked';
  const locked = isBarred || Control === undefined;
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
    field.mark === 'locked' && (
      <span key="locked">Can only be changed in its file or in the game</span>
    ),
    // Whoever may not change it anyway gains nothing by a newer site.
    !kind && !isBarred && (
      <span key="unknown">Needs a newer SoulPanel site to be changed here</span>
    ),
    isPower && !locked && <span key="mark">Asks for your yes in the game</span>,
  ].filter(Boolean);
  const problem = entry && (entry.issue === 'mistake' || entry.issue === 'refused');
  return (
    <div
      className="sp-field"
      id={`${id}-row`}
      data-changed={entry ? '' : undefined}
      data-wide={kind?.wide && !locked ? '' : undefined}
      data-kind={field.kind}
    >
      <SettingRow
        label={<span id={`${id}-title`}>{field.title}</span>}
        status={
          entry &&
          entry.issue !== 'conflict' && (
            <>
              <span className="sp-was">{kind?.parts ? 'Changed' : `was ${entry.was}`}</span>
              {' · '}
              <Button aria-label={`Undo the change of ${field.title}`} onClick={entry.undo}>
                Undo
              </Button>
            </>
          )
        }
        description={
          (field.help !== undefined || notes.length > 0) && (
            <>
              {field.help}
              {notes.length > 0 && <span className="sp-notes">{notes}</span>}
            </>
          )
        }
        error={problem ? entry.text : undefined}
      >
        {locked ? (
          <Locked>
            {kind?.secret ? (now?.isSet ? 'Is set' : 'Not set') : show(field, value, names)}
          </Locked>
        ) : (
          <Control
            field={field}
            place={where.place}
            value={value}
            now={now}
            names={names}
            set={set}
            id={id}
          />
        )}
      </SettingRow>
      {entry?.issue === 'conflict' && (
        <Conflict
          entry={entry}
          keep={() => panel.keepMine(key)}
          take={() => panel.undo(key)}
          after={() => controlOf(id)?.focus()}
        />
      )}
    </div>
  );
});

/** A value that cannot be changed here. */
function Locked({ children }: { readonly children: ReactNode }) {
  return (
    <span className="sp-locked">
      <LockIcon />
      <span>{children}</span>
    </span>
  );
}

/** Somebody else was faster: both values, and one press decides. */
export function Conflict({
  entry,
  keep,
  take,
  after,
}: {
  readonly entry: Entry;
  readonly keep: () => void;
  readonly take: () => void;
  /** Its buttons are gone then, and somebody at the keyboard needs a new place. */
  readonly after: () => void;
}) {
  const { draft, theirs, theirWords, text, now, title } = entry;
  const decide = (choose: () => void) => {
    choose();
    after();
  };
  return (
    <div className="sp-conflict" role="group" aria-label={`Decide about ${title}`}>
      <p>
        <strong>Somebody else has changed this.</strong> {text}
      </p>
      <dl>
        <div>
          <dt>Yours</dt>
          <dd>{now}</dd>
          <Button onClick={() => decide(keep)}>Keep mine</Button>
        </div>
        <div>
          <dt>Now on the server</dt>
          <dd>
            {theirs?.isSet !== undefined && kindOf(draft.field)?.secret
              ? 'Another one'
              : (theirWords ?? show(draft.field, theirs?.value, theirs?.names))}
          </dd>
          <Button onClick={() => decide(take)}>Take theirs</Button>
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
