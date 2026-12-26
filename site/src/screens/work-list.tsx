import { TextLink } from '@slop2gether/react/text-link';
import { WorkView } from '../blocks/work-views.tsx';
import { usePanel, usePart } from '../panel.ts';
import { addressOf } from '../route.ts';
import { t } from '../text.ts';

/** What the plugins are working on, and what they have finished lately. */
export default function WorkList() {
  const panel = usePanel();
  const work = usePart((state) => state.work);
  return (
    <section className="s2g-card sp-work-list" aria-labelledby="work">
      <h2 id="work">{t('Going on')}</h2>
      {work.map((one) => (
        <div key={one.id}>
          <WorkView work={one} />
          {one.place && (
            <TextLink href={addressOf(one.place)}>
              {t('To {page}', { page: panel.title(one.plugin) })}
            </TextLink>
          )}
        </div>
      ))}
    </section>
  );
}
