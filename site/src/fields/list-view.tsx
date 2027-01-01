import { Button } from '@slop2gether/react/button';
import { Disclosure } from '@slop2gether/react/disclosure';
import { IconButton } from '@slop2gether/react/icon-button';
import { ReorderableList } from '@slop2gether/react/reorderable-list';
import { TagInput } from '@slop2gether/react/tag-input';
import { useLayoutEffect, useRef, useState } from 'react';
import { RemoveIcon } from '../parts/icons.tsx';
import type { Value } from '../protocol.ts';
import { items, texts, withTexts } from '../values.ts';
import { t } from '../text.ts';
import { attributes, type ControlProps } from './kind.ts';
import type { ListField } from './list.ts';
import { Part, startOf } from './part.tsx';
import { kindOf, mistake, show } from './register.ts';
import { useRows } from './rows.ts';
import { UnaddedIn, useUnadded } from './unadded.tsx';

export default function ListControl(props: ControlProps<ListField>) {
  return props.field.short ? <Tags {...props} /> : <Rows {...props} />;
}

/** The line of a TagInput keeps its text to itself: this is how it is told another one. */
function typeInto(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function Tags(props: ControlProps<ListField>) {
  const { field, value, set } = props;
  const { most, of } = field;
  const line = useRef<HTMLInputElement>(null);
  const { text, type } = useUnadded();
  // It may come from before this was drawn, or be gone with "Undo".
  useLayoutEffect(() => {
    if (line.current && line.current.value !== text) typeInto(line.current, text);
  }, [text]);
  return (
    <div
      className="sp-tags"
      data-unadded={text.trim() ? '' : undefined}
      onInput={({ target }) => {
        if (target === line.current) type(line.current.value);
      }}
    >
      <TagInput
        ref={line}
        {...attributes(props)}
        value={texts(value)}
        editable
        pasteLines
        {...(most < Infinity && {
          maxTags: most,
          tagCount: (n: number) => t('{n} of {most}', { n, most }),
        })}
        tagError={(one) => mistake(of, one)}
        placeholder={t('Add …')}
        onValueChange={(next) => {
          const wanted = withTexts(value, next);
          set(!items(wanted).length && field.optional ? null : wanted);
          if (next.at(-1) === text.trim()) type('');
        }}
      />
    </div>
  );
}

/** Values made of others are folded, so that a long list stays one. */
const isLarge = ({ kind }: ListField['of']) => ['record', 'table-of-values', 'list'].includes(kind);

function Rows({ field, place, value, names, set, id, ...props }: ControlProps<ListField>) {
  const { of, most } = field;
  const all = items(value);
  const rows = useRows(all.length);
  const { move } = useUnadded();
  const list = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<number>();
  const change = (next: readonly Value[], keys: readonly (string | null)[]) => {
    rows.arrange(keys);
    set(!next.length && field.optional ? null : next);
  };
  const isKnown = kindOf(of) !== undefined;

  return (
    <div className="sp-list" ref={list}>
      <ReorderableList
        aria-label={field.title}
        items={rows.keys.map((key, index) => ({
          id: key,
          label: t('Entry {number}', { number: index + 1 }),
        }))}
        onReorder={(next) => {
          const keys = next.map((one) => one.id);
          change(
            keys.map((key) => all[rows.keys.indexOf(key)] ?? null),
            keys,
          );
          move((part) => keys.indexOf(rows.keys[Number(part)] ?? ''));
        }}
        renderLabel={({ label }, index) => {
          const one = all[index] ?? null;
          const isWrong = props['aria-invalid'] === true && mistake(of, one) !== undefined;
          const part = (
            <UnaddedIn part={index}>
              <Part
                field={{ ...of, title: label }}
                place={place}
                value={one}
                names={names}
                tell={isWrong}
                bare
                set={(next, more) =>
                  set(
                    all.map((old, i) => (i === index ? next : old)),
                    more,
                  )
                }
              />
            </UnaddedIn>
          );
          return (
            <span className="sp-entry">
              {isLarge(of) ? (
                <Disclosure
                  summary={show(of, one, names)}
                  open={isWrong || added === index || undefined}
                >
                  {part}
                </Disclosure>
              ) : (
                part
              )}
              <IconButton
                label={t('Remove {title}', { title: label })}
                onClick={() => {
                  change(
                    all.filter((_, i) => i !== index),
                    rows.keys.filter((_, i) => i !== index),
                  );
                  move((part) => {
                    const at = Number(part);
                    return at === index ? undefined : at > index ? at - 1 : at;
                  });
                  document.getElementById(id)?.focus();
                }}
              >
                <RemoveIcon />
              </IconButton>
            </span>
          );
        }}
      />
      {isKnown && (
        <Button
          id={id}
          aria-describedby={props['aria-describedby']}
          aria-label={t('Add to {title}', { title: field.title })}
          disabled={all.length >= most}
          onClick={() => {
            change([...all, startOf(of)], [...rows.keys, null]);
            setAdded(all.length);
            // A new entry is what somebody types next.
            setTimeout(() =>
              [...(list.current?.querySelectorAll('.sp-entry') ?? [])]
                .at(-1)
                ?.querySelector<HTMLElement>('input, textarea, select')
                ?.focus(),
            );
          }}
        >
          {t('Add')}
        </Button>
      )}
    </div>
  );
}
