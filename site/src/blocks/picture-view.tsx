import { useMemo } from 'react';
import { NoPicture, Picture } from '../parts/picture.tsx';
import { typeOf } from '../parts/picture-type.ts';
import { at, text } from '../read/parts.ts';
import { t } from '../text.ts';
import { display } from './shown.tsx';

const MOST_BYTES = 1 << 20;

/** A picture of the plugin. */
export default display(
  ({ has, block }) => {
    const data = at(has, 'value');
    const bytes = data instanceof Uint8Array ? data : undefined;
    const type = bytes && typeOf(bytes);
    const blob = useMemo(
      () =>
        bytes && type && bytes.length <= MOST_BYTES
          ? new Blob([bytes.slice()], { type })
          : undefined,
      [bytes, type],
    );
    const caption = text(has, 'text') ?? block.title;
    if (!bytes) return <p className="sp-help">{t('There is nothing to show yet.')}</p>;
    if (bytes.length > MOST_BYTES) {
      return <p className="sp-problem">{t('This picture is larger than 1 MB.')}</p>;
    }
    if (!blob) return <NoPicture />;
    return <Picture blob={blob} caption={caption} alt={text(has, 'alt') ?? caption} />;
  },
  { named: true },
);
