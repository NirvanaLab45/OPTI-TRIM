/**
 * Periodic-table element picker (H to U, Z 1–92) in a modal dialog.
 *
 * - Native <dialog> with showModal(): focus stays inside, Escape closes, focus
 *   returns to the button that opened it.
 * - The table is one tab stop (roving tabindex); arrow keys move between cells in
 *   the standard layout, Home/End go to the start/end of a row, Enter or Space chooses.
 * - A search box matches symbol, name or atomic number and lists the matches, which
 *   is the quickest way to pick on a phone; the table scrolls sideways inside the dialog.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { ElementInfo } from '../engine/protocol';

const MAX_Z = 92;

/** Grid position (1-based row and column) of each element in the standard 18-column layout.
 *  Rows 9 and 10 are the lanthanides (La–Lu) and actinides (Ac–U). */
function position(z: number): { row: number; col: number } {
  if (z === 1) return { row: 1, col: 1 };
  if (z === 2) return { row: 1, col: 18 };
  const block = (start: number, row: number) => {
    const i = z - start; // 0-based within the period
    if (i < 2) return { row, col: i + 1 };
    return { row, col: i + 11 }; // p-block, columns 13–18
  };
  if (z <= 10) return block(3, 2);
  if (z <= 18) return block(11, 3);
  if (z <= 36) return { row: 4, col: z - 18 };
  if (z <= 54) return { row: 5, col: z - 36 };
  if (z <= 56) return { row: 6, col: z - 54 };
  if (z <= 71) return { row: 9, col: z - 54 }; // La (57) in column 3 … Lu (71) in column 17
  if (z <= 86) return { row: 6, col: z - 68 }; // Hf (72) in column 4
  if (z <= 88) return { row: 7, col: z - 86 };
  return { row: 10, col: z - 86 }; // Ac (89) in column 3 … U (92) in column 6
}

function matches(el: ElementInfo, q: string): boolean {
  if (!q) return true;
  const s = q.trim().toLowerCase();
  if (/^\d+$/.test(s)) return el.z === Number(s);
  return el.symbol.toLowerCase() === s || el.symbol.toLowerCase().startsWith(s) || el.name.toLowerCase().startsWith(s);
}

/** Exact symbol or Z first, then symbol prefixes, then names. */
function rank(el: ElementInfo, q: string): number {
  const s = q.trim().toLowerCase();
  if (el.symbol.toLowerCase() === s || String(el.z) === s) return 0;
  if (el.symbol.toLowerCase().startsWith(s)) return 1;
  return 2;
}

const cellLabel = (el: ElementInfo) => `${el.symbol}, ${el.name}, ${el.z}`;

interface DialogProps {
  open: boolean;
  title: string;
  elements: ElementInfo[];
  /** Highlighted as the current choice. */
  selectedZ?: number;
  onPick: (el: ElementInfo) => void;
  onClose: () => void;
}

export function PeriodicTableDialog({ open, title, elements, selectedZ, onPick, onClose }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const cellRefs = useRef(new Map<number, HTMLButtonElement>());
  const openRef = useRef(open);
  openRef.current = open;
  const [query, setQuery] = useState('');
  const [focusZ, setFocusZ] = useState(selectedZ ?? 1);
  const titleId = useId();
  const searchId = useId();
  const resultsId = useId();

  const table = useMemo(() => elements.filter((e) => e.z >= 1 && e.z <= MAX_Z).map((el) => ({ el, ...position(el.z) })), [elements]);
  const results = useMemo(
    () => (query.trim() ? table.filter((c) => matches(c.el, query)).sort((a, b) => rank(a.el, query) - rank(b.el, query) || a.el.z - b.el.z) : []),
    [table, query],
  );
  const selected = elements.find((e) => e.z === selectedZ);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) {
      setQuery('');
      setFocusZ(selectedZ && selectedZ <= MAX_Z ? selectedZ : 1);
      d.showModal();
      searchRef.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open, selectedZ]);

  function move(e: KeyboardEvent<HTMLButtonElement>, z: number) {
    const here = table.find((c) => c.el.z === z);
    if (!here) return;
    let target: (typeof table)[number] | undefined;
    switch (e.key) {
      case 'ArrowRight':
        target = table.filter((c) => c.row === here.row && c.col > here.col).sort((a, b) => a.col - b.col)[0];
        break;
      case 'ArrowLeft':
        target = table.filter((c) => c.row === here.row && c.col < here.col).sort((a, b) => b.col - a.col)[0];
        break;
      case 'ArrowDown':
      case 'ArrowUp': {
        const down = e.key === 'ArrowDown';
        // Rows in visual order: periods 1–7, then the lanthanide and actinide rows (9, 10).
        const visual = [...new Set(table.map((c) => c.row))].sort((a, b) => a - b);
        const idx = visual.indexOf(here.row);
        const dir = down ? 1 : -1;
        // Same column in the next row that has one (skipping gaps), else the nearest cell in the next row.
        for (let k = idx + dir; k >= 0 && k < visual.length && !target; k += dir) {
          target = table.find((c) => c.row === visual[k] && c.col === here.col);
        }
        if (!target && visual[idx + dir] !== undefined) {
          target = table.filter((c) => c.row === visual[idx + dir]).sort((a, b) => Math.abs(a.col - here.col) - Math.abs(b.col - here.col))[0];
        }
        break;
      }
      case 'Home':
        target = table.filter((c) => c.row === here.row).sort((a, b) => a.col - b.col)[0];
        break;
      case 'End':
        target = table.filter((c) => c.row === here.row).sort((a, b) => b.col - a.col)[0];
        break;
      default:
        return;
    }
    e.preventDefault();
    if (target) {
      setFocusZ(target.el.z);
      cellRefs.current.get(target.el.z)?.focus();
    }
  }

  const choose = (el: ElementInfo) => {
    onPick(el);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="picker-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        // Only Escape closes the dialog behind our back; our own close() follows `open`.
        if (openRef.current) onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself) closes it.
        if (e.target === dialogRef.current) onClose();
      }}
      onKeyDown={(e) => {
        // Typing a letter or digit anywhere outside the search box (e.g. while a
        // table cell has focus) starts a search instead of doing nothing.
        const inSearch = e.target === searchRef.current;
        if (!inSearch && e.key.length === 1 && /[\p{L}\p{N}]/u.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setQuery(e.key);
          searchRef.current?.focus();
        }
      }}
    >
      <div className="picker-inner">
        <div className="picker-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="button-secondary picker-close" onClick={onClose}>
            Close
          </button>
        </div>
        {selected && (
          <p className="picker-current">
            Current: <strong>{selected.symbol}</strong> ({selected.name}, Z = {selected.z})
          </p>
        )}
        <label htmlFor={searchId}>Search by symbol, name or atomic number</label>
        <input
          ref={searchRef}
          id={searchId}
          type="search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          aria-describedby={`${searchId}-hint`}
          aria-controls={resultsId}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (results[0]) choose(results[0].el);
            } else if (e.key === 'ArrowDown' && results.length > 0) {
              e.preventDefault();
              document.getElementById(resultsId)?.querySelector('button')?.focus();
            }
          }}
        />
        <p id={`${searchId}-hint`} className="hint">
          Enter picks the first match. Or use the table below: arrow keys move, Enter chooses.
        </p>
        <div id={resultsId} aria-live="polite">
          {query.trim() !== '' &&
            (results.length === 0 ? (
              <p className="hint">No element matches “{query.trim()}” (elements 1–92, hydrogen to uranium).</p>
            ) : (
              <ul className="picker-results" aria-label={`${results.length} matching ${results.length === 1 ? 'element' : 'elements'}`}>
                {results.slice(0, 12).map(({ el }) => (
                  <li key={el.z}>
                    <button
                      type="button"
                      className="picker-result"
                      aria-pressed={selectedZ !== undefined ? el.z === selectedZ : undefined}
                      onClick={() => choose(el)}
                      onKeyDown={(e) => {
                        const items = [...(e.currentTarget.closest('ul')?.querySelectorAll('button') ?? [])];
                        const i = items.indexOf(e.currentTarget);
                        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                          e.preventDefault();
                          if (e.key === 'ArrowUp' && i === 0) searchRef.current?.focus();
                          else items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
                        }
                      }}
                    >
                      <span className="picker-result-symbol">{el.symbol}</span> {el.name} <span className="picker-result-z">{el.z}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>

        <div className="picker-scroll" role="region" aria-label="Periodic table, elements 1 to 92" tabIndex={-1}>
          <div className="ptable" role="group" aria-label="Periodic table">
            {table.map(({ el, row, col }) => {
              const isSelected = el.z === selectedZ;
              const dim = query.trim() !== '' && !matches(el, query);
              return (
                <button
                  key={el.z}
                  ref={(b) => {
                    if (b) cellRefs.current.set(el.z, b);
                    else cellRefs.current.delete(el.z);
                  }}
                  type="button"
                  className={`ptable-cell${isSelected ? ' is-selected' : ''}${dim ? ' is-dim' : ''}`}
                  style={{ gridRow: row, gridColumn: col }}
                  tabIndex={el.z === focusZ ? 0 : -1}
                  aria-label={cellLabel(el)}
                  aria-pressed={selectedZ !== undefined ? isSelected : undefined}
                  title={el.name}
                  onFocus={() => setFocusZ(el.z)}
                  onKeyDown={(e) => move(e, el.z)}
                  onClick={() => choose(el)}
                >
                  <span className="ptable-z" aria-hidden="true">{el.z}</span>
                  <span className="ptable-symbol" aria-hidden="true">{el.symbol}</span>
                </button>
              );
            })}
            <span className="ptable-gap-label" style={{ gridRow: 6, gridColumn: 3 }} aria-hidden="true">57–71</span>
            <span className="ptable-gap-label" style={{ gridRow: 7, gridColumn: 3 }} aria-hidden="true">89–92</span>
            <span className="ptable-row-label" style={{ gridRow: 9, gridColumn: '1 / span 2' }} aria-hidden="true">Lanthanides</span>
            <span className="ptable-row-label" style={{ gridRow: 10, gridColumn: '1 / span 2' }} aria-hidden="true">Actinides</span>
            <span className="ptable-spacer" style={{ gridRow: 8, gridColumn: 1 }} aria-hidden="true" />
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** Ion chooser: shows the current element and opens the table to change it. */
export function ElementSelect({ id, label, elements, value, onChange, disabled }: {
  id: string;
  label: string;
  elements: ElementInfo[];
  value: number;
  onChange: (z: number) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const el = elements.find((e) => e.z === value);
  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="element-select"
        aria-haspopup="dialog"
        aria-label={`${label}: ${el ? `${el.name} (${el.symbol}, ${el.z})` : 'loading'}. Change`}
        disabled={disabled || elements.length === 0}
        onClick={() => setOpen(true)}
      >
        <span className="element-select-symbol" aria-hidden="true">{el?.symbol ?? '…'}</span>
        <span className="element-select-name" aria-hidden="true">
          {el ? `${el.name} · Z ${el.z}` : 'Loading elements…'}
        </span>
        <span className="element-select-action" aria-hidden="true">Change</span>
      </button>
      <PeriodicTableDialog
        open={open}
        title={`Choose the ${label.toLowerCase()}`}
        elements={elements}
        selectedZ={value}
        onPick={(e) => onChange(e.z)}
        onClose={() => {
          setOpen(false);
          buttonRef.current?.focus();
        }}
      />
    </>
  );
}

/** "Insert element" button for a formula text box: puts the chosen symbol at the caret. */
export function ElementInsertButton({ inputRef, elements, value, onValue, label, disabled }: {
  inputRef: RefObject<HTMLInputElement | null>;
  elements: ElementInfo[];
  value: string;
  onValue: (v: string) => void;
  /** Accessible name, e.g. "Insert an element into the target formula". */
  label: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const caret = useRef<{ start: number; end: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pendingCaret = useRef<number | null>(null);

  useEffect(() => {
    if (pendingCaret.current === null || !inputRef.current) return;
    const p = pendingCaret.current;
    pendingCaret.current = null;
    inputRef.current.focus();
    inputRef.current.setSelectionRange(p, p);
  }, [value, inputRef, open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="button-secondary insert-element"
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        disabled={disabled || elements.length === 0}
        onClick={() => {
          const input = inputRef.current;
          caret.current = input ? { start: input.selectionStart ?? value.length, end: input.selectionEnd ?? value.length } : null;
          setOpen(true);
        }}
      >
        <span aria-hidden="true" className="insert-element-icon">⊞</span>
        <span className="insert-element-text" aria-hidden="true">Table</span>
      </button>
      <PeriodicTableDialog
        open={open}
        title="Insert an element"
        elements={elements}
        onPick={(el) => {
          const { start, end } = caret.current ?? { start: value.length, end: value.length };
          onValue(value.slice(0, start) + el.symbol + value.slice(end));
          pendingCaret.current = start + el.symbol.length;
        }}
        onClose={() => {
          setOpen(false);
          if (pendingCaret.current === null) buttonRef.current?.focus();
        }}
      />
    </>
  );
}
