import { DescriptionList } from '@slop2gether/react/description-list';
import { TextDiff } from '@slop2gether/react/text-diff';
import { Words } from '../parts/prose.tsx';
import { text } from '../read/parts.ts';
import { t } from '../text.ts';
import { factsIn } from './show-views.tsx';
import { display } from './shown.tsx';

/** What would happen. The plugin has worked it out without doing it. */
export default display(({ has, block }) => {
  const [was, now, words] = [text(has, 'was'), text(has, 'now'), text(has, 'text')];
  const facts = factsIn(has);
  if (!facts.length && words === undefined && was === undefined && now === undefined) {
    return <p className="sp-help">{t('Nothing would change.')}</p>;
  }
  return (
    <>
      {words !== undefined && <Words text={words} />}
      {facts.length > 0 && <DescriptionList compact items={facts} />}
      {(was !== undefined || now !== undefined) && (
        <TextDiff label={block.title} before={was ?? ''} after={now ?? ''} />
      )}
    </>
  );
});
