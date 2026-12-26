import { ActivityTimeline } from '@slop2gether/react/activity-timeline';
import { Badge } from '@slop2gether/react/badge';
import { Button } from '@slop2gether/react/button';
import { EmptyState } from '@slop2gether/react/empty-state';
import { SearchField } from '@slop2gether/react/search-field';
import { Select } from '@slop2gether/react/select';
import { useEffect, useRef, useState } from 'react';
import { Shape } from '../blocks/shape.tsx';
import { NoAnswer } from '../connection.ts';
import { Modal } from '../parts/modal.tsx';
import { usePanel, usePart } from '../panel.ts';
import type { Value } from '../protocol.ts';
import { at, given, maps, number, text } from '../read/parts.ts';
import { ownAddress, replace, useRoute } from '../route.ts';
import { later, locale, t } from '../text.ts';
import { textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { useSending } from './asked.ts';
import { onTimeline } from './moment.ts';
import { Failed, OwnHeader } from './own.tsx';
import { saying } from './saying.ts';

const AT_ONCE = 50;
/** The server looks through a part of its files at a time, which can hold nothing that fits. */
const LOOKS = 6;
const DAY = 86_400;

const KINDS: Readonly<Record<string, string>> = {
  change: later('Changes'),
  refusal: later('Refusals'),
  question: later('Questions in the game'),
  proposal: later('Proposals'),
  session: later('Sessions'),
  guest: later('Guests'),
  other: later('Other'),
};
const TIMES: Readonly<Record<string, string>> = {
  '1': later('Last 24 hours'),
  '7': later('Last 7 days'),
  '30': later('Last 30 days'),
};

type Lines = {
  readonly key: string;
  readonly lines: readonly Fields[];
  readonly more?: Value | undefined;
  readonly error?: string;
};

/** Everything that was changed, asked and refused, as far as this person may read it. */
export function LogScreen() {
  const panel = usePanel();
  const { connection } = panel;
  const { query } = useRoute();
  const start = usePart((state) => state.start);
  const online = usePart((state) => state.online);
  const [found, setFound] = useState<Lines>();
  const [isBusy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState<Fields>();
  const [attempt, setAttempt] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const seesAll = start?.may.has('log') === true;
  const canUndo = panel.offers('undo-1', 'undo');
  const said = (name: string) => query.get(name) ?? '';
  const key = query.toString();
  const isNarrowed = key !== '';
  const shown = found?.key === key ? found : undefined;

  /** Looks on until there is something to show, or nothing more. */
  async function look(before: Value | undefined, signal: AbortSignal): Promise<Lines> {
    const days = Number(said('days'));
    const where = given({
      plugin: said('plugin') || undefined,
      kind: said('kind') || undefined,
      person: said('mine') ? start?.person : undefined,
      from: days ? Math.floor(Date.now() / 1000) - days * DAY : undefined,
    });
    const lines: Fields[] = [];
    let next = before;
    for (let looks = 0; looks < LOOKS; looks++) {
      const question = given({
        ask: 'log',
        count: AT_ONCE,
        before: next,
        search: said('search') || undefined,
        where: Object.keys(where).length ? where : undefined,
      });
      const answer = await connection.ask(question, signal);
      lines.push(...maps(answer, 'log'));
      next = at(answer, 'more');
      if (next === undefined || lines.length >= AT_ONCE / 2) break;
    }
    return { key, lines, more: next };
  }

  useEffect(() => {
    if (!online) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () => {
        look(undefined, abort.signal).then(setFound, (error: unknown) => {
          if (abort.signal.aborted || !(error instanceof NoAnswer)) return;
          setFound((now) => ({
            ...(now?.key === key ? now : { key, lines: [] }),
            error: error.message,
          }));
        });
      },
      // Only typing has to wait for the next letter.
      said('search') ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` says all that is asked
  }, [connection, online, key, attempt]);

  function older() {
    if (!shown || isBusy) return;
    setBusy(true);
    look(shown.more, new AbortController().signal)
      .then(
        (next) =>
          // Something else may be asked for by now.
          setFound((now) =>
            now === shown ? { ...next, lines: [...shown.lines, ...next.lines] } : now,
          ),
        (error: unknown) => {
          if (error instanceof NoAnswer) {
            setFound((now) => (now === shown ? { ...shown, error: error.message } : now));
          }
        },
      )
      .finally(() => setBusy(false));
  }

  function ask(name: string, value: string) {
    const next = new URLSearchParams(query);
    if (value) next.set(name, value);
    else next.delete(name);
    replace(ownAddress('log', next));
  }

  const choice = (name: string, title: string, options: readonly (readonly [string, string])[]) => (
    <Select
      aria-label={title}
      value={said(name)}
      onChange={(event) => ask(name, event.currentTarget.value)}
    >
      <option value="">{t('{title}: all', { title })}</option>
      {options.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  );
  const words = (all: Readonly<Record<string, string>>) =>
    Object.entries(all).map(([value, label]) => [value, t(label)] as const);

  return (
    <>
      <OwnHeader
        title={t('Log')}
        help={
          seesAll
            ? t('What was changed, asked and refused, the newest first.')
            : t('What you have changed, asked for and been refused, the newest first.')
        }
      />
      <div className="sp-table-tools">
        <SearchField
          ref={search}
          aria-label={t('Search the log')}
          placeholder={t('Search the log')}
          value={said('search')}
          onChange={(event) => ask('search', event.currentTarget.value)}
        />
        {choice('kind', t('Kind'), words(KINDS))}
        {choice(
          'plugin',
          t('Plugin'),
          (start?.plugins ?? []).map(({ id, title }) => [id, title] as const),
        )}
        {choice('days', t('Time'), words(TIMES))}
        {seesAll && choice('mine', t('Who'), [['yes', t('Only me')]])}
      </div>
      {shown?.error !== undefined && (
        <Failed text={shown.error} onAgain={() => setAttempt(attempt + 1)} />
      )}
      {!shown && <Shape />}
      {shown && !shown.lines.length && shown.error === undefined && (
        <EmptyState
          heading={isNarrowed ? t('Nothing fits') : t('Nothing has happened yet.')}
          description={
            shown.more !== undefined
              ? t('Nothing of the last time fits. You can look further back.')
              : isNarrowed
                ? t('Try another word, or show everything again.')
                : t('Changes appear here as soon as somebody makes one.')
          }
          action={
            isNarrowed && (
              <Button
                onClick={() => {
                  replace(ownAddress('log'));
                  search.current?.focus();
                }}
              >
                {t('Clear search and filters')}
              </Button>
            )
          }
        />
      )}
      {shown && shown.lines.length > 0 && (
        <ActivityTimeline
          className="sp-lines"
          groupByDay
          headingAs="h2"
          locale={locale()}
          items={shown.lines.map((line, index) => ({
            id: text(line, 'id') ?? String(index),
            ...onTimeline(number(line, 'at') ?? 0),
            event: (
              <>
                {text(line, 'text')} <Result line={line} />
              </>
            ),
            details: <Details line={line} onUndo={canUndo ? () => setUndoing(line) : undefined} />,
          }))}
        />
      )}
      {shown?.more !== undefined && (
        <p className="sp-older">
          <Button disabled={isBusy} onClick={older}>
            {isBusy ? t('Looking …') : t('Show older ones')}
          </Button>
        </p>
      )}
      {undoing && (
        <Undo
          line={undoing}
          onClose={() => setUndoing(undefined)}
          onDone={() => {
            setUndoing(undefined);
            setAttempt(attempt + 1);
            panel.toast(t('Taken back: {what}', { what: text(undoing, 'text') }));
          }}
        />
      )}
    </>
  );
}

function Result({ line }: { readonly line: Fields }) {
  if (text(line, 'undo') === 'done') return <Badge>{t('Taken back')}</Badge>;
  if (text(line, 'kind') === 'refusal') return <Badge variant="warning">{t('Refused')}</Badge>;
  return null;
}

function Details({
  line,
  onUndo,
}: {
  readonly line: Fields;
  readonly onUndo: (() => void) | undefined;
}) {
  const by = text(line, 'by');
  const [detail, why] = [text(line, 'detail'), text(line, 'why')];
  const who = [
    text(line, 'person'),
    by !== undefined && t('Guest of {name}', { name: by }),
    text(line, 'browser'),
  ];
  return (
    <>
      {detail && <span className="sp-line-detail">{detail}</span>}
      {why && <span className="sp-line-detail">{t('Why: {why}', { why })}</span>}
      <span className="sp-line-who">
        <span>{who.filter(Boolean).join(' · ')}</span>
        {onUndo && text(line, 'undo') === 'yes' && (
          <Button
            aria-label={t('Take back: {what}', { what: text(line, 'text') })}
            onClick={onUndo}
          >
            {t('Take back …')}
          </Button>
        )}
      </span>
    </>
  );
}

function Undo({
  line,
  onClose,
  onDone,
}: {
  readonly line: Fields;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const panel = usePanel();
  const { step, problem, send } = useSending();
  const change = at(line, 'number') ?? null;
  return (
    <Modal
      title={t('Take this change back?')}
      action={step ? undefined : t('Take it back')}
      onClose={onClose}
      onSubmit={() => {
        if (step) return;
        void send({ ask: 'undo', numbers: [change] }).then((isDone) => {
          if (isDone) onDone();
        });
      }}
    >
      <p>
        <strong>{text(line, 'text')}</strong>
      </p>
      {text(line, 'detail') && <p className="sp-line-detail">{textOf(at(line, 'detail'))}</p>}
      <p className="sp-help">
        {t(
          'The values from before count again. If somebody has changed one of them since, nothing happens.',
        )}
      </p>
      <div role="status">
        {step && <p>{saying(step, (plugin) => panel.title(plugin))}</p>}
        {problem !== undefined && <p className="sp-problem">{problem}</p>}
      </div>
    </Modal>
  );
}
