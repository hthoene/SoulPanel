import { Button } from '@slop2gether/react/button';
import { FormSaveBar } from '@slop2gether/react/form-save-bar';
import { FormField } from '@slop2gether/react/form-field';
import { Textarea } from '@slop2gether/react/textarea';
import { IconButton } from '@slop2gether/react/icon-button';
import { useEffect, useState } from 'react';
import { Conflict, COUNTS } from '../fields/row.tsx';
import { anchorOf, controlOf, gripId } from '../fields/use-field.ts';
import { isOrder } from '../fields/objects.ts';
import { drawAll } from '../parts/draw-later.ts';
import { CheckIcon, UndoIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { type Entry, type Outcome, useEntries, usePanel, usePart } from '../panel.ts';
import { saying } from './saying.ts';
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

/** Opens the tabs and folded sections something lies in. */
function reveal(element: HTMLElement): void {
  for (let one = element.parentElement; one; one = one.parentElement) {
    if (one instanceof HTMLDetailsElement) one.open = true;
    if (one.role === 'tabpanel' && one.hidden) {
      document.getElementById(one.getAttribute('aria-labelledby') ?? '')?.click();
    }
  }
}

export function focusField(id: string): boolean {
  const row = document.getElementById(`${id}-row`);
  if (!row) return false;
  const control = controlOf(id);
  reveal(control ?? row);
  drawAll();
  row.scrollIntoView({ block: 'center' });
  control?.focus({ preventScroll: true });
  row.dataset.found = '';
  setTimeout(() => delete row.dataset.found, 1600);
  return true;
}

/** Unsaved changes of all pages, and what became of them. Nothing is there without either. */
export function SaveBar() {
  const panel = usePanel();
  const entries = useEntries();
  const saving = usePart((state) => state.saving);
  const outcome = usePart((state) => state.outcome);
  const online = usePart((state) => state.online);
  const [open, setOpen] = useState(false);

  const wanted = entries.filter(({ draft }) => panel.isProposal(draft)).length;
  const calm = outcome && !outcome.problems.length && !outcome.waiting.length;
  useEffect(() => {
    if (!calm) return;
    const timer = setTimeout(() => panel.dismissOutcome(), 5000);
    return () => clearTimeout(timer);
  }, [calm, panel]);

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
  const unadded = entries.filter(({ issue }) => issue === 'unadded').length;
  const stuck = entries.filter(({ issue }) => issue === 'locked' || issue === 'gone').length;
  const remarks = [
    decide > 0 && plural(decide, '{n} needs your decision', '{n} need your decision'),
    wrong > 0 && plural(wrong, '{n} needs another value', '{n} need other values'),
    unadded > 0 && plural(unadded, '{n} not added yet', '{n} not added yet'),
    stuck > 0 && plural(stuck, 'One cannot be saved', '{n} cannot be saved'),
    !online && t('saving waits for the connection'),
  ].filter(Boolean);

  // Without anything left to save it is over, and must not come back with the next letter.
  if (open && !entries.length) setOpen(false);

  const places = [...new Set(entries.map(({ draft }) => panel.title(draft.place.plugin)))];
  const dirty = entries.length > 0;

  return (
    <>
      <div className="sp-bar-place" role="status">
        {outcome && (!calm || dirty) && !saving && <Troubles outcome={outcome} />}
        {(saving !== undefined || dirty || calm) && (
          <FormSaveBar
            dirty={dirty || saving !== undefined}
            saving={saving !== undefined}
            unsavedLabel={changesOf(entries.length)}
            savingLabel={saving && saying(saving, (plugin) => panel.title(plugin))}
            savedLabel={
              !outcome?.proposed
                ? t('Saved')
                : outcome.saved.length
                  ? t('Saved and proposed')
                  : t('Proposed')
            }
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
                [
                  ...(outcome?.saved ?? []),
                  ...(outcome?.proposed ? [t('Somebody else decides about it')] : []),
                ].join(', ')
              )
            }
            saveLabel={
              wanted && wanted === entries.length ? t('Review and propose') : t('Review and save')
            }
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
function Troubles({
  outcome: { saved, waiting, problems, proposed },
}: {
  readonly outcome: Outcome;
}) {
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
        {proposed > 0 && (
          <p>
            <CheckIcon />
            <span>
              <strong>{t('Proposed')}</strong> {t('Somebody else decides about it')}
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
  const isBusy = usePart((state) => state.saving !== undefined);
  const [tried, setTried] = useState(false);
  // Else Enter would undo the first change, whose button comes first.
  useEffect(focusNext, []);
  const open = entries.filter(
    ({ issue }) => issue === 'conflict' || issue === 'mistake' || issue === 'unadded',
  );
  const stuck = entries.filter(({ issue }) => issue === 'locked' || issue === 'gone');
  const ready = entries.length - stuck.length;
  const [why, setWhy] = useState('');
  const going = entries.filter((entry) => !stuck.includes(entry));
  const proposals = going.filter(({ draft }) => panel.isProposal(draft)).length;
  const saves = ready - proposals;
  const power = usePart(({ drafts }) =>
    [...drafts.values()].some((draft) => draft.field.mark === 'power' && !panel.isProposal(draft)),
  );
  const propose = plural(proposals, 'propose {n} change', 'propose {n} changes');
  const save = plural(saves, 'Save {n} change', 'Save {n} changes');
  const action = !proposals
    ? save
    : saves
      ? t('{save}, {propose}', { save, propose })
      : plural(proposals, 'Propose {n} change', 'Propose {n} changes');

  return (
    <Modal
      wide
      title={`${action}?`}
      action={ready && online && !isBusy ? action : undefined}
      back={t('Keep editing')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (open.length) {
          // The first button of all would undo the change.
          document
            .querySelector<HTMLElement>('.sp-changes :is(.sp-conflict, .sp-change-problem) button')
            ?.focus();
          return;
        }
        onClose();
        void panel.save(why.trim());
      }}
    >
      {!online && (
        <p className="sp-remark">
          {t('There is no connection right now. You can save as soon as it is back.')}
        </p>
      )}
      {isBusy && (
        <p className="sp-remark">
          {t('Something else is being saved right now. Try again when it is done.')}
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
      {proposals > 0 && (
        <FormField
          label={t('Why you propose it')}
          hint={t('Whoever decides reads it. You can leave it empty.')}
        >
          <Textarea
            rows={2}
            maxLength={300}
            value={why}
            onChange={(event) => setWhy(event.currentTarget.value)}
          />
        </FormField>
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
            {saves > 0 && panel.isProposal(entry.draft) && (
              <span className="sp-change-note">{t('Is proposed; somebody else decides')}</span>
            )}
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
                  {['mistake', 'refused', 'unadded'].includes(entry.issue) && (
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
