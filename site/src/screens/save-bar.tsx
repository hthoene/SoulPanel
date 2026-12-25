import { Button } from '@slop2gether/react/button';
import { IconButton } from '@slop2gether/react/icon-button';
import { type ReactNode, useEffect, useState } from 'react';
import { Conflict } from '../fields/row.tsx';
import { anchorOf } from '../fields/use-field.ts';
import { isOrder } from '../fields/objects.ts';
import { CheckIcon, UndoIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { type Entry, type Outcome, useEntries, usePanel, usePart } from '../panel.ts';
import type { SaveStep } from '../protocol.ts';
import { addressOf, go } from '../route.ts';
import { count } from '../values.ts';
import { ChangeList } from './changes.tsx';

const CHANGES = { one: 'change', many: 'changes' };

/** Leads to the field of a change and puts the focus into it. */
export function showField({ draft: { place, home, field } }: Pick<Entry, 'draft'>): void {
  const path = isOrder(field) || field.path.startsWith('@') ? '' : field.path;
  const query = new URLSearchParams(path && { at: path });
  go(addressOf(home, query));
  // The page may be here already.
  requestAnimationFrame(() => focusField(anchorOf(place, path)));
}

export function focusField(id: string): boolean {
  const row = document.getElementById(`${id}-row`);
  if (!row) return false;
  row.scrollIntoView({ block: 'center' });
  const control = row.querySelector<HTMLElement>(
    '.sp-field-control :is(input, textarea, select, button)',
  );
  control?.focus({ preventScroll: true });
  row.dataset.found = '';
  setTimeout(() => delete row.dataset.found, 1600);
  return true;
}

function saying({ step, ...rest }: SaveStep, title: (plugin: string) => string): string {
  switch (step) {
    case 'checking':
      return 'Asking the plugins …';
    case 'asked':
      return 'Your server asks you in the game. Answer there to go on.';
    case 'saving':
      return 'Saving …';
    case 'looking':
      return 'The connection broke. Looking whether it arrived …';
    case 'in-force':
      return `${title('plugin' in rest ? rest.plugin : '')}: in force, being written to the disk …`;
  }
}

/** Unsaved changes of all pages, and what became of them. Nothing is there without either. */
export function SaveBar() {
  const panel = usePanel();
  const entries = useEntries();
  const saving = usePart((state) => state.saving);
  const outcome = usePart((state) => state.outcome);
  const online = usePart((state) => state.online);
  const [open, setOpen] = useState(false);

  const calm = outcome && !outcome.problems.length && !outcome.waiting.length;
  useEffect(() => {
    if (!calm || entries.length) return;
    const timer = setTimeout(() => panel.dismissOutcome(), 5000);
    return () => clearTimeout(timer);
  }, [calm, entries.length, panel]);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's')
        return;
      event.preventDefault();
      if (
        panel.entries().length &&
        !panel.state.saving &&
        !document.querySelector('dialog[open]')
      ) {
        setOpen(true);
      }
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [panel]);

  const decide = entries.filter(({ issue }) => issue === 'conflict').length;
  const wrong = entries.filter(({ issue }) => issue === 'mistake' || issue === 'refused').length;
  const stuck = entries.filter(({ issue }) => issue === 'locked' || issue === 'gone').length;
  const remarks = [
    decide > 0 && (decide === 1 ? '1 needs your decision' : `${decide} need your decision`),
    wrong > 0 && (wrong === 1 ? '1 needs another value' : `${wrong} need other values`),
    stuck > 0 && (stuck === 1 ? '1 cannot be saved' : `${stuck} cannot be saved`),
    !online && 'saving waits for the connection',
  ].filter(Boolean);

  let content: ReactNode = null;
  if (saving) {
    content = (
      <Status kind="busy">
        <strong>{saying(saving, (plugin) => panel.title(plugin))}</strong>
      </Status>
    );
  } else if (outcome && (!calm || !entries.length)) {
    content = <Result outcome={outcome} />;
  }
  const places = [...new Set(entries.map(({ draft }) => panel.title(draft.place.plugin)))];

  return (
    <>
      <div className="sp-bar-place" role="status">
        {content}
        {!saving && entries.length > 0 && (
          <div className="sp-bar">
            <Status kind={decide || wrong || stuck ? 'attention' : 'changed'}>
              <strong>{count(entries.length, CHANGES)}</strong>{' '}
              <span className="sp-bar-places">in {places.join(', ')}</span>
              {remarks.length > 0 && <span className="sp-bar-remark">{remarks.join(', ')}</span>}
            </Status>
            <div className="sp-bar-actions">
              <Button onClick={() => panel.discard()}>Discard</Button>
              <Button variant="primary" onClick={() => setOpen(true)}>
                Review and save
              </Button>
            </div>
          </div>
        )}
      </div>
      {open && entries.length > 0 && <Summary entries={entries} onClose={() => setOpen(false)} />}
    </>
  );
}

function Status({
  kind,
  children,
}: {
  readonly kind: 'changed' | 'attention' | 'busy' | 'saved';
  readonly children: ReactNode;
}) {
  return (
    <div className="sp-status" data-kind={kind}>
      {kind === 'saved' ? <CheckIcon /> : <span className="sp-dot" aria-hidden="true" />}
      <p>{children}</p>
    </div>
  );
}

function Result({ outcome }: { readonly outcome: Outcome }) {
  const panel = usePanel();
  const { saved, waiting, problems } = outcome;
  const calm = !waiting.length && !problems.length;
  return (
    <div className="sp-bar sp-bar-result">
      <div className="sp-results">
        {saved.length > 0 && (
          <Status kind="saved">
            <strong>Saved</strong> <span>{saved.join(', ')}</span>
          </Status>
        )}
        {waiting.map(({ title, text }) => (
          <Status key={title} kind="attention">
            <strong>{title}: in force, but not on the disk yet.</strong> <span>{text}</span>
          </Status>
        ))}
        {problems.map(({ title, text }) => (
          <Status key={title} kind="attention">
            <strong>{title}: not saved.</strong> <span>{text}</span>
          </Status>
        ))}
      </div>
      {!calm && <Button onClick={() => panel.dismissOutcome()}>Close</Button>}
    </div>
  );
}

/** Everything that is about to be saved, with old and new values. Decisions can be made here. */
function Summary({
  entries,
  onClose,
}: {
  readonly entries: readonly Entry[];
  readonly onClose: () => void;
}) {
  const panel = usePanel();
  const online = usePart((state) => state.online);
  const [tried, setTried] = useState(false);
  const open = entries.filter(({ issue }) => issue === 'conflict' || issue === 'mistake');
  const stuck = entries.filter(({ issue }) => issue === 'locked' || issue === 'gone');
  const ready = entries.length - stuck.length;
  const power = entries.some(({ draft }) => draft.field.mark === 'power');

  return (
    <Modal
      wide
      title={`Save ${count(ready, CHANGES)}?`}
      action={ready && online ? `Save ${count(ready, CHANGES)}` : undefined}
      back="Keep editing"
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (open.length) {
          document.querySelector<HTMLElement>('.sp-changes [data-issue] button')?.focus();
          return;
        }
        onClose();
        void panel.save();
      }}
    >
      {!online && (
        <p className="sp-remark">
          There is no connection right now. You can save as soon as it is back.
        </p>
      )}
      {open.length > 0 && (
        <p className="sp-remark" data-strong={tried ? '' : undefined}>
          {open.length === 1 ? 'One change needs' : `${open.length} changes need`} a decision from
          you first. It is marked below.
        </p>
      )}
      {power && (
        <p className="sp-remark">
          Your server will ask you in the game before this is saved, because one of the changes can
          give somebody power over it.
        </p>
      )}
      <ChangeList
        entries={entries}
        extra={(entry) => (
          <>
            <span className="sp-change-undo">
              <IconButton label={`Undo: ${entry.title}`} title="Undo" onClick={entry.undo}>
                <UndoIcon />
              </IconButton>
            </span>
            {entry.draft.field.counts !== 'now' && (
              <span className="sp-change-note">
                {
                  {
                    restart: 'Counts after a restart',
                    reload: 'Counts after the plugin is reloaded',
                    unknown: 'It is not known when this counts',
                  }[entry.draft.field.counts]
                }
              </span>
            )}
            {entry.issue === 'conflict' ? (
              <Conflict
                entry={entry}
                keep={() => panel.keepMine(entry.key)}
                take={() => panel.undo(entry.key)}
              />
            ) : (
              entry.issue && (
                <span className="sp-change-problem">
                  <span>{entry.text}</span>
                  {(entry.issue === 'mistake' || entry.issue === 'refused') && (
                    <Button
                      onClick={() => {
                        onClose();
                        // The dialog gives the focus back first.
                        setTimeout(() => showField(entry));
                      }}
                    >
                      Go to it
                    </Button>
                  )}
                </span>
              )
            )}
          </>
        )}
      />
    </Modal>
  );
}
