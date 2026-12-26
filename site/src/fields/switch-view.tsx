import { Switch } from '@slop2gether/react/switch';
import { attributes, type ControlProps } from './kind.ts';

export const SwitchControl = (props: ControlProps) => (
  <Switch
    {...attributes(props)}
    checked={props.value === true}
    onChange={(event) => props.set(event.currentTarget.checked)}
  />
);
