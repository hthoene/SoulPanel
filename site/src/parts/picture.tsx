import { Figure } from '@slop2gether/react/figure';
import { useCallback, useState } from 'react';
import { t } from '../text.ts';

/** Only the browser decodes it. */
export function Picture({
  blob,
  caption,
  alt,
}: {
  readonly blob: Blob;
  readonly caption?: string;
  readonly alt: string;
}) {
  const [broken, setBroken] = useState<Blob>();
  const show = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) return;
      const own = URL.createObjectURL(blob);
      image.src = own;
      return () => URL.revokeObjectURL(own);
    },
    [blob],
  );
  if (broken === blob) return <NoPicture />;
  const image = <img ref={show} alt={alt} onError={() => setBroken(blob)} />;
  return caption === undefined ? (
    <div className="sp-picture">{image}</div>
  ) : (
    <Figure className="sp-picture" caption={caption}>
      {image}
    </Figure>
  );
}

export const NoPicture = () => (
  <p className="sp-problem">{t('This is no picture that can be shown here.')}</p>
);
