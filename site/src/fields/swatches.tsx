import { t } from '../text.ts';
import { COLORS } from './color.ts';

/** The 16 colours of the chat, side by side. In the theme each one has its name beside it. */
export function Swatches({
  label,
  value,
  onPick,
  id,
  ...props
}: {
  readonly label: string;
  readonly value?: string;
  readonly onPick: (name: string) => void;
  readonly id?: string;
  readonly 'aria-describedby'?: string | undefined;
}) {
  return (
    <div
      className="sp-swatches"
      role="group"
      aria-label={label}
      aria-describedby={props['aria-describedby']}
    >
      {COLORS.map(([name, hex, title], index) => (
        <button
          key={name}
          type="button"
          id={index ? undefined : id}
          title={t(title)}
          aria-label={t(title)}
          aria-pressed={value === undefined ? undefined : value === name}
          onClick={() => onPick(name)}
        >
          <span style={{ backgroundColor: hex }} />
        </button>
      ))}
    </div>
  );
}
