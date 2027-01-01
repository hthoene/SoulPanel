import { Button } from '@slop2gether/react/button';
import { t } from '../text.ts';
import type { ControlProps } from './kind.ts';
import { startOf } from './part.tsx';
import { kindOf } from './register.ts';
import type { SecretPartsField } from './secret-parts.ts';

/** `true` says that there is one. Whatever else the value is was typed here. */
export default function SecretPartsControl(props: ControlProps<SecretPartsField>) {
  const { field, value, set, id } = props;
  const { of } = field;
  const Control = kindOf(of)?.Control;
  if (value !== true) {
    return Control ? (
      <Control {...props} field={of} now={undefined} value={value ?? startOf(of)} />
    ) : null;
  }
  return (
    <div className="sp-number">
      <span>{t('Is set')}</span>
      <Button
        id={id}
        aria-describedby={props['aria-describedby']}
        aria-label={t('Replace {title}', { title: field.title })}
        onClick={() => set(startOf(of))}
      >
        {t('Replace')}
      </Button>
      {field.optional && (
        <Button aria-label={t('Remove {title}', { title: field.title })} onClick={() => set(null)}>
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}
