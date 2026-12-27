import { Button } from '@slop2gether/react/button';
import { Progress } from '@slop2gether/react/progress';
import { useState } from 'react';
import { usePanel, usePart } from '../panel.ts';
import type { Work } from '../protocol.ts';
import { number, text } from '../read/parts.ts';
import { ago, keyOf } from '../values.ts';
import { number as write, t } from '../text.ts';
import type { BlockProps } from './kind.ts';
import { display } from './shown.tsx';

const ENDS = {
  done: () => t('Done'),
  unsaved: () => t('In force, but not on the disk'),
  refused: () => t('Refused. Nothing has changed.'),
  other: () => t('Over, and a part of it may have happened.'),
};

const percent = (share: number) => write(share, { style: 'percent', maximumFractionDigits: 0 });

/** How far something is, and the way to stop it. */
export function WorkView({ work }: { readonly work: Work }) {
  const panel = usePanel();
  const [problem, setProblem] = useState<string>();
  const [isStopping, setStopping] = useState(false);
  const { id, title, share, end, since, by, canStop, said } = work;
  const facts = [
    work.text !== said && work.text,
    by !== undefined && t('by {name}', { name: by }),
    since !== undefined && ago(since),
    !canStop && !end && t('It cannot be stopped'),
  ].filter(Boolean);
  return (
    <div className="sp-work">
      {end ? (
        <p>
          <strong>{title}</strong> <span>{ENDS[end]()}</span>
        </p>
      ) : (
        <Progress
          label={title}
          {...(share !== undefined && { value: share, max: 1, formatValue: percent })}
        />
      )}
      {said && <p>{said}</p>}
      <p className="sp-help">{facts.join(' · ')}</p>
      {canStop && !end && (
        <Button
          aria-label={t('Stop {title}', { title })}
          disabled={isStopping}
          onClick={() => {
            setStopping(true);
            void panel.stopWork(id).then((why) => {
              setProblem(why);
              setStopping(why === undefined);
            });
          }}
        >
          {isStopping ? t('Stopping …') : t('Stop')}
        </Button>
      )}
      {problem && <p className="sp-problem">{problem}</p>}
    </div>
  );
}

/** One work by its id, as long as the server still knows it. */
export function WorkLine({ id }: { readonly id: string }) {
  const work = usePart((state) => state.work.find((one) => one.id === id));
  return work ? (
    <WorkView work={work} />
  ) : (
    <p className="sp-help">{t('Your server is working on it.')}</p>
  );
}

const Told = display(
  ({ has, block }) => {
    const share = number(has, 'share') ?? number(has, 'value');
    return (
      <div className="sp-work">
        <Progress
          label={block.title}
          {...(share !== undefined && { value: share, max: 1, formatValue: percent })}
        />
        <p className="sp-help">{text(has, 'text')}</p>
      </div>
    );
  },
  { named: true },
);

/** With `content` what the plugin tells, otherwise all work that belongs to this page. */
export function ProgressView(props: BlockProps) {
  const { block, place } = props;
  const work = usePart((state) => state.work);
  if (text(block.raw, 'content') !== undefined || number(block.raw, 'share') !== undefined) {
    return <Told {...props} />;
  }
  const own = work.filter((one) => one.place && keyOf(one.place) === keyOf(place));
  if (!own.length) return null;
  return (
    <div id={block.id} className="s2g-card sp-tile">
      {own.map((one) => (
        <WorkView key={one.id} work={one} />
      ))}
    </div>
  );
}
