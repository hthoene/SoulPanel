import { shapeOf } from '../read/parts.ts';
import { t } from '../text.ts';
import { Switch } from '@slop2gether/react/switch';
import { attributes, fieldKind } from './kind.ts';

export const onOff = fieldKind({
  read: (raw, base) => (shapeOf(raw).kind === 'yes-no' ? base : null),
  show: (_, value) => (value === true ? t('on') : t('off')),
  Control: (props) => (
    <Switch
      {...attributes(props)}
      checked={props.value === true}
      onChange={(event) => props.set(event.currentTarget.checked)}
    />
  ),
});
