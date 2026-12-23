'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './confirm-action.module.css';

export function ConfirmAction({
  title,
  body,
  confirmLabel,
  onConfirm,
  onDismiss,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const ignoreClose = useRef(false);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => { setHost(document.body); }, []);

  useEffect(() => {
    const dialogNode = dialog.current;
    if (!dialogNode) return;
    if (!dialogNode.open) dialogNode.showModal();

    let removeDismiss: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (event: PointerEvent) => {
        const rect = dialogNode.getBoundingClientRect();
        return event.clientX < rect.left || event.clientX > rect.right
          || event.clientY < rect.top || event.clientY > rect.bottom;
      };
      const onDown = (event: PointerEvent) => { pressedOutside = outside(event); };
      const onUp = (event: PointerEvent) => {
        if (pressedOutside && outside(event)) dialogNode.close();
      };
      dialogNode.addEventListener('pointerdown', onDown);
      dialogNode.addEventListener('pointerup', onUp);
      removeDismiss = () => {
        dialogNode.removeEventListener('pointerdown', onDown);
        dialogNode.removeEventListener('pointerup', onUp);
      };
    }

    return () => {
      removeDismiss?.();
      if (!dialogNode.open) return;
      // Strict mode and unmount close the dialog. That close is not Go back.
      ignoreClose.current = true;
      dialogNode.close();
    };
  }, [host]);

  if (!host) return null;

  return createPortal(
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      closedby="any"
      onClose={() => {
        if (ignoreClose.current) {
          ignoreClose.current = false;
          return;
        }
        const confirmed = dialog.current?.returnValue === 'confirm';
        if (dialog.current) dialog.current.returnValue = '';
        if (confirmed) onConfirm();
        else onDismiss();
      }}
    >
      <h1 id={titleId}>{title}</h1>
      <p>{body}</p>
      <form method="dialog" className={styles.actions}>
        <button type="submit" className="secondary" autoFocus>Go back</button>
        <button type="submit" value="confirm">{confirmLabel}</button>
      </form>
    </dialog>,
    host,
  );
}
