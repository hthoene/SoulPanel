import { Button } from '@slop2gether/react/button';
import { FileInput } from '@slop2gether/react/file-input';
import { FormField } from '@slop2gether/react/form-field';
import { Progress } from '@slop2gether/react/progress';
import { type UploadItem, UploadList } from '@slop2gether/react/upload-list';
import { formatFileSize } from '@slop2gether/theme/components/file-size.mjs';
import { type ReactNode, use, useEffect, useRef } from 'react';
import type { Where } from '../fields/use-field.ts';
import { usePanel, usePart } from '../panel.ts';
import { emptyField } from '../parts/file-field.ts';
import { Picture } from '../parts/picture.tsx';
import { saying } from '../screens/saying.ts';
import { listed, locale, t } from '../text.ts';
import { isOver, transfersOf, type Upload, useUploads } from '../transfers.ts';
import { useBarred } from './button-views.tsx';
import type { ImportBlock } from './files.ts';
import { Items } from './item.tsx';
import type { BlockProps } from './kind.ts';
import { Outcome } from './pressing.tsx';
import { InCard } from './shown.tsx';

export const sizeOf = (bytes: number) => formatFileSize(bytes, locale(), { binary: true });

/** Takes files, shows how far they are, and what each would do before it does it. */
export default function ImportView({ block, place, home, where }: BlockProps<ImportBlock>) {
  const panel = usePanel();
  const transfers = transfersOf(panel);
  const own: Where = { place, home, where };
  const uploads = useUploads(transfers, own, block.id);
  const allowed = usePart((state) => state.start?.files?.most);
  const online = usePart((state) => state.online);
  const isInside = use(InCard);
  const closed = useBarred(block, 'file-1');
  const isOff = panel.connection.can.has('file-1') && allowed === undefined;
  // Without a connection a file can be chosen all the same: it waits here.
  const barred =
    block.missing === undefined && isOff
      ? t('Files are switched off on this server.')
      : online || block.missing !== undefined
        ? closed
        : undefined;
  const most = Math.min(block.most, allowed ?? Infinity);
  const { kinds, several, title, help } = block;
  const active = uploads.filter((one) => !isOver(one));
  const isFull = !several && active.length > 0;
  const limits = [
    kinds.length > 0 && listed(kinds.map((kind) => `.${kind}`)),
    Number.isFinite(most) && t('up to {size}', { size: sizeOf(most) }),
  ].filter(Boolean);

  const choose = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    // What does not fit stays in the field, which says why.
    if (isFull || !files.length || !files.every((file) => fits(file, kinds, most))) return;
    emptyField(input);
    transfers.add(own, block.id, files);
  };

  const body = (
    <>
      {barred !== undefined ? (
        <p className="sp-help">
          {help} <span className="sp-notes">{barred}</span>
        </p>
      ) : (
        <FormField
          label={isInside ? title : several ? t('Choose files') : t('Choose a file')}
          hint={[isInside && help, limits.join(', ')].filter(Boolean).join(' ')}
        >
          <FileInput
            multiple={several}
            accept={kinds.map((kind) => `.${kind}`).join(',')}
            validateAccept
            minFileSize={1}
            {...(Number.isFinite(most) && { maxFileSize: most })}
            binary
            locale={locale()}
            showFileSize
            {...(several && { removeInvalidLabel: t('Leave out what does not fit') })}
            formatError={t('This kind of file is not taken here.')}
            minSizeError={t('This file is empty.')}
            dropLabel={
              isFull
                ? t('One file at a time. Finish this one or cancel it.')
                : several
                  ? t('Choose files or drop them here')
                  : t('Choose a file or drop it here')
            }
            aria-disabled={isFull}
            onChange={(event) => choose(event.currentTarget)}
          />
        </FormField>
      )}
      <Rows uploads={uploads} transfers={transfers} title={title} />
      {uploads.map((up) => (
        <Plan key={up.key} up={up} block={block} transfers={transfers} {...own} />
      ))}
    </>
  );
  if (isInside) {
    return (
      <div id={block.id} className="sp-show sp-files" role="group" aria-label={title}>
        {body}
      </div>
    );
  }
  return (
    <section id={block.id} className="s2g-card sp-tile sp-show sp-files" aria-label={title}>
      <h2>{title}</h2>
      {barred === undefined && help && <p className="sp-help">{help}</p>}
      {body}
    </section>
  );
}

const fits = ({ name, size }: File, kinds: readonly string[], most: number) =>
  size > 0 &&
  size <= most &&
  (!kinds.length || kinds.some((kind) => name.toLowerCase().endsWith(`.${kind}`)));

type Transfers = ReturnType<typeof transfersOf>;

/** Those that are on their way, or did not get there. */
function Rows({
  uploads,
  transfers,
  title,
}: {
  readonly uploads: readonly Upload[];
  readonly transfers: Transfers;
  readonly title: string;
}) {
  const items = uploads.flatMap(({ key: id, name, bytes: size, stage }): UploadItem[] => {
    const base = { id, name, size };
    switch (stage.kind) {
      case 'waiting':
        return [{ ...base, status: 'queued' }];
      case 'sending':
        return [
          {
            ...base,
            status: stage.isPaused ? 'paused' : 'uploading',
            progress: size ? (stage.at / size) * 100 : 0,
          },
        ];
      case 'failed':
        return [{ ...base, status: 'failed', error: stage.text }];
      case 'canceled':
        return [{ ...base, status: 'canceled' }];
      default:
        return [];
    }
  });
  const held = uploads.find(({ hold, stage }) => hold !== undefined && stage.kind === 'sending');
  return (
    <>
      <UploadList
        aria-label={t('Files for “{title}”', { title })}
        items={items}
        binary
        locale={locale()}
        labels={{ queued: t('Waits for the one before'), failed: t('Nothing was changed') }}
        onPause={(id) => transfers.pause(id, true)}
        onResume={(id) => transfers.pause(id, false)}
        onCancel={(id) => transfers.cancel(id)}
        onRetry={(id) => transfers.retry(id)}
        onRemove={(id) => transfers.remove(id)}
      />
      <div role="status">{held && <p className="sp-remark">{held.hold}</p>}</div>
    </>
  );
}

/** What stands between a file that has come and what it changes. */
function Plan({
  up: { key, name, stage, hold, picture },
  block,
  transfers,
  ...where
}: Where & {
  readonly up: Upload;
  readonly block: ImportBlock;
  readonly transfers: Transfers;
}) {
  const panel = usePanel();
  const online = usePart((state) => state.online);
  const box = useRef<HTMLDivElement>(null);
  const { kind } = stage;
  const isBusy = kind === 'confirming';
  const before = useRef(kind);
  useEffect(() => {
    // The button that was pressed is gone.
    const wasAsked = before.current === 'confirming' || before.current === 'blocked';
    if (wasAsked && document.activeElement === document.body) box.current?.focus();
    before.current = kind;
  }, [kind]);
  if (kind === 'waiting' || kind === 'sending' || kind === 'failed' || kind === 'canceled') {
    return null;
  }
  const frame = (children: ReactNode) => (
    <div ref={box} className="sp-plan" role="group" aria-label={name} tabIndex={-1}>
      <p className="sp-plan-name">
        <bdi>{name}</bdi>
      </p>
      {children}
    </div>
  );
  if (kind === 'blocked') {
    return frame(
      <>
        <p role="status">
          {t('“{name}” from before is still on its way, and only one goes at a time.', {
            name: stage.by,
          })}
        </p>
        <p className="sp-help">{t('To go on with that one, choose the same file again.')}</p>
        <div className="sp-actions">
          <Button onClick={() => transfers.decide(key, true)}>{t('Give up the other one')}</Button>
          <Button onClick={() => transfers.cancel(key)}>{t('Cancel this one')}</Button>
        </div>
      </>,
    );
  }
  if (kind === 'reading') {
    return frame(
      <>
        <Progress
          label={t('{plugin} reads the file', { plugin: panel.title(where.place.plugin) })}
        />
        {hold !== undefined && <p className="sp-remark">{hold}</p>}
        <div className="sp-actions">
          <Button onClick={() => transfers.cancel(key)}>{t('Cancel')}</Button>
        </div>
      </>,
    );
  }
  if (kind === 'done') {
    const { done, proposed } = stage;
    return frame(<Outcome pressing={{ result: done, proposed, busy: undefined }} {...where} />);
  }
  const { preview } = stage;
  const isPower = preview.mark === 'power';
  return frame(
    <>
      <div role="status">
        <p className="sp-plan-text">{preview.text}</p>
        {!isBusy && (
          <p className="sp-help">{t('This is what would happen. Nothing has changed yet.')}</p>
        )}
      </div>
      {picture && <Picture blob={picture} alt={t('The picture you have chosen')} />}
      <InCard value={true}>
        <Items items={preview.items} can={NOTHING} {...where} />
      </InCard>
      {isPower && (
        <p className="sp-remark">
          {t(
            'Your server will ask you in the game first, because this file can give somebody power over it.',
          )}
        </p>
      )}
      {!isPower && preview.mark === 'careful' && (
        <p className="sp-remark">{t('Look at it carefully: this can change a lot at once.')}</p>
      )}
      <div role="status">
        {kind === 'ready' && stage.problem !== undefined && (
          <p className="sp-problem">{stage.problem}</p>
        )}
        {isBusy && <p>{saying(stage.step, (plugin) => panel.title(plugin))}</p>}
        {!online && !isBusy && <p className="sp-help">{t('This waits for the connection.')}</p>}
      </div>
      <div className="sp-actions">
        <Button
          variant={isPower || preview.mark === 'careful' ? 'destructive' : 'primary'}
          aria-disabled={isBusy || !online}
          onClick={() => {
            if (!isBusy && online) transfers.decide(key, true);
          }}
        >
          {block.title}
        </Button>
        <Button
          aria-disabled={isBusy}
          onClick={() => {
            if (!isBusy) transfers.cancel(key);
          }}
        >
          {t('Leave it as it is')}
        </Button>
      </div>
    </>,
  );
}

const NOTHING = new Set<never>();
