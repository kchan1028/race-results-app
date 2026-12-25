'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { pages, tour } from '../../content/help';
import styles from './help.module.css';

type StaffPage = Exclude<keyof typeof pages, 'publicResults'>;

const guideKey = 'race-results-guide';

/** The job that matches this screen. Sign-in is the step before create. */
const pageStep = {
  createEvent: 1,
  importRiders: 2,
  visibility: 3,
  series: 3,
  startWave: 4,
  timing: 5,
  waveReview: 6,
} as const satisfies Record<StaffPage, number>;

/**
 * Seven jobs in working order. The panel stays closed until Guide me.
 * Turning it off only hides the invitation. Show the guide again still opens it.
 */
export function GuideMe({ page }: { page: StaffPage }) {
  const reactId = useId().replace(/:/g, '');
  const tourId = `guide-${reactId}`;
  const titleId = `guide-title-${reactId}`;
  const opener = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [off, setOff] = useState(false);
  const [open, setOpen] = useState(false);
  const [inline, setInline] = useState(false);
  const [step, setStep] = useState<number>(pageStep[page]);
  const item = tour[step];
  const last = step === tour.length - 1;

  useEffect(() => {
    try {
      setOff(localStorage.getItem(guideKey) === 'off');
    } catch {
      setOff(false);
    }
  }, []);

  useEffect(() => {
    const name = `--guide-${reactId}`;
    opener.current?.style.setProperty('anchor-name', name);
    dialog.current?.style.setProperty('position-anchor', name);
  }, [reactId, inline]);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !node.matches(':popover-open')) return;
      event.preventDefault();
      event.stopPropagation();
      node.hidePopover();
    };
    node.addEventListener('keydown', onKey);
    return () => node.removeEventListener('keydown', onKey);
  }, [inline]);

  useEffect(() => {
    if (!open && !inline) return;
    const node = dialog.current;
    if (open && node && 'showPopover' in node && !node.matches(':popover-open')) node.showPopover();
    title.current?.focus();
  }, [open, inline, step]);

  function rememberOff() {
    try {
      localStorage.setItem(guideKey, 'off');
    } catch {
      // Storage can be blocked. The invitation still hides for this visit.
    }
    setOff(true);
  }

  function start() {
    setStep(pageStep[page]);
    const node = dialog.current;
    if (node && 'showPopover' in node) {
      setInline(false);
      setOpen(true);
      return;
    }
    setOpen(false);
    setInline(true);
  }

  function hide(turnOff: boolean) {
    if (turnOff) rememberOff();
    setOpen(false);
    setInline(false);
    const node = dialog.current;
    if (node?.matches(':popover-open')) node.hidePopover();
    opener.current?.focus();
  }

  const body = (
    <>
      <h2 id={titleId} ref={title} tabIndex={-1}>{item.title}</h2>
      <p className="hint">Job {step + 1} of {tour.length}</p>
      <p>{item.body}</p>
      <div className={styles.actions}>
        <button type="button" onClick={() => (last ? hide(true) : setStep((current) => current + 1))}>
          {last ? 'Done' : 'Next'}
        </button>
        {step > 0 && (
          <button type="button" className="secondary" onClick={() => setStep((current) => current - 1)}>Back</button>
        )}
        <button
          type="button"
          className="secondary"
          {...(inline ? {} : { popoverTarget: tourId, popoverTargetAction: 'hide' as const })}
          onClick={() => hide(false)}
        >
          Close
        </button>
        <button
          type="button"
          className="secondary"
          {...(inline ? {} : { popoverTarget: tourId, popoverTargetAction: 'hide' as const })}
          onClick={() => hide(true)}
        >
          Turn the guide off
        </button>
      </div>
    </>
  );

  return (
    <>
      {off ? null : <p className="hint">Guide me walks through the jobs in the order you do them.</p>}
      <button ref={opener} type="button" className="secondary" onClick={start}>
        {off ? 'Show the guide again' : 'Guide me'}
      </button>
      {inline ? <div className={styles.tourPanel}>{body}</div> : (
        <dialog
          ref={dialog}
          id={tourId}
          className={styles.tour}
          popover="manual"
          aria-labelledby={titleId}
          onToggle={(event) => {
            if (event.newState === 'closed') {
              setOpen(false);
              opener.current?.focus();
            }
          }}
        >
          {body}
        </dialog>
      )}
    </>
  );
}
