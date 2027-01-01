import { Button } from '@slop2gether/react/button';
import { useId } from 'react';
import type { Value } from '../protocol.ts';
import { t } from '../text.ts';
import type { ControlProps } from './kind.ts';
import { startOf } from './part.tsx';
import { kindOf } from './register.ts';
import { holdsNothing, type SecretPartsField } from './secret-parts.ts';
import { controlOf } from './use-field.ts';

const FRAMES = 300;

/** The button that was pressed is gone, and what comes instead may have to be fetched first. */
function focusNext(id: string, frames = FRAMES): void {
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    const next = controlOf(id);
    if (next) next.focus();
    else if (frames > 0) focusNext(id, frames - 1);
  });
}

/** `true` says that there is one. Whatever else the value is was typed here. */
export default function SecretPartsControl(props: ControlProps<SecretPartsField>) {
  const { field, value, now, set, id } = props;
  const { of } = field;
  const Control = kindOf(of)?.Control;
  const warning = useId();
  const isSet = (now?.value ?? null) !== null;
  if (value !== true) {
    if (!Control) return null;
    const about = [isSet && warning, props['aria-describedby']].filter(Boolean).join(' ');
    return (
      <div className="sp-list">
        {isSet && (
          <p id={warning} className="sp-remark" data-strong={holdsNothing(value) ? '' : undefined}>
            {holdsNothing(value)
              ? t(
                  'Saved like this, everything that is set now is removed. Add all that should stay.',
                )
              : t('Saving replaces everything that is set now. Add all that should stay.')}
          </p>
        )}
        <Control
          {...props}
          aria-describedby={about || undefined}
          field={of}
          now={undefined}
          value={value ?? startOf(of)}
          // Where there is none, an empty one is no change.
          set={(next, names) => set(!isSet && holdsNothing(next) ? null : next, names)}
        />
      </div>
    );
  }
  const change = (next: Value) => {
    set(next);
    focusNext(id);
  };
  return (
    <div className="sp-secret">
      <span>{now?.isUnclear ? t('Changed') : t('Is set')}</span>
      <Button
        id={id}
        aria-describedby={props['aria-describedby']}
        aria-label={t('Replace {title}', { title: field.title })}
        onClick={() => change(startOf(of))}
      >
        {t('Replace')}
      </Button>
      {field.optional && (
        <Button
          aria-label={t('Remove {title}', { title: field.title })}
          onClick={() => change(null)}
        >
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}
