import { Badge } from '@slop2gether/react/badge';
import { Breadcrumbs } from '@slop2gether/react/breadcrumbs';
import { Button } from '@slop2gether/react/button';
import { Card } from '@slop2gether/react/card';
import { EmptyState } from '@slop2gether/react/empty-state';
import { FormField } from '@slop2gether/react/form-field';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { Textarea } from '@slop2gether/react/textarea';
import { useState } from 'react';
import { Shape } from '../blocks/shape.tsx';
import { readPart } from '../fields/part.tsx';
import { show } from '../fields/register.ts';
import { ArrowIcon } from '../parts/icons.tsx';
import { usePanel, usePart } from '../panel.ts';
import type { Names, Value } from '../protocol.ts';
import { at, flag, given, map, maps, number, text } from '../read/parts.ts';
import { go, ownAddress, useRoute } from '../route.ts';
import { listed, plural, t } from '../text.ts';
import { ago, items, nameOf, textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { useAsked, useSending } from './asked.ts';
import { moment } from './moment.ts';
import { Failed, OwnHeader } from './own.tsx';
import { saying } from './saying.ts';

const MOST_WHY = 300;

/** Changes that wait until somebody who may make them agrees. */
export function ProposalsScreen() {
  const { query } = useRoute();
  const wanted = query.get('nr');
  return wanted === null ? <All /> : <One key={wanted} number={wanted} />;
}

const addressOfOne = (one: Fields) =>
  ownAddress('proposals', new URLSearchParams({ nr: textOf(at(one, 'id')) }));

/** Whoever has made it, and for a guest who has invited them. */
function whose(one: Fields): string {
  const [person = '', by] = [text(one, 'person'), text(one, 'by')];
  return by === undefined ? person : t('{name}, guest of {by}', { name: person, by });
}

function All() {
  const { answer, error, again } = useAsked('proposals', { ask: 'proposals' }, 'proposals');
  const all = answer && maps(answer, 'proposals');
  const groups = [
    { title: t('Waiting for a decision'), own: false },
    { title: t('Proposed by you'), own: true },
  ].map(({ title, own }) => ({
    title,
    list: all?.filter((one) => flag(one, 'own') === own) ?? [],
  }));
  return (
    <>
      <OwnHeader
        title={t('Proposals')}
        help={t('Changes that count as soon as somebody who may make them agrees.')}
      />
      {error && <Failed text={error.message} onAgain={again} />}
      {!all && !error && <Shape />}
      {all?.length === 0 && (
        <EmptyState
          heading={t('Nothing waits')}
          description={t('What somebody proposes appears here until it is decided.')}
        />
      )}
      <div className="sp-blocks">
        {groups.map(
          ({ title, list }) =>
            list.length > 0 && (
              <Card key={title} headingAs="h2" heading={title}>
                <ul className="sp-people-list">
                  {list.map((one) => (
                    <Head key={textOf(at(one, 'id'))} one={one} />
                  ))}
                </ul>
              </Card>
            ),
        )}
      </div>
    </>
  );
}

function Head({ one }: { readonly one: Fields }) {
  const count = number(one, 'count') ?? 0;
  const why = text(one, 'why');
  const places = new Set(maps(one, 'places').map((place) => text(place, 'title') ?? ''));
  return (
    <li className="sp-link-row">
      <div>
        <a href={addressOfOne(one)}>
          {flag(one, 'own')
            ? plural(count, '{n} change', '{n} changes')
            : plural(count, '{n} change by {name}', '{n} changes by {name}', { name: whose(one) })}
        </a>
        <p>{listed([...places].filter(Boolean))}</p>
        {why !== undefined && <p>“{why}”</p>}
        <p className="sp-help">
          {t('{ago}, waits until {when}', {
            ago: ago(number(one, 'at') ?? 0),
            when: moment(number(one, 'until') ?? 0),
          })}
        </p>
      </div>
    </li>
  );
}

/** `version` is that of what the person saw when they chose. */
type Choice = { readonly yes: boolean; readonly version: string | undefined };

function One({ number: wanted }: { readonly number: string }) {
  const panel = usePanel();
  const online = usePart((state) => state.online);
  const proposal = /^\d+$/.test(wanted) ? Number(wanted) : wanted;
  const { answer, error, again } = useAsked(wanted, { ask: 'proposal', proposal }, 'proposals');
  const { step, problem, send } = useSending();
  const [chosen, setChosen] = useState<ReadonlyMap<number, Choice>>(new Map());
  const [why, setWhy] = useState('');
  const all = answer ? maps(answer, 'changes') : [];
  const isOwn = answer !== undefined && flag(answer, 'own');
  const indexOf = (change: Fields) => number(change, 'index') ?? -1;
  /** Nobody agrees to something else than they have seen. */
  const choiceOf = (change: Fields): Choice | undefined => {
    const choice = chosen.get(indexOf(change));
    return choice && (!choice.yes || choice.version === text(change, 'version'))
      ? choice
      : undefined;
  };
  const open = all.filter((change) => flag(change, 'can'));
  const canYes = (change: Fields) => !['gone', 'done'].includes(text(change, 'state') ?? '');
  const decided = (yes: boolean) => open.filter((change) => choiceOf(change)?.yes === yes);
  const [yes, no] = [decided(true), decided(false)];

  const choose = (changes: readonly Fields[], how: boolean | undefined) => {
    const next = new Map(chosen);
    for (const change of changes) {
      if (how === undefined) next.delete(indexOf(change));
      else if (!how || canYes(change)) {
        next.set(indexOf(change), { yes: how, version: text(change, 'version') });
      }
    }
    setChosen(next);
  };

  async function decide(agreed: readonly Fields[], refused: readonly Fields[], said: string) {
    const isDone = await send(
      given({
        ask: 'decide',
        proposal,
        yes: agreed.map((change) =>
          given({ index: indexOf(change), version: text(change, 'version') }),
        ),
        no: refused.map(indexOf),
        why: why.trim() || undefined,
      }),
    );
    if (!isDone) {
      again();
      return;
    }
    panel.toast(said);
    setChosen(new Map());
    if (agreed.length + refused.length < all.length) again();
    else go(ownAddress('proposals'));
  }

  const count = all.length;
  const title = !answer
    ? t('Proposal {n}', { n: wanted })
    : isOwn
      ? plural(count, 'Your proposal of {n} change', 'Your proposal of {n} changes')
      : plural(count, '{n} change by {name}', '{n} changes by {name}', { name: whose(answer) });
  const [agree, refuse] = [
    plural(yes.length, 'Agree to {n} change', 'Agree to {n} changes'),
    plural(no.length, 'Refuse {n} change', 'Refuse {n} changes'),
  ];
  const action = !yes.length
    ? refuse
    : !no.length
      ? agree
      : t('{agree}, refuse {n}', { agree, n: no.length });
  const isChosen = yes.length + no.length > 0;
  return (
    <>
      <OwnHeader
        above={
          <Breadcrumbs
            aria-label={t('Path')}
            parents={[{ label: t('Proposals'), href: ownAddress('proposals') }]}
            current={title}
          />
        }
        title={title}
        help={
          answer &&
          t('{ago}, waits until {when}', {
            ago: ago(number(answer, 'at') ?? 0),
            when: moment(number(answer, 'until') ?? 0),
          })
        }
        actions={
          isOwn &&
          count > 0 && (
            <Button
              disabled={!online || step !== undefined}
              onClick={() => void decide([], all, t('Your proposal is taken back'))}
            >
              {t('Take it back')}
            </Button>
          )
        }
      />
      {error?.why === 'not-found' && (
        <EmptyState
          heading={t('This proposal is not there any more')}
          description={t('It was decided, taken back, or nobody has decided in time.')}
          action={
            <Button variant="primary" onClick={() => go(ownAddress('proposals'))}>
              {t('To all proposals')}
            </Button>
          }
        />
      )}
      {error && error.why !== 'not-found' && <Failed text={error.message} onAgain={again} />}
      {!answer && !error && <Shape />}
      {answer && error?.why !== 'not-found' && (
        <Card headingAs="h2" heading={t('What would change')}>
          {text(answer, 'why') !== undefined && (
            <blockquote className="sp-why">{text(answer, 'why')}</blockquote>
          )}
          {open.length > 1 && (
            <div className="sp-actions">
              <Button onClick={() => choose(open, true)}>{t('Yes to all')}</Button>
              <Button onClick={() => choose(open, false)}>{t('No to all')}</Button>
            </div>
          )}
          <div className="sp-changes sp-decisions">
            {[...Map.groupBy(all, (change) => text(change, 'where') ?? '')].map(
              ([where, changes]) => (
                <section key={where}>
                  <h3>{where}</h3>
                  <ul>
                    {changes.map((change) => {
                      const choice = choiceOf(change);
                      const name = text(change, 'title') ?? '';
                      return (
                        <li key={indexOf(change)}>
                          <Change change={change} />
                          {flag(change, 'can') ? (
                            <SegmentedControl
                              label={t('Your decision about {title}', { title: name })}
                              value={choice ? (choice.yes ? 'yes' : 'no') : 'later'}
                              onValueChange={(value) =>
                                choose([change], value === 'later' ? undefined : value === 'yes')
                              }
                              items={[
                                { value: 'yes', label: t('Yes'), disabled: !canYes(change) },
                                { value: 'no', label: t('No') },
                                { value: 'later', label: t('Later') },
                              ]}
                            />
                          ) : (
                            !isOwn && (
                              <p className="sp-help sp-decision-missing">
                                {text(change, 'missing') ?? t('You cannot decide about this.')}
                              </p>
                            )
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ),
            )}
          </div>
          {open.length > 0 && !isOwn && (
            <form
              className="sp-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (isChosen && online && !step) {
                  void decide(yes, no, t('Decided: {what}', { what: action }));
                }
              }}
            >
              {no.length > 0 && (
                <FormField
                  label={t('Why not')}
                  hint={t('They are told in the game. You can leave it empty.')}
                >
                  <Textarea
                    rows={2}
                    maxLength={MOST_WHY}
                    value={why}
                    onChange={(event) => setWhy(event.currentTarget.value)}
                  />
                </FormField>
              )}
              <Button
                type="submit"
                variant="primary"
                disabled={!isChosen || !online || step !== undefined}
              >
                {isChosen ? action : t('Choose yes or no first')}
              </Button>
            </form>
          )}
          <div role="status">
            {step && <p>{saying(step, (plugin) => panel.title(plugin))}</p>}
            {problem !== undefined && <p className="sp-problem">{problem}</p>}
          </div>
        </Card>
      )}
    </>
  );
}

function namesOf(change: Fields): Names {
  return new Map(
    Object.entries(map(change, 'names') ?? {}).map(([id, name]) => [id, textOf(name)]),
  );
}

/** What it was then, what is wanted, and what it is now if that is something else. */
function Change({ change }: { readonly change: Fields }) {
  const names = namesOf(change);
  const field = readPart(
    text(change, 'path') ?? '',
    map(change, 'shape'),
    given({ title: text(change, 'title'), optional: true }),
  );
  const words = (name: string) => show(field, at(change, name) ?? null, names);
  const named = (value: Value | undefined) =>
    listed(items(value).map((one) => nameOf(textOf(one), names)));
  const value = at(change, 'value');
  const verb = text(change, 'verb');
  const state = text(change, 'state');
  const titles = map(change, 'titles') ?? {};
  return (
    <div>
      <span className="sp-change-title">
        {verb === 'make' ? t('New') : verb === 'remove' ? t('Delete') : field.title}{' '}
        {text(change, 'mark') === 'power' && (
          <Badge variant="warning">{t('Gives power over the server')}</Badge>
        )}
      </span>
      {(verb === 'set' || verb === 'unset') && (
        <span className="sp-change-values">
          <del>{words('was')}</del>
          <ArrowIcon />
          <span className="sp-hidden">{t('becomes')}</span>
          <ins>{verb === 'unset' ? show(field, null) : words('value')}</ins>
        </span>
      )}
      {verb === 'add' && <span>{t('add {names}', { names: named(value) })}</span>}
      {verb === 'take' && <span>{t('take away {names}', { names: named(value) })}</span>}
      {verb === 'make' && (
        <ul className="sp-made">
          {Object.entries(map(change, 'value') ?? {}).map(([path, one]) => (
            <li key={path}>
              {text(titles, path) ?? path}: {textOf(one)}
            </li>
          ))}
        </ul>
      )}
      {state === 'changed' && (
        <p className="sp-remark">
          {verb === 'set' || verb === 'unset'
            ? t('Changed since. Now it is: {value}', { value: words('now') })
            : t('It was changed since this was proposed.')}
        </p>
      )}
      {state === 'gone' && <p className="sp-remark">{t('It is not there any more.')}</p>}
      {state === 'done' && <p className="sp-remark">{t('It is so already.')}</p>}
    </div>
  );
}
