import { Button } from '@slop2gether/react/button';
import { Progress } from '@slop2gether/react/progress';
import { formatFileSize } from '@slop2gether/theme/components/file-size.mjs';
import { CheckIcon } from '../parts/icons.tsx';
import { usePanel, usePart } from '../panel.ts';
import { locale, number, t } from '../text.ts';
import { transfersOf, useDownload } from '../transfers.ts';
import { useBarred } from './button-views.tsx';
import type { FileBlock } from './files.ts';
import type { BlockProps } from './kind.ts';

const percent = (share: number) => number(share, { style: 'percent', maximumFractionDigits: 0 });

/** Gives a file, which is put together here and only saved once all of it is right. */
export default function ExportView({ block, place, home, where }: BlockProps<FileBlock>) {
  const panel = usePanel();
  const transfers = transfersOf(panel);
  const own = { place, home, where };
  const { stage, hold } = useDownload(transfers, own, block.id) ?? {};
  const allowed = usePart((state) => state.start?.files);
  const closed = useBarred(block, 'file-1');
  const isOff = block.missing === undefined && panel.connection.can.has('file-1') && !allowed;
  const barred = isOff ? t('Files are switched off on this server.') : closed;
  const isComing = stage?.kind === 'coming';
  return (
    <div id={block.id} className="sp-do sp-show">
      <div>
        <Button
          aria-describedby={`${block.id}-about`}
          disabled={barred !== undefined && !isComing}
          aria-disabled={isComing}
          onClick={() => transfers.fetch(own, block.id)}
        >
          {block.title}
        </Button>
        <span id={`${block.id}-about`} className="sp-help">
          {block.help}
          {barred !== undefined && !isComing && <span className="sp-notes"> {barred}</span>}
        </span>
      </div>
      {isComing && (
        <div className="sp-coming">
          <Progress
            label={
              stage.bytes === undefined ? t('The file is being made') : t('The file is coming')
            }
            {...(stage.bytes !== undefined && {
              value: stage.at,
              max: stage.bytes || 1,
              formatValue: (value: number, max: number) => percent(value / max),
            })}
          />
          <Button
            aria-label={t('Cancel: {title}', { title: block.title })}
            onClick={() => transfers.drop(own, block.id)}
          >
            {t('Cancel')}
          </Button>
        </div>
      )}
      <div role="status">
        {hold !== undefined && <p className="sp-remark">{hold}</p>}
        {stage?.kind === 'failed' && <p className="sp-problem">{stage.text}</p>}
        {stage?.kind === 'done' && (
          <p className="sp-done">
            <CheckIcon />
            <span>
              <bdi>{stage.name}</bdi>{' '}
              <span className="sp-help">
                {t('{size}, saved by your browser', {
                  size: formatFileSize(stage.bytes, locale(), { binary: true }),
                })}
              </span>
            </span>
          </p>
        )}
      </div>
    </div>
  );
}
