import { Button } from '@slop2gether/react/button';
import { FormSaveBar } from '@slop2gether/react/form-save-bar';
import { IconButton } from '@slop2gether/react/icon-button';
import { useEffect, useState } from 'react';
import { Conflict, COUNTS } from '../fields/row.tsx';
import { anchorOf, controlOf, gripId } from '../fields/use-field.ts';
import { isOrder } from '../fields/objects.ts';
import { CheckIcon, UndoIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { type Entry, type Outcome, useEntries, usePanel, usePart } from '../panel.ts';
import type { SaveStep } from '../protocol.ts';
import { addressOf, go } from '../route.ts';

import { ChangeList } from './changes.tsx';
import { plural, t } from '../text.ts';

const changesOf = (n: number) => plural(n, '{n} change', '{n} changes');

/** Leads to the field of a change and puts the focus into it. */
export function showField({ draft: { place, home, field, move } }: Pick<Entry, 'draft'>): void {
  if (move) {
    // It was moved in its table, so it is looked at there.
    go(addressOf(home));
    requestAnimationFrame(() => document.getElementById(gripId(place.object ?? ''))?.focus());
    return;
  }
  const path = isOrder(field) || field.path.startsWith('@') ? '' : field.path;
  const query = new URLSearchParams(path && { at: path });
  go(addressOf(home, query));
  // The page may be here already.
  requestAnimationFrame(() => focusField(anchorOf(place, path)));
}

/** After a decision in the summary: the next one, or saving. */
function focusNext(): void {
  const next = 'dialog[open] :is(.sp-conflict button, .s2g-dialog-actions button:last-child)';
  document.querySelector<HTMLElement>(next)?.focus();
}

export function focusField(id: string): boolean {
  const row = document.getElementById(`${id}-row`);
  if (!row) return false;
  row.scrollIntoView({ block: 'center' });
  controlOf(id)?.focus({ preventScroll: true });
  row.dataset.found = '';
  setTimeout(() => delete row.dataset.found, 1600);
  return true;
}

function saying({ step, ...rest }: SaveStep, title: (plugin: string) => string): string {
  switch (step) {
    case 'checking':
      return t('Asking the plugins …');
    case 'asked':
      return t('Your server asks you in the game. Answer there to go on.');
    case 'saving':
      return t('Saving …');
    case 'looking':
      return t('The connection broke. Looking whether it arrived …');
    case 'in-force':
      return t('{title}: in force, being written to the disk …', {
        title: title('plugin' in rest ? rest.plugin : ''),
      });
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
    decide > 0 && plural(decide, '{n} needs your decision', '{n} need your decision'),
    wrong > 0 && plural(wrong, '{n} needs another value', '{n} need other values'),
    stuck > 0 && plural(stuck, 'One cannot be saved', '{n} cannot be saved'),
    !online && t('saving waits for the connection'),
  ].filter(Boolean);

  const places = [...new Set(entries.map(({ draft }) => panel.title(draft.place.plugin)))];
  const dirty = entries.length > 0;

  return (
    <>
      <div className="sp-bar-place" role="status">
        {outcome && !calm && !saving && <Troubles outcome={outcome} />}
        {(saving !== undefined || dirty || calm) && (
          <FormSaveBar
            dirty={dirty || saving !== undefined}
            saving={saving !== undefined}
            unsavedLabel={changesOf(entries.length)}
            savingLabel={saving && saying(saving, (plugin) => panel.title(plugin))}
            savedLabel={t('Saved')}
            note={
              saving ? (
                ''
              ) : dirty ? (
                <>
                  {t('in {places}', { places: places.join(', ') })}
                  {remarks.length > 0 && (
                    <span className="sp-bar-remark"> · {remarks.join(', ')}</span>
                  )}
                </>
              ) : (
                outcome?.saved.join(', ')
              )
            }
            saveLabel={t('Review and save')}
            onDiscard={() => panel.discard()}
            onSave={() => setOpen(true)}
          />
        )}
      </div>
      {open && dirty && <Summary entries={entries} onClose={() => setOpen(false)} />}
    </>
  );
}

/** What was not saved, or not completely, until somebody closes it. */
function Troubles({ outcome: { saved, waiting, problems } }: { readonly outcome: Outcome }) {
  const panel = usePanel();
  return (
    <div className="sp-troubles">
      <div>
        {saved.length > 0 && (
          <p>
            <CheckIcon />
            <span>
              <strong>{t('Saved')}</strong> {saved.join(', ')}
            </span>
          </p>
        )}
        {waiting.map(({ title, text }) => (
          <p key={title}>
            <span className="sp-dot" aria-hidden="true" />
            <span>
              <strong>{title}</strong> {text}
            </span>
          </p>
        ))}
        {problems.map(({ title, text }) => (
          <p key={title}>
            <span className="sp-dot" aria-hidden="true" />
            <span>
              <strong>{title}</strong> {text}
            </span>
          </p>
        ))}
      </div>
      <Button onClick={() => panel.dismissOutcome()}>{t('Close')}</Button>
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
  const power = usePart(({ drafts }) =>
    [...drafts.values()].some(({ field }) => field.mark === 'power'),
  );

  return (
    <Modal
      wide
      title={plural(ready, 'Save {n} change?', 'Save {n} changes?')}
      action={ready && online ? plural(ready, 'Save {n} change', 'Save {n} changes') : undefined}
      back={t('Keep editing')}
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
          {t('There is no connection right now. You can save as soon as it is back.')}
        </p>
      )}
      {open.length > 0 && (
        <p className="sp-remark" data-strong={tried ? '' : undefined}>
          {plural(
            open.length,
            'One change needs a decision from you first. It is marked below.',
            '{n} changes need a decision from you first. They are marked below.',
          )}
        </p>
      )}
      {power && (
        <p className="sp-remark">
          {t(
            'Your server will ask you in the game before this is saved, because one of the changes can give somebody power over it.',
          )}
        </p>
      )}
      <ChangeList
        entries={entries}
        extra={(entry) => (
          <>
            <span className="sp-change-undo">
              <IconButton
                label={t('Undo: {title}', { title: entry.title })}
                title={t('Undo')}
                onClick={entry.undo}
              >
                <UndoIcon />
              </IconButton>
            </span>
            {entry.draft.field.counts !== 'now' && (
              <span className="sp-change-note">{t(COUNTS[entry.draft.field.counts])}</span>
            )}
            {entry.issue === 'conflict' ? (
              <Conflict
                entry={entry}
                keep={() => panel.keepMine(entry.key)}
                take={() => panel.undo(entry.key)}
                after={() => setTimeout(focusNext)}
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
                      {t('Go to it')}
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
