import { Button } from '@slop2gether/react/button';
import { FormField } from '@slop2gether/react/form-field';
import { TextField } from '@slop2gether/react/text-field';
import { type ReactNode, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { LockIcon } from '../parts/icons.tsx';
import { Modal } from '../parts/modal.tsx';
import { usePanel, usePart } from '../panel.ts';
import type { Place } from '../protocol.ts';
import { rich, t } from '../text.ts';
import { addressOf, go, useRoute } from '../route.ts';
import type { ButtonBlock } from './button.ts';
import { FormItems, useForm } from './form.tsx';
import type { BlockProps } from './kind.ts';
import { Outcome, type Pressing, usePress } from './pressing.tsx';

/** Why something cannot be pressed just now. */
export function useBarred({ missing }: Pick<ButtonBlock, 'missing'>, needs = 'do-1') {
  const { can } = usePanel().connection;
  const online = usePart((state) => state.online);
  if (missing !== undefined) {
    return (
      <>
        <LockIcon />{' '}
        {rich(
          'Missing right: <code>{right}</code>',
          { code: (inner) => <code>{inner}</code> },
          { right: missing },
        )}
      </>
    );
  }
  if (!can.has(needs)) return t('Your server needs a newer SoulPanel for this.');
  return online ? undefined : t('This waits for the connection.');
}

/** An action, with what it means beside it. */
export function ButtonView({ block, place, home, where }: BlockProps<ButtonBlock>) {
  const { items, isCareful, word } = block;
  const [open, setOpen] = useState(false);
  const pressing = usePress({ place, home, where }, block.id);
  const { press, busy } = pressing;
  const barred = useBarred(block);
  const needsForm = items.length > 0 || isCareful || word !== undefined;
  const isPower = block.raw.mark === undefined || block.raw.mark === 'power';
  return (
    <div id={block.id} className="sp-do sp-show">
      <div>
        <Button
          aria-describedby={`${block.id}-about`}
          disabled={barred !== undefined || busy !== undefined}
          onClick={() => {
            if (needsForm) setOpen(true);
            else {
              void press({}).then((next) => {
                if (!(next instanceof NoAnswer) && next.kind === 'ask') setOpen(true);
              });
            }
          }}
        >
          {needsForm ? t('{title} …', { title: block.title }) : block.title}
        </Button>
        <span id={`${block.id}-about`} className="sp-help">
          {block.help}
          {barred !== undefined && <span className="sp-notes"> {barred}</span>}
          {barred === undefined && isPower && (
            <span className="sp-notes">{t('Asks for your yes in the game')}</span>
          )}
        </span>
      </div>
      <div role="status">
        {!open && <Outcome pressing={pressing} {...{ place, home, where }} />}
      </div>
      {open && (
        <Ask
          block={block}
          place={place}
          pressing={pressing}
          onDone={() => setOpen(false)}
          onClose={() => {
            setOpen(false);
            pressing.forget();
          }}
        />
      )}
    </div>
  );
}

/** What it needs first: values, a yes, or the name of what will be gone. */
export function Ask({
  block,
  heading,
  children,
  place,
  pressing: { press, busy, result },
  onDone,
  onClose,
}: {
  readonly block: ButtonBlock;
  /** Instead of its title, with something to say about it in front of what is asked. */
  readonly heading?: string;
  readonly children?: ReactNode;
  readonly place: Place;
  readonly pressing: Pick<Pressing, 'press' | 'busy' | 'result'>;
  readonly onDone: () => void;
  readonly onClose: () => void;
}) {
  const { items, word, help, title } = block;
  const form = useForm(place, block.id);
  const [typed, setTyped] = useState('');
  const [isTold, setTold] = useState(false);
  const problem = result instanceof NoAnswer ? result.message : undefined;
  const [question, setQuestion] = useState(
    result && !(result instanceof NoAnswer) && result.kind === 'ask' ? result.text : undefined,
  );
  const isWrongWord = word !== undefined && typed.trim() !== word;

  async function send() {
    if (busy !== undefined) return;
    if (!form.check(items)) return;
    if (isWrongWord) {
      setTold(true);
      return;
    }
    const next = await press({
      ...(items.length > 0 && { values: form.sent(items) }),
      ...(question !== undefined && { agreed: true }),
    });
    if (next instanceof NoAnswer) form.setFaults(next.at);
    else if (next.kind === 'ask') setQuestion(next.text);
    else {
      form.clear();
      onDone();
    }
  }

  return (
    <Modal
      title={heading ?? (items.length > 0 ? title : t('{title}?', { title }))}
      action={title}
      danger={block.isCareful}
      onClose={onClose}
      onSubmit={() => void send()}
    >
      {help && <p>{help}</p>}
      {children}
      {question !== undefined && <p className="sp-remark">{question}</p>}
      <FormItems items={items} form={form} />
      {word !== undefined && (
        <FormField
          label={t('Type “{word}” to go on', { word })}
          {...(isTold && isWrongWord && { error: t('This is not the same.') })}
        >
          <TextField
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setTyped(event.currentTarget.value)}
          />
        </FormField>
      )}
      <div role="status">
        {busy !== undefined && <p className="sp-help">{busy}</p>}
        {problem !== undefined && <p className="sp-problem">{problem}</p>}
      </div>
    </Modal>
  );
}

/** Leads to the steps, which take the whole page. */
export function StepsButton({ block, place }: BlockProps<ButtonBlock>) {
  const { query } = useRoute();
  const barred = useBarred(block);
  const { isTouched } = useForm(place, block.id);
  return (
    <div id={block.id} className="sp-do sp-show">
      <div>
        <Button
          variant="primary"
          disabled={barred !== undefined}
          aria-describedby={`${block.id}-about`}
          onClick={() => {
            const next = new URLSearchParams(query);
            next.set('do', block.id);
            go(addressOf(place, next));
          }}
        >
          {isTouched
            ? t('Go on with: {title}', { title: block.title })
            : t('{title} …', { title: block.title })}
        </Button>
        <span id={`${block.id}-about`} className="sp-help">
          {block.help}
          {barred !== undefined && <span className="sp-notes"> {barred}</span>}
        </span>
      </div>
    </div>
  );
}
