import { shapeOf } from '../read/parts.ts';
import { t } from '../text.ts';
import { early, fieldKind } from './kind.ts';

export const onOff = fieldKind({
  read: (raw, base) => (shapeOf(raw).kind === 'yes-no' ? base : null),
  show: (_, value) => (value === true ? t('on') : t('off')),
  start: () => false,
  Control: early((all) => all.SwitchControl),
});
