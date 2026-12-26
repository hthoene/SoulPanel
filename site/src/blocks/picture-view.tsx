import { Figure } from '@slop2gether/react/figure';
import { useEffect, useMemo, useState } from 'react';
import { at, text } from '../read/parts.ts';
import { t } from '../text.ts';
import { display } from './shown.tsx';

const MOST_BYTES = 1 << 20;

/** By its first bytes, whatever the plugin says it is. */
function typeOf(bytes: Uint8Array): string | undefined {
  const starts = (...signs: readonly number[]) => signs.every((sign, i) => bytes[i] === sign);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  return starts(0xff, 0xd8, 0xff) ? 'image/jpeg' : undefined;
}

/** A picture of the plugin. Only the browser decodes it. */
export default display(
  ({ has, block }) => {
    const data = at(has, 'value');
    const bytes = data instanceof Uint8Array ? data : undefined;
    const type = bytes && typeOf(bytes);
    const [url, setUrl] = useState<string>();
    const [isBroken, setBroken] = useState(false);
    const blob = useMemo(
      () =>
        bytes && type && bytes.length <= MOST_BYTES
          ? new Blob([bytes.slice()], { type })
          : undefined,
      [bytes, type],
    );
    useEffect(() => {
      if (!blob) return;
      const own = URL.createObjectURL(blob);
      setUrl(own);
      setBroken(false);
      return () => URL.revokeObjectURL(own);
    }, [blob]);
    const caption = text(has, 'text') ?? block.title;
    if (!bytes) return <p className="sp-help">{t('There is nothing to show yet.')}</p>;
    if (bytes.length > MOST_BYTES) {
      return <p className="sp-problem">{t('This picture is larger than 1 MB.')}</p>;
    }
    if (!type || isBroken) {
      return <p className="sp-problem">{t('This is no picture that can be shown here.')}</p>;
    }
    return (
      <Figure className="sp-picture" caption={caption}>
        <img src={url} alt={text(has, 'alt') ?? caption} onError={() => setBroken(true)} />
      </Figure>
    );
  },
  { named: true },
);
