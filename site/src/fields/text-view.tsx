import { Button } from '@slop2gether/react/button';
import { TextField as Line } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import { textOf } from '../values.ts';
import { attributes, type ControlProps } from './kind.ts';
import { t } from '../text.ts';
import { controlOf } from './use-field.ts';

export function typing(props: ControlProps) {
  const { field, value, set } = props;
  const isOptional = field.optional;
  return {
    ...attributes(props),
    value: textOf(value),
    placeholder: isOptional ? (field.noneTitle ?? t('Not set')) : undefined,
    spellCheck: false,
    onChange: (event: { currentTarget: { value: string } }) => {
      const typed = event.currentTarget.value;
      set(typed === '' && isOptional ? null : typed);
    },
  };
}

export const TextControl = (props: ControlProps) => <Line {...typing(props)} />;

export const LongTextControl = (props: ControlProps) => (
  <Textarea {...typing(props)} rows={1} autoGrow />
);

/** Never shows what is set. */
export function SecretControl(props: ControlProps) {
  const { field, now, value, set } = props;
  const isSet = (now?.value ?? null) !== null;
  return (
    <div className="sp-number">
      <Line
        {...attributes(props)}
        type="password"
        autoComplete="new-password"
        placeholder={
          !isSet || value === null
            ? t('Not set')
            : now?.isUnclear
              ? t('Type a new one')
              : t('Is set. Type a new one')
        }
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => set(event.currentTarget.value || (isSet ? true : null))}
      />
      {isSet && field.optional && value !== null && (
        <Button
          aria-label={t('Remove {title}', { title: field.title })}
          onClick={() => {
            set(null);
            // The button is gone then.
            controlOf(props.id)?.focus();
          }}
        >
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}
