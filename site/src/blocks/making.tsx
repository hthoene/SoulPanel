import { Button } from '@slop2gether/react/button';
import { useMemo, useState } from 'react';
import { kindOf } from '../fields/register.ts';
import { Modal } from '../parts/modal.tsx';
import { fieldsOf, usePanel, usePart } from '../panel.ts';
import { type Field, isField, type Noun, type PageAnswer, type Place } from '../protocol.ts';
import { given, shapeOf } from '../read/parts.ts';
import { readItem } from '../read/page.ts';
import { addressOf, go } from '../route.ts';
import { saying } from '../screens/saying.ts';
import { t } from '../text.ts';
import { keyOf, textOf } from '../values.ts';
import { FormItems, useForm } from './form.tsx';

/** A path no plugin has. */
const NAME = '@name';
const MOST_LETTERS = 256;

function readName({ page: { making } }: PageAnswer): Field {
  const field = readItem({
    kind: 'field',
    path: making.options ?? NAME,
    title: making.title ?? t('Name'),
    mark: 'normal',
    shape: { kind: 'text', least: 1, most: MOST_LETTERS },
    ...given({ help: making.help, options: making.options === undefined ? undefined : true }),
  });
  if (!isField(field)) throw new Error('a name is a field');
  return field;
}

/** What a new object cannot do without, or hardly: it has no value for it by itself. */
const isNeeded = (field: Field): boolean =>
  (!field.optional || shapeOf(field.raw).kind === 'area') &&
  field.default === undefined &&
  field.missing === undefined &&
  field.mark !== 'locked' &&
  kindOf(field)?.Control !== undefined &&
  // It has a beginning of its own, which the owner knows.
  !['switch', 'choices', 'people', 'list', 'record'].includes(field.kind);

/** Makes a new object at once, and leads to its page, where everything else is set. */
export function Making({
  place,
  noun,
  main = false,
}: {
  readonly place: Place;
  readonly noun: Noun;
  readonly main?: boolean;
}) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Button variant={main ? 'primary' : undefined} onClick={() => setOpen(true)}>
        {t('Add {one}', { one: noun.one })}
      </Button>
      {isOpen && <MakingDialog place={place} noun={noun} onClose={() => setOpen(false)} />}
    </>
  );
}

function MakingDialog({
  place,
  noun,
  onClose,
}: {
  readonly place: Place;
  readonly noun: Noun;
  readonly onClose: () => void;
}) {
  const panel = usePanel();
  const online = usePart((state) => state.online);
  const page = usePart((state) => state.pages[keyOf(place)]);
  const answer = page?.state === 'ready' ? page.answer : undefined;
  const form = useForm(place, '@new');
  const [problem, setProblem] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  const step = usePart((state) => (isBusy ? state.saving : undefined));
  const items = useMemo(() => {
    if (!answer) return [];
    const name = readName(answer);
    const others = [...fieldsOf(answer, { ...place, object: '' }).values()];
    return [name, ...others.filter((one) => one.path !== name.path && isNeeded(one))];
  }, [answer, place]);
  const [name] = items;
  const isProposal = answer?.proposes.has('make') === true;
  const title = isProposal
    ? t('Propose {one}', { one: noun.one })
    : t('Add {one}', { one: noun.one });

  async function send() {
    if (!name || isBusy) return;
    setProblem(undefined);
    if (!form.check(items)) return;
    const { [name.path]: object, ...values } = form.sent(items);
    setBusy(true);
    const made = await panel.create(place, textOf(object ?? '').trim(), values);
    setBusy(false);
    if ('problem' in made) {
      setProblem(made.problem);
      form.setFaults(made.at);
      return;
    }
    form.clear();
    onClose();
    if ('isProposed' in made) {
      panel.toast(t('Proposed. Somebody else decides about it.'));
      return;
    }
    go(addressOf({ ...place, object: made.object }));
  }

  return (
    <Modal
      title={title}
      action={isBusy ? (isProposal ? t('Being proposed …') : t('Being made …')) : title}
      onClose={onClose}
      onSubmit={() => void send()}
    >
      <FormItems items={items} form={form} />
      <p className="sp-help">
        {isProposal
          ? t('It is made as soon as somebody who may do so agrees.')
          : t('It is made at once. Everything else is set on its page after that.')}
      </p>
      <div role="status">
        {step && <p className="sp-remark">{saying(step, (plugin) => panel.title(plugin))}</p>}
        {problem !== undefined && <p className="sp-problem">{problem}</p>}
        {!online && <p className="sp-help">{t('This waits for the connection.')}</p>}
      </div>
    </Modal>
  );
}
