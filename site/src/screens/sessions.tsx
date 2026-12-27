import { Badge } from '@slop2gether/react/badge';
import { Button } from '@slop2gether/react/button';
import { Card } from '@slop2gether/react/card';
import { useLayoutEffect, useState } from 'react';
import { Shape } from '../blocks/shape.tsx';
import { Modal } from '../parts/modal.tsx';
import { NoAnswer } from '../connection.ts';
import { usePanel, usePart } from '../panel.ts';
import type { Value } from '../protocol.ts';
import { at, flag, maps, number, text } from '../read/parts.ts';
import { later, rich, t } from '../text.ts';
import { ago, textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { useAsked } from './asked.ts';
import { Failed, OwnHeader } from './own.tsx';
import { moment } from './moment.ts';

const code = (inner: string) => <code>{inner}</code>;

/** Who has SoulPanel open, and who was let in as a guest. */
export function SessionsScreen() {
  const panel = usePanel();
  // Rights can be different while the page is open.
  usePart((state) => state.start);
  const [isKnown, setKnown] = useState(false);
  const hasSessions = panel.offers('sessions-1', 'sessions');
  return (
    <>
      <OwnHeader
        title={t('Sessions and guests')}
        help={t('Who has SoulPanel open, and who may come in without an account of the game.')}
      />
      <div className="sp-blocks">
        {hasSessions && <Sessions onKnown={setKnown} />}
        {/* It stands where the list above ends. */}
        {panel.offers('guests-1', 'guests') && (
          <div hidden={hasSessions && !isKnown}>
            <Guests />
          </div>
        )}
      </div>
    </>
  );
}

function Sessions({ onKnown }: { readonly onKnown: (isKnown: boolean) => void }) {
  const { answer, error, again } = useAsked('sessions', { ask: 'sessions' }, 'sessions');
  const [ending, setEnding] = useState<Fields>();
  const all = answer && maps(answer, 'sessions');
  const isKnown = all !== undefined || error !== undefined;
  useLayoutEffect(() => onKnown(isKnown), [onKnown, isKnown]);
  return (
    <Card headingAs="h2" heading={t('Open sessions')}>
      {error && <Failed text={error.message} onAgain={again} />}
      {!all && !error && <Shape />}
      {all && (
        <ul className="sp-people-list">
          {all.map((one) => (
            <Session key={textOf(at(one, 'id'))} one={one} onEnd={() => setEnding(one)} />
          ))}
        </ul>
      )}
      {ending && (
        <EndSession
          one={ending}
          onClose={() => setEnding(undefined)}
          onDone={() => {
            setEnding(undefined);
            again();
          }}
        />
      )}
    </Card>
  );
}

/** One person can have several, so the browser and its letters say which one it is. */
const browserOf = (one: Fields): string =>
  [text(one, 'browser') ?? t('Not opened yet'), text(one, 'sign')].filter(Boolean).join(' · ');

function Session({ one, onEnd }: { readonly one: Fields; readonly onEnd: () => void }) {
  const person = text(one, 'person') ?? '';
  const by = text(one, 'by');
  const kind = text(one, 'kind');
  return (
    <li>
      <div>
        <strong>{person}</strong>{' '}
        {flag(one, 'this') && <Badge variant="info">{t('This one')}</Badge>}
        <p className="sp-help">
          {[
            kind === 'guest' &&
              (by === undefined ? t('Guest') : t('Guest of {name}', { name: by })),
            kind === 'console' && t('From the console'),
            browserOf(one),
            t('opened {when}', { when: ago(number(one, 'since') ?? 0) }),
            !flag(one, 'here') && text(one, 'browser') !== undefined && t('not connected just now'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {flag(one, 'can-end') && (
        <Button
          aria-label={t('End the session of {name}, {browser}', {
            name: person,
            browser: browserOf(one),
          })}
          onClick={onEnd}
        >
          {t('End …')}
        </Button>
      )}
    </li>
  );
}

function EndSession({
  one,
  onClose,
  onDone,
}: {
  readonly one: Fields;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const { connection } = usePanel();
  const [problem, setProblem] = useState<string>();
  const session: Value = at(one, 'id') ?? null;
  const isThis = flag(one, 'this');
  const name = text(one, 'person') ?? '';
  return (
    <Modal
      title={isThis ? t('End this session?') : t('End the session of {name}?', { name })}
      action={t('End session')}
      danger
      onClose={onClose}
      onSubmit={() => {
        connection.ask({ ask: 'end-session', session }).then(onDone, (error: unknown) => {
          if (error instanceof NoAnswer) setProblem(error.message);
        });
      }}
    >
      <p>
        {isThis
          ? t('You are using it right now. What is not saved stays in this browser, sealed.')
          : t('It ends at once: {browser}. A new link is needed to come back.', {
              browser: browserOf(one),
            })}
      </p>
      {problem !== undefined && <p className="sp-problem">{problem}</p>}
    </Modal>
  );
}

const STATES: Readonly<Record<string, string>> = {
  open: later('The link was not opened yet'),
  here: later('Here'),
  away: later('Not connected just now'),
  closed: later('Needs a new link'),
};

function Guests() {
  const { answer, error, again } = useAsked('guests', { ask: 'guests' }, 'guests');
  const all = answer && maps(answer, 'guests');
  return (
    <Card headingAs="h2" heading={t('Guests')}>
      {error && <Failed text={error.message} onAgain={again} />}
      {!all && !error && <Shape />}
      {all?.length === 0 && <p>{t('Nobody is invited.')}</p>}
      {all && all.length > 0 && (
        <ul className="sp-people-list">
          {all.map((one) => {
            const state = text(one, 'state') ?? '';
            return (
              <li key={textOf(at(one, 'id'))}>
                <div>
                  <strong>{text(one, 'name')}</strong>{' '}
                  {Object.hasOwn(STATES, state) && (
                    <Badge variant={state === 'here' ? 'success' : 'neutral'}>
                      {t(STATES[state] ?? '')}
                    </Badge>
                  )}
                  <p className="sp-help">
                    {t('{role}, invited by {name}, until {when}', {
                      role: text(one, 'role'),
                      name: text(one, 'by'),
                      when: moment(number(one, 'until') ?? 0),
                    })}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="sp-help">
        {rich(
          'Guests are invited and removed in the game only, so that no page can let anybody in: <code>/soulpanel invite name role</code>, <code>/soulpanel guest open name</code> for a new link, <code>/soulpanel guest remove name</code>.',
          { code },
        )}
      </p>
    </Card>
  );
}
