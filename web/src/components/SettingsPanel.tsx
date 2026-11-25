/**
 * Settings card used by both tools. On narrow screens (stacked layout) it has a
 * Hide/Show button and a one-line summary while hidden, so results get the screen.
 * On wide screens the settings sit beside the results and are always shown.
 */
import { useId, type FormEvent, type ReactNode } from 'react';

export const NARROW_QUERY = '(max-width: 52rem)';

export default function SettingsPanel({ title, summary, collapsed, onCollapsedChange, onSubmit, footer, children }: {
  title: string;
  /** Shown while collapsed, e.g. "B ions, 50 keV, into Si 400 nm". */
  summary: string;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  /** Rendered after the collapsible part, so it stays visible (run controls). */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  const bodyId = useId();
  return (
    <form className={`inputs card${collapsed ? ' is-collapsed' : ''}`} aria-labelledby={headingId} onSubmit={onSubmit} noValidate>
      <div className="settings-head">
        <h2 id={headingId} className="settings-title">{title}</h2>
        <button
          type="button"
          className="button-secondary settings-toggle"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={() => onCollapsedChange(!collapsed)}
        >
          {collapsed ? 'Show settings' : 'Hide settings'}
        </button>
      </div>
      {collapsed && <p className="settings-summary">{summary}</p>}
      <div id={bodyId} className="settings-body">
        {children}
      </div>
      {footer}
    </form>
  );
}
