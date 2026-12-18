import { useEffect, useRef, type ReactNode } from 'react';
import { CloseIcon } from './icons';
import { useI18n } from '../lib/i18n';

type Props = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Nearly the whole window, for tables. */
  full?: boolean;
};

/**
 * A native <dialog>: the browser handles focus trapping, Esc and the backdrop, and the dialog
 * always sits centred in the viewport (v2 modals were positioned by hand and drifted, #3).
 */
export function Modal({ open, onClose, title, children, footer, wide, full }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useI18n();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`modal${full ? ' modal--full' : wide ? ' modal--wide' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on the backdrop
      }}
      aria-label={title}
    >
      {open && (
        <>
          <div className="modal__head">
            <h2>{title}</h2>
            <button
              className="btn btn--icon btn--ghost"
              onClick={onClose}
              aria-label={t('Zatvori', 'Close')}
            >
              <CloseIcon />
            </button>
          </div>
          <div className="modal__body">{children}</div>
          {footer && <div className="modal__foot">{footer}</div>}
        </>
      )}
    </dialog>
  );
}
