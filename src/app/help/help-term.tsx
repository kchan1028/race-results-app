'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { GlossaryEntry } from '../../content/help';
import styles from './help.module.css';

/**
 * The short definition opens on hover, focus, or a tap. Learn more opens the longer note.
 * The hint sits in a popover. The longer note is a modal dialog.
 */
export function HelpTerm({ entry, children }: { entry: GlossaryEntry; children?: ReactNode }) {
  const reactId = useId().replace(/:/g, '');
  const tipId = `help-tip-${reactId}`;
  const titleId = `help-title-${reactId}`;
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  // The popover and dialog are not phrasing content. They mount on body so a word can sit in a paragraph or heading.
  const [host, setHost] = useState<HTMLElement | null>(null);
  // Browsers without popover="hint" treat that value as manual, which never light-dismisses.
  // The open path switches the popover to auto. React must keep that value or the next render closes it.
  const [popoverMode, setPopoverMode] = useState<'hint' | 'auto'>('hint');

  useEffect(() => {
    setHost(document.body);
  }, []);

  useEffect(() => {
    const tipNode = tip.current;
    const buttonNode = button.current;
    const dialogNode = dialog.current;
    if (!tipNode || !buttonNode || !dialogNode) return;

    const onBeforeToggle = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'open') return;
      const probe = document.createElement('div');
      probe.popover = 'hint';
      if (probe.popover !== 'hint') {
        tipNode.popover = 'auto';
        setPopoverMode('auto');
      }
    };
    const onToggle = () => setExpanded(tipNode.matches(':popover-open'));
    tipNode.addEventListener('beforetoggle', onBeforeToggle, true);
    tipNode.addEventListener('toggle', onToggle, true);

    let removeInterest: (() => void) | undefined;
    if ('interestForElement' in HTMLButtonElement.prototype) {
      buttonNode.setAttribute('interestfor', tipId);
    } else if ('showPopover' in tipNode) {
      let timer = 0;
      const show = () => {
        window.clearTimeout(timer);
        const anotherOpen = document.querySelector('[data-help-tip]:popover-open');
        timer = window.setTimeout(() => tipNode.showPopover(), anotherOpen ? 0 : 160);
      };
      const onFocus = () => tipNode.showPopover();
      buttonNode.addEventListener('pointerenter', show);
      buttonNode.addEventListener('focus', onFocus);
      removeInterest = () => {
        window.clearTimeout(timer);
        buttonNode.removeEventListener('pointerenter', show);
        buttonNode.removeEventListener('focus', onFocus);
      };
    }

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
      tipNode.removeEventListener('beforetoggle', onBeforeToggle, true);
      tipNode.removeEventListener('toggle', onToggle, true);
      removeInterest?.();
      removeDismiss?.();
    };
  }, [host, tipId]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.term}
        data-help-term=""
        popoverTarget={tipId}
        popoverTargetAction="show"
        aria-expanded={expanded}
        onClick={() => {
          if (!('showPopover' in HTMLElement.prototype)) dialog.current?.showModal();
        }}
      >
        {children ?? entry.term}
      </button>
      {host && createPortal(
        <>
          <div
            ref={tip}
            id={tipId}
            className={styles.tip}
            popover={popoverMode}
            role="tooltip"
            data-help-tip=""
          >
            <p>{entry.short}</p>
            <button type="button" className="secondary" onClick={() => dialog.current?.showModal()}>
              Learn more<span className="visually-hidden"> about {entry.term}</span>
            </button>
          </div>
          <dialog ref={dialog} className={styles.dialog} data-help-dialog="" aria-labelledby={titleId} closedby="any">
            <h1 id={titleId}>{entry.term}</h1>
            <p>{entry.more}</p>
            <form method="dialog">
              <button type="submit" autoFocus>Close</button>
            </form>
          </dialog>
        </>,
        host,
      )}
    </>
  );
}
