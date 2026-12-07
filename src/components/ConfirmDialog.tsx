import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { tr } from '../i18n';

export function ConfirmDialog({ title, message, confirmLabel, danger = false, holdToUnlock = false, onConfirm, onCancel }: {
  title: string; message: string; confirmLabel: string; danger?: boolean;
  holdToUnlock?: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const [unlocked, setUnlocked] = useState(!holdToUnlock);
  const [holding, setHolding] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [progress, setProgress] = useState(0);
  const cancelHold = () => { if (timer.current) clearTimeout(timer.current); if (ticker.current) clearInterval(ticker.current); timer.current = null; ticker.current = null; setHolding(false); setSecondsLeft(5); setProgress(0); };
  const beginHold = () => {
    if (timer.current || unlocked) return;
    const started = performance.now();
    setHolding(true);
    setSecondsLeft(5);
    setProgress(0);
    ticker.current = setInterval(() => { const elapsed = performance.now() - started; setProgress(Math.min(1, elapsed / 5000)); setSecondsLeft(Math.max(0, Math.ceil((5000 - elapsed) / 1000))); }, 50);
    timer.current = setTimeout(() => { if (ticker.current) clearInterval(ticker.current); ticker.current = null; timer.current = null; setHolding(false); setProgress(1); setSecondsLeft(0); setUnlocked(true); }, 5000);
  };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => { if (timer.current) clearTimeout(timer.current); if (ticker.current) clearInterval(ticker.current); previous?.focus(); };
  }, []);
  return <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <div ref={dialogRef} className="modal-glass confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
        if (event.key === 'Tab') {
          const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
          if (!buttons?.length) return;
          if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1].focus(); }
          else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0].focus(); }
        }
      }}>
      <div className="confirm-dialog-icon"><AlertTriangle size={20} aria-hidden="true" /></div>
      <h2 id="confirm-title">{title}</h2>
      <p id="confirm-message">{message}</p>
      {holdToUnlock && <div className="confirm-hold" aria-live="polite">{unlocked ? tr('Vous pouvez maintenant confirmer.') : tr('Maintenez le bouton pendant 5 secondes, puis confirmez.')}</div>}
      <div className="confirm-dialog-actions">
        <button ref={cancelRef} type="button" className="btn btn-glass" onClick={onCancel}>{tr('Annuler')}</button>
        {holdToUnlock && !unlocked ? <button type="button" className="btn btn-danger confirm-hold-button" aria-pressed={holding}
          onPointerDown={(event) => { if (event.button === 0) beginHold(); }} onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold} onBlur={cancelHold}
          onKeyDown={(event) => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); beginHold(); } }}
          onKeyUp={(event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); cancelHold(); } }}>
          <span className="confirm-hold-fill" aria-hidden="true" style={{ transform: `scaleX(${progress})` }} />
          <span className="confirm-hold-label">{holding ? tr('Maintenez… {0} s', secondsLeft) : tr('Maintenir 5 secondes')}</span>
        </button> : <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>{confirmLabel}</button>}
      </div>
    </div>
  </div>;
}
