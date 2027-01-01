import { Button } from '@slop2gether/react/button';
import { SettingRow } from '@slop2gether/react/setting-row';
import { memo, type ReactNode, useMemo } from 'react';
import { drawLater } from '../parts/draw-later.ts';
import { LockIcon } from '../parts/icons.tsx';
import { type Entry, usePanel, usePart } from '../panel.ts';
import type { Field, Names, Stamped } from '../protocol.ts';
import { keyOf, same } from '../values.ts';
import { Follows } from './follows.tsx';
import { isWide, kindOf, show, showOwn } from './register.ts';
import { needsOf, useFollowed } from './use-followed.ts';
import { KeepsUnadded } from './unadded.tsx';
import { anchorOf, controlOf, useField, type Where } from './use-field.ts';
import { later, t } from '../text.ts';
import { text } from '../read/parts.ts';
import { startOf } from './part.tsx';

type Props = Where & {
  readonly field: Field;
  /** The key in the file adds nothing where the title already is the key. */
  readonly bare?: boolean;
  /** Nothing on this page may be changed. */
  readonly fixed?: boolean;
};

/** When a change counts, if that is not at once. */
export const COUNTS = {
  now: '',
  reload: later('Counts after the plugin is reloaded'),
  restart: later('Counts after a restart'),
  unknown: later('It is not known when a change counts'),
} as const satisfies Readonly<Record<Field['counts'], string>>;

/** What there is until a change counts, or only that one waits where nobody knows more. */
function waiting(counts: Field['counts'], value?: string): string {
  if (value === undefined) {
    return counts === 'reload'
      ? t('A change waits until the plugin is reloaded')
      : counts === 'restart'
        ? t('A change waits for the restart')
        : t('A change waits. It is not known when it counts');
  }
  return t(
    counts === 'reload'
      ? 'Waits until the plugin is reloaded. Until then: {value}'
      : counts === 'now'
        ? 'Changed in the file, not read yet. In force: {value}'
        : 'Waits for a restart. Until then: {value}',
    { value },
  );
}

/** What is in force of a secret while another one, or none, waits. */
const secretUntil = ({ until, value }: Stamped): string =>
  until === null ? t('not set') : value === null ? t('still set') : t('the one before');

/** Whether there is a secret, for whoever cannot change it. */
const secretWords = (now: Stamped | undefined): string =>
  now?.isUnclear
    ? t('Changed')
    : now?.value != null || (now?.isSet && now.until === undefined)
      ? t('Is set')
      : t('Not set');

/** A setting with its explanation, its control and everything that can be said about its value. */
export const FieldRow = memo(function FieldRow({ field, bare, fixed, ...where }: Props) {
  const { key, value, now, draft, entry, set, note } = useField(where, field);
  const names: Names = useMemo(
    () => new Map([...(now?.names ?? []), ...(draft?.names ?? [])]),
    [now?.names, draft?.names],
  );
  const panel = usePanel();
  // If all of the page is, the page says so once.
  const isAlone = usePart(({ pages }) => {
    if (!field.proposes) return false;
    const page = pages[keyOf(where.home)];
    return page?.state !== 'ready' || !page.answer.proposes.has('change');
  });
  const id = anchorOf(where.place, field.path);
  const kind = kindOf(field);
  const Control = kind?.Control;
  const isPower = field.mark === 'power';
  const isBarred = fixed === true || field.missing !== undefined || field.mark === 'locked';
  const locked = isBarred || Control === undefined;
  const aboveTitle = text(field.raw, 'above-title');
  const inherits = now?.above !== undefined || aboveTitle !== undefined;
  const isInherited = inherits && value === null && !draft?.unadded;
  const followed = useFollowed(where.place, field.path, needsOf(field.raw));
  // Whoever types a value of their own means that one.
  const would = draft ? undefined : followed;
  const wouldBe = would?.now && showOwn(field, would.now.value, would.now, names);
  const counts = now?.counts ?? field.counts;
  const notes = [
    !bare && <code key="path">{field.path}</code>,
    field.default !== undefined && !entry && now && !same(now.value, field.default) && (
      <span key="default">{t('Default: {value}', { value: show(field, field.default) })}</span>
    ),
    now?.until !== undefined && !entry && (
      <span key="until" data-strong="">
        {waiting(counts, kind?.secret ? secretUntil(now) : show(field, now.until, names))}
      </span>
    ),
    now?.isUnclear && !entry && (
      <span key="until" data-strong="">
        {waiting(counts)}
      </span>
    ),
    COUNTS[field.counts] &&
      (entry !== undefined || (now?.until === undefined && !now?.isUnclear)) && (
        <span key="counts">{t(COUNTS[field.counts])}</span>
      ),
    now?.state && (
      <span key="state" data-strong="">
        {now.state}
      </span>
    ),
    field.mark === 'locked' && needsOf(field.raw).length > 0 && (
      <span key="locked">{t('Is worked out of other values')}</span>
    ),
    // Its owner knows better why, and where it can be changed.
    field.mark === 'locked' && needsOf(field.raw).length === 0 && field.help === undefined && (
      <span key="locked">{t('Can only be changed in its file or in the game')}</span>
    ),
    // Whoever may not change it anyway gains nothing by a newer site.
    !kind && !isBarred && (
      <span key="unknown">{t('Needs a newer SoulPanel site to be changed here')}</span>
    ),
    isPower && !locked && !field.proposes && (
      <span key="mark">{t('Asks for your yes in the game')}</span>
    ),
    would && (
      <span key="would" data-strong="">
        <Follows
          followed={would}
          again={() => panel.following.again(where.place, field.path)}
          {...(wouldBe !== undefined &&
            (locked ? { saved: showOwn(field, value, now, names) } : { wouldBe }))}
        />
      </span>
    ),
    isAlone && !locked && <span key="proposes">{t('Is proposed; somebody else decides')}</span>,
  ].filter(Boolean);
  const problem = entry && (entry.issue === 'mistake' || entry.issue === 'refused');
  return (
    <div
      ref={drawLater}
      className="sp-field"
      id={`${id}-row`}
      data-changed={entry ? '' : undefined}
      data-wide={
        (isWide(field) || (field.size === 'full' && field.kind !== 'switch')) &&
        !locked &&
        !isInherited
          ? ''
          : undefined
      }
      data-size={field.size === 'short' && !isWide(field) ? 'short' : undefined}
      data-kind={field.kind}
    >
      <KeepsUnadded all={draft?.unadded} note={note}>
        <SettingRow
          label={<span id={`${id}-title`}>{field.title}</span>}
          status={
            entry &&
            entry.issue !== 'conflict' && (
              <>
                <span className="sp-was">
                  {entry.issue === 'unadded' && !entry.was
                    ? t('Not added yet')
                    : kind?.parts
                      ? t('Changed')
                      : t('was {value}', { value: entry.was })}
                </span>
                {' · '}
                <Button
                  aria-label={t('Undo the change of {title}', { title: field.title })}
                  onClick={({ detail }) => {
                    entry.undo();
                    // This button is gone then. A finger needs no new place, and no keyboard on the screen.
                    if (detail === 0) setTimeout(() => controlOf(id)?.focus());
                  }}
                >
                  {t('Undo')}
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
              {kind?.secret ? secretWords(now) : (wouldBe ?? showOwn(field, value, now, names))}
            </Locked>
          ) : isInherited ? (
            <Inherited
              id={id}
              title={field.title}
              words={now?.above === undefined ? undefined : show(field, now.above, names)}
              from={aboveTitle}
              set={() => set(now?.above ?? startOf({ ...field, optional: false }))}
            />
          ) : inherits ? (
            <Own field={field} clear={() => set(null, undefined, {})}>
              {(props) => (
                <Control
                  {...props}
                  field={field}
                  place={where.place}
                  value={value}
                  now={now}
                  names={names}
                  set={set}
                  id={id}
                />
              )}
            </Own>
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
      </KeepsUnadded>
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

type Described = {
  readonly 'aria-describedby'?: string | undefined;
  readonly 'aria-invalid'?: boolean | undefined;
};

/** A value that comes from above, until somebody sets one here. */
function Inherited({
  id,
  title,
  words,
  from,
  set,
  ...props
}: Described & {
  readonly id: string;
  readonly title: string;
  readonly words: string | undefined;
  readonly from: string | undefined;
  readonly set: () => void;
}) {
  return (
    <div className="sp-inherited">
      <span>
        {words !== undefined && <strong>{words}</strong>}{' '}
        <span>{from === undefined ? t('from above') : t('from {source}', { source: from })}</span>
      </span>
      <Button
        id={id}
        aria-describedby={props['aria-describedby']}
        aria-label={t('Set {title} here', { title })}
        onClick={() => {
          set();
          setTimeout(() => controlOf(id)?.focus());
        }}
      >
        {t('Set here')}
      </Button>
    </div>
  );
}

/** A value of its own, where there is one above it as well. */
function Own({
  field,
  clear,
  children,
  ...props
}: Described & {
  readonly field: Field;
  readonly clear: () => void;
  readonly children: (props: Described) => ReactNode;
}) {
  return (
    <div className="sp-number">
      {children(props)}
      <TextButton label={t('Take {title} from above', { title: field.title })} onClick={clear}>
        {t('Take from above')}
      </TextButton>
    </div>
  );
}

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
    <div className="sp-conflict" role="group" aria-label={t('Decide about {title}', { title })}>
      <p>
        <strong>{t('Somebody else has changed this.')}</strong> {text}
      </p>
      <dl>
        <div>
          <dt>{t('Yours')}</dt>
          <dd>{now}</dd>
          <Button onClick={() => decide(keep)}>{t('Keep mine')}</Button>
        </div>
        <div>
          <dt>{t('Now on the server')}</dt>
          <dd>
            {kindOf(draft.field)?.secret && theirs && theirs.value !== null
              ? theirs.isUnclear
                ? t('Changed')
                : t('Another one')
              : (theirWords ?? showOwn(draft.field, theirs?.value, theirs, theirs?.names))}
          </dd>
          <Button onClick={() => decide(take)}>{t('Take theirs')}</Button>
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
