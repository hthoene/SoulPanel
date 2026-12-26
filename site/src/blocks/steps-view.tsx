import { Button } from '@slop2gether/react/button';
import { DescriptionList } from '@slop2gether/react/description-list';
import { FormSteps } from '@slop2gether/react/form-steps';
import { useEffect, useRef } from 'react';
import { NoAnswer } from '../connection.ts';
import { isField, type Item } from '../protocol.ts';
import { addressOf, go, useRoute } from '../route.ts';
import { t } from '../text.ts';
import type { ButtonBlock } from './button.ts';
import { useBarred } from './button-views.tsx';
import { FormItems, useForm } from './form.tsx';
import type { BlockProps } from './kind.ts';
import { Outcome, usePress } from './pressing.tsx';
import { blockKinds } from './register.ts';

const inside = (item: Item): readonly Item[] =>
  isField(item) ? [item] : (blockKinds.get(item.kind)?.items?.(item) ?? [item]);

/** One step after the other, then everything at a glance. The plugin checks each before the next. */
export default function Steps({ block, place, home, where }: BlockProps<ButtonBlock>) {
  const { query } = useRoute();
  const form = useForm(place, block.id);
  const pressing = usePress({ place, home, where }, block.id);
  const { press, busy, result } = pressing;
  const barred = useBarred(block);
  const heading = useRef<HTMLHeadingElement>(null);
  const { items } = block;
  const last = items.length;
  const current = Math.min(Math.max(Number(query.get('step')) || 1, 1), last + 1) - 1;
  const step = items[current];
  const isOver = result !== undefined && !(result instanceof NoAnswer) && current === last;

  useEffect(() => heading.current?.focus(), [current]);

  function to(next: number | undefined) {
    const address = new URLSearchParams(query);
    address.delete('step');
    if (next === undefined) address.delete('do');
    else if (next > 0) address.set('step', String(next + 1));
    go(addressOf(place, address));
  }

  async function next() {
    if (busy !== undefined || !step || !form.check(inside(step))) return;
    const id = isField(step) ? step.path : step.id;
    const values = form.sent(items.slice(0, current + 1).flatMap(inside));
    const answer = await press({ values, step: id });
    if (answer instanceof NoAnswer) {
      form.setFaults(answer.at);
      return;
    }
    pressing.forget();
    to(current + 1);
  }

  async function finish() {
    if (busy !== undefined) return;
    const bad = items.findIndex((item) =>
      form.asked(inside(item)).some((field) => form.wrong(field)),
    );
    const first = items[bad];
    if (first) {
      form.check(inside(first));
      to(bad);
      return;
    }
    const answer = await press({ values: form.sent(items.flatMap(inside)) });
    if (!(answer instanceof NoAnswer)) {
      if (answer.kind !== 'ask') form.clear();
      return;
    }
    form.setFaults(answer.at);
    const wrong = items.findIndex((item) =>
      form.asked(inside(item)).some(({ path }) => answer.at.has(path)),
    );
    if (wrong >= 0) to(wrong);
  }

  const titles = [...items.map(({ title }) => title), t('Look over it')];
  const problem = result instanceof NoAnswer ? result.message : undefined;
  const question =
    result && !(result instanceof NoAnswer) && result.kind === 'ask' ? result.text : undefined;
  if (isOver && question === undefined) {
    return (
      <section className="s2g-card sp-steps">
        <h2 ref={heading} tabIndex={-1}>
          {block.title}
        </h2>
        <div role="status">
          <Outcome pressing={pressing} {...{ place, home, where }} />
        </div>
        <div className="sp-actions">
          <Button variant="primary" onClick={() => to(undefined)}>
            {t('Back to the page')}
          </Button>
        </div>
      </section>
    );
  }
  return (
    <form
      className="s2g-card sp-steps"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void (step ? next() : finish());
      }}
    >
      <h2>{block.title}</h2>
      <FormSteps
        aria-label={t('Steps of {title}', { title: block.title })}
        steps={titles}
        current={current + 1}
        onStepChange={(number) => to(number - 1)}
      />
      <h3 ref={heading} tabIndex={-1}>
        {titles[current]}
      </h3>
      {step ? (
        <>
          {step.help && !isField(step) && <p className="sp-help">{step.help}</p>}
          <FormItems items={inside(step)} form={form} />
        </>
      ) : (
        <>
          {items.map((item, index) => {
            const facts = form.summary(inside(item)).map(({ field, words }) => ({
              id: field.path,
              label: field.title,
              value: words,
            }));
            return (
              facts.length > 0 && (
                <div key={index} className="sp-over">
                  <DescriptionList compact items={facts} />
                  <Button
                    aria-label={t('Change {title}', { title: item.title })}
                    onClick={() => to(index)}
                  >
                    {t('Change')}
                  </Button>
                </div>
              )
            );
          })}
          {block.help && <p className="sp-help">{block.help}</p>}
        </>
      )}
      <div role="status">
        {busy !== undefined && <p className="sp-help">{busy}</p>}
        {barred !== undefined && <p className="sp-help">{barred}</p>}
        {question !== undefined && <p className="sp-remark">{question}</p>}
        {problem !== undefined && <p className="sp-problem">{problem}</p>}
      </div>
      <div className="sp-actions">
        <Button onClick={() => to(current > 0 ? current - 1 : undefined)}>
          {current > 0 ? t('Back') : t('Later')}
        </Button>
        {form.isTouched && (
          <Button
            onClick={() => {
              form.clear();
              to(0);
            }}
          >
            {t('Start over')}
          </Button>
        )}
        <Button
          type="submit"
          variant={step || !block.isCareful ? 'primary' : 'destructive'}
          disabled={barred !== undefined || busy !== undefined}
        >
          {step ? t('Next') : block.title}
        </Button>
      </div>
    </form>
  );
}
