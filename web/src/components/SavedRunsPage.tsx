/**
 * Saved runs: every simulation, kept automatically; a project folder on disk;
 * opening, renaming, deleting and exchanging project files.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { callEngine } from '../engine/client';
import {
  OPEN_RUN, RUNS_CHANGED, allowFolder, chooseFolder, deleteRun, folderPermission, folderSupported, forgetFolder, listRuns, loadRun,
  parseProjectFile, projectFile, renameRun, safeName, saveRun, savedFolder, type SavedRunMeta,
} from '../storage';
import { formatNumber } from '../units';

const STATUS: Record<SavedRunMeta['status'], string> = {
  running: 'Running now',
  finished: 'Finished',
  stopped: 'Stopped early',
  interrupted: 'Cut short (page closed)',
};

export default function SavedRunsPage() {
  const [runs, setRuns] = useState<SavedRunMeta[] | null>(null);
  const [folder, setFolder] = useState<{ name: string; permission: PermissionState } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const folderHeadingId = useId();

  async function refresh() {
    try {
      setRuns(await listRuns());
      const h = await savedFolder();
      setFolder(h ? { name: h.name, permission: (await folderPermission()) ?? 'prompt' } : null);
    } catch (e) {
      setNote({ ok: false, text: `Saved runs couldn't be read: ${e instanceof Error ? e.message : String(e)}` });
      setRuns([]);
    }
  }

  useEffect(() => {
    void refresh();
    addEventListener(RUNS_CHANGED, refresh);
    return () => removeEventListener(RUNS_CHANGED, refresh);
  }, []);

  function open(id: string) {
    dispatchEvent(new CustomEvent(OPEN_RUN, { detail: id }));
  }

  async function downloadProject(id: string) {
    const run = await loadRun(id);
    if (!run) return;
    const version = await callEngine('version').catch(() => '');
    const blob = new Blob([projectFile(run, version)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName(run.name)}.optitrim.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importFile(file: File) {
    try {
      const run = parseProjectFile(await file.text());
      await saveRun({ ...run, folder: undefined });
      setNote({ ok: true, text: `Opened ${file.name}. It is now in your saved runs too.` });
      open(run.id);
    } catch (e) {
      setNote({ ok: false, text: `Couldn't open ${file.name}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  async function remove(m: SavedRunMeta) {
    const where = m.folder && folder ? ` Its files in the folder ${folder.name}/${m.folder} are kept.` : '';
    if (!confirm(`Delete "${m.name}" from Saved runs? This can't be undone.${where}`)) return;
    await deleteRun(m.id);
    setNote({ ok: true, text: `Deleted "${m.name}".` });
  }

  return (
    <div className="saved-page">
      <section className="card" aria-labelledby={folderHeadingId}>
        <h2 id={folderHeadingId}>Where runs are saved</h2>
        <p>
          Every run is saved in this browser automatically, while it runs and when it ends, so closing the page never means running it again.
          A run that was stopped or cut short can be opened and continued with more ions.
        </p>
        {folderSupported ? (
          <>
            {folder ? (
              <p>
                Project folder: <strong>{folder.name}</strong>. Each run is also written there in its own folder, with a summary, spreadsheet (CSV)
                files, the settings as TRIM.IN, SRIM-format output files, and a project file to open it again.
                {folder.permission !== 'granted' && ' The browser needs your permission again before it can write there.'}
              </p>
            ) : (
              <p>Choose a project folder on your computer (for example in Documents or OneDrive), and every run will also be written there, organized in its own folder.</p>
            )}
            <div className="button-row">
              {folder && folder.permission !== 'granted' && (
                <button type="button" onClick={() => void allowFolder().then(refresh)}>
                  Allow access to {folder.name}
                </button>
              )}
              <button type="button" className={folder ? 'button-secondary' : ''} onClick={() => void chooseFolder().then(refresh)}>
                {folder ? 'Choose a different folder' : 'Choose project folder'}
              </button>
              {folder && (
                <button type="button" className="button-secondary" onClick={() => void forgetFolder().then(refresh)}>
                  Stop saving to a folder
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="hint">
            To have every run written straight into a folder on your computer, use Chrome or Edge. In this browser, use "Save project file" to keep a run
            as a file wherever you like.
          </p>
        )}
      </section>

      <section className="card" aria-labelledby={headingId}>
        <div className="results-header">
          <h2 id={headingId}>Saved runs</h2>
          <div className="download-buttons">
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
                e.target.value = '';
              }}
            />
            <button type="button" className="button-secondary" onClick={() => fileRef.current?.click()}>
              Open project file
            </button>
          </div>
        </div>
        {note && (
          <p className={note.ok ? 'save-note' : 'error'} role={note.ok ? 'status' : 'alert'}>
            {note.text}
          </p>
        )}
        {runs === null ? (
          <p className="status-line">Loading…</p>
        ) : runs.length === 0 ? (
          <p className="status-line">No saved runs yet. Runs appear here as soon as you start one on the Ion simulation page.</p>
        ) : (
          <div className="table-wrap">
            <table className="saved-table">
              <caption className="visually-hidden">Saved runs, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Ions</th>
                  <th scope="col">Status</th>
                  <th scope="col">Saved</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {runs.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">
                      {renaming?.id === m.id ? (
                        <form
                          className="rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const name = renaming.name.trim();
                            if (name) void renameRun(m.id, name);
                            setRenaming(null);
                          }}
                        >
                          <input
                            type="text"
                            value={renaming.name}
                            autoFocus
                            aria-label={`New name for ${m.name}`}
                            onChange={(e) => setRenaming({ id: m.id, name: e.target.value })}
                            onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                          />
                          <button type="submit" className="button-secondary">Save</button>
                        </form>
                      ) : (
                        <>
                          <span className="saved-name">{m.name}</span>
                          <span className="hint saved-desc">
                            {m.kind === 'sweep' ? 'Energy sweep: ' : ''}
                            {m.description}
                            {m.folder ? ` · folder: ${m.folder}` : ''}
                          </span>
                        </>
                      )}
                    </th>
                    <td>{m.ions.toLocaleString()}<span className="hint saved-desc">{formatNumber(m.seconds)} s</span></td>
                    <td>{STATUS[m.status]}</td>
                    <td>{new Date(m.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" onClick={() => open(m.id)} disabled={m.status === 'running'} aria-label={`Open ${m.name}`}>
                          {m.kind === 'single' && m.status !== 'finished' && m.status !== 'running' ? 'Open / continue' : 'Open'}
                        </button>
                        <button type="button" className="button-secondary" onClick={() => setRenaming({ id: m.id, name: m.name })} aria-label={`Rename ${m.name}`}>
                          Rename
                        </button>
                        <button type="button" className="button-secondary" onClick={() => void downloadProject(m.id)} aria-label={`Save ${m.name} as a project file`}>
                          Save file
                        </button>
                        <button type="button" className="button-secondary" onClick={() => void remove(m)} disabled={m.status === 'running'} aria-label={`Delete ${m.name}`}>
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint">
          Runs are kept in this browser on this computer until you delete them. To move a run to another computer or send it to someone, use Save
          file and open it there with Open project file.
        </p>
      </section>
    </div>
  );
}
