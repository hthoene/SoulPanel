import { Button } from '@slop2gether/react/button';
import { Dialog } from '@slop2gether/react/dialog';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { t } from '../text.ts';

/** A dialog that is open as long as it is drawn. Escape and a press beside it close it. */
export function Modal({
  title,
  action,
  danger,
  wide,
  back = t('Cancel'),
  onSubmit,
  onClose,
  children,
}: {
  readonly title: string;
  readonly action?: string | undefined;
  readonly danger?: boolean;
  readonly wide?: boolean;
  readonly back?: string;
  readonly onSubmit?: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    if (element && !element.open) element.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <Dialog
      ref={dialog}
      aria-labelledby={id}
      stickyHeader
      stickyActions
      className={wide ? 'sp-modal-wide' : undefined}
      onClose={onClose}
    >
      <form
        className="s2g-dialog-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onSubmit?.();
        }}
      >
        <div className="s2g-dialog-header">
          <h2 className="s2g-dialog-title" id={id}>
            {title}
          </h2>
        </div>
        <div className="s2g-dialog-body sp-modal-body">{children}</div>
        <div className="s2g-dialog-actions">
          <Button onClick={() => dialog.current?.requestClose()}>{back}</Button>
          {action && (
            <Button type="submit" variant={danger ? 'destructive' : 'primary'}>
              {action}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
