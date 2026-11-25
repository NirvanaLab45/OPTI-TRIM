import { useId, useState, type ReactNode } from 'react';
import { HELP, type HelpId } from '../help';

/**
 * A "?" button that shows a short plain-language explanation in place (a
 * disclosure, not a hover tooltip, so it works with touch, keyboard and screen
 * readers). Put it in a `.label-row` next to a label or heading; the panel takes
 * the full row width below them.
 */
export function HelpButton({ topic }: { topic: HelpId }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const t = HELP[topic];
  return (
    <>
      <button
        type="button"
        className="help-button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Help: ${t.title}`}
        title={`Help: ${t.title}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="help-dot" aria-hidden="true">?</span>
      </button>
      <div id={id} className="help-panel" hidden={!open} role="note" aria-label={t.title}>
        {t.body.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
    </>
  );
}

/** A label (or legend/heading content) with its help button. */
export function LabelRow({ children, topic }: { children: ReactNode; topic: HelpId }) {
  return (
    <div className="label-row">
      {children}
      <HelpButton topic={topic} />
    </div>
  );
}
