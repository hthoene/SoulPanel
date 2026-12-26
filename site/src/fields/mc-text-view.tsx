import { ActionMenu } from '@slop2gether/react/action-menu';
import { Button } from '@slop2gether/react/button';
import { IconButton } from '@slop2gether/react/icon-button';
import { Popover } from '@slop2gether/react/popover';
import { TextField as Line } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import { useLayoutEffect, useRef } from 'react';
import { later, t } from '../text.ts';
import { textOf } from '../values.ts';
import type { ControlProps } from './kind.ts';
import { around, type LookName, runsOf } from './mc.ts';
import type { McTextField } from './mc-text.ts';
import { Swatches } from './swatches.tsx';
import { typing } from './text-view.tsx';

const BUTTONS: readonly (readonly [LookName, string, string])[] = [
  ['bold', 'B', later('Bold')],
  ['italic', 'I', later('Italic')],
  ['underlined', 'U', later('Underlined')],
  ['strikethrough', 'S', later('Struck through')],
];

export default function McTextControl(props: ControlProps<McTextField>) {
  const { field, value, set } = props;
  const { markup, placeholders, hasLines, look } = field;
  const text = textOf(value);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  /** Where the caret goes once the new text is in the input. */
  const caret = useRef<readonly [number, number]>(null);

  useLayoutEffect(() => {
    if (!caret.current) return;
    input.current?.setSelectionRange(...caret.current);
    caret.current = null;
  });

  /** Puts something around what is marked, or where the caret is. */
  function put(before: string, after = '') {
    const { selectionStart, selectionEnd } = input.current ?? {};
    const from = selectionStart ?? text.length;
    const to = selectionEnd ?? from;
    const marked = text.slice(from, to);
    set(text.slice(0, from) + before + marked + after + text.slice(to));
    caret.current = [from + before.length, to + before.length];
    input.current?.focus();
  }

  return (
    <div className="sp-mc">
      <div
        className="sp-mc-bar"
        role="group"
        aria-label={t('Look of {title}', { title: field.title })}
      >
        {BUTTONS.map(([name, sign, title]) => (
          <IconButton key={name} label={t(title)} onClick={() => put(...around(markup, name))}>
            <span aria-hidden="true" data-look={name}>
              {sign}
            </span>
          </IconButton>
        ))}
        <Popover id={`${props.id}-colours`} label={t('Colour')}>
          <Swatches
            label={t('Colour of the marked text')}
            onPick={(name) => {
              document.getElementById(`${props.id}-colours`)?.hidePopover();
              put(...around(markup, { color: name }));
            }}
          />
        </Popover>
        {placeholders.length > 4 && (
          <ActionMenu label={t('Insert …')} items={placeholders} onAction={(one) => put(one)} />
        )}
      </div>
      {hasLines ? (
        <Textarea {...typing(props)} ref={input} rows={2} autoGrow />
      ) : (
        <Line {...typing(props)} ref={input} />
      )}
      {placeholders.length > 0 && placeholders.length <= 4 && (
        <div className="sp-mc-bar">
          <span className="sp-help">{t('Insert')}</span>
          {placeholders.map(({ value: one, label, help }) => (
            <Button key={one} title={help} onClick={() => put(one)}>
              {label}
            </Button>
          ))}
        </div>
      )}
      <Preview text={text} markup={markup} look={look} />
    </div>
  );
}

/** What players will see, on the dark ground of the game in light and dark. */
export function Preview({
  text,
  markup,
  look,
}: Pick<McTextField, 'markup' | 'look'> & { readonly text: string }) {
  return (
    <figure className="sp-mc-preview" data-look={look}>
      <figcaption>{t('What players see')}</figcaption>
      <p>
        {runsOf(text, markup).map((run, index) => (
          <span
            key={index}
            style={{ color: run.look.color }}
            data-look={Object.keys(run.look)
              .filter((name) => name !== 'color')
              .join(' ')}
          >
            {run.text}
          </span>
        ))}
        {!text && ' '}
      </p>
    </figure>
  );
}
