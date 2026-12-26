import { Checkbox } from '@slop2gether/react/checkbox';
import { ColorField as Picker } from '@slop2gether/react/color-field';
import { Button } from '@slop2gether/react/button';
import { t } from '../text.ts';
import { type ColorField, hexOf, readColor } from './color.ts';
import type { ControlProps } from './kind.ts';
import { Swatches } from './swatches.tsx';

export default function ColorControl({
  field,
  value,
  set,
  id,
  ...props
}: ControlProps<ColorField>) {
  const { name, isBold } = readColor(value);
  const change = (next: string, bold: boolean) => set(bold ? `${next || 'none'} bold` : next);
  return (
    <div className="sp-color">
      <Swatches
        id={id}
        label={field.title}
        aria-describedby={props['aria-describedby']}
        value={name}
        onPick={(next) => change(next, isBold)}
      />
      <Picker
        label={t('Own colour')}
        value={hexOf(name) ?? '#ffffff'}
        onValueChange={(next) => change(next.toLowerCase(), isBold)}
      />
      {field.bold && (
        <label className="sp-check">
          <Checkbox
            checked={isBold}
            onChange={(event) => {
              const bold = event.currentTarget.checked;
              change(bold || name !== 'none' ? name : 'white', bold);
            }}
          />
          {t('Bold')}
        </label>
      )}
      {field.optional && value !== null && (
        <Button aria-label={t('Remove {title}', { title: field.title })} onClick={() => set(null)}>
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}
