/**
 * Saved runs and projects.
 *
 * Every simulation is kept in the browser's own database (IndexedDB) as it runs
 * and when it ends, so closing the tab or a crash never loses more than a few
 * seconds of work. A stopped or interrupted run can be continued later.
 *
 * Optionally (Chrome and Edge), a project folder on disk is chosen once; each
 * finished or stopped run is then also written there as its own subfolder with
 * a project file, a plain-text summary, CSV profiles and SRIM-format files.
 */
import type { MergedResult, SimConfig } from './engine/protocol';
import type { SweepRow } from './components/SweepResults';

/** Everything on the settings form, so a project reopens exactly as it was. */
export interface FormInputs {
  ionZ: number;
  ionMass: string;
  energy: string;
  energyUnit: string;
  angle: string;
  layers: { formula: string; density: string; thickness: string; unit: 'nm' | 'µm'; name?: string }[];
  mode: 'quick' | 'full';
  ions: string;
  seed: string;
  autoStop: boolean;
  precisionQty: string;
  precisionPct: string;
  sweepOn: boolean;
  sweepText: string;
  fluence: string;
  /** Per-element energies typed by the user (eV, as text; blank = default), keyed by Z. */
  elementEnergies: Record<number, { displacement: string; surface: string }>;
  latticeBinding: string;
  depthBins: string;
  /** Optional name for the calculation (SRIM's "TRIM calc." title). */
  title: string;
}

export type RunStatus = 'running' | 'finished' | 'stopped' | 'interrupted';

export interface SavedRun {
  id: string;
  name: string;
  savedAt: number;
  kind: 'single' | 'sweep';
  status: RunStatus;
  /** One line describing the setup, e.g. "N 90 keV into Sm2Fe17 200 nm, quick". */
  description: string;
  ions: number;
  seconds: number;
  inputs: FormInputs;
  /** Single run: its settings and results. */
  config?: SimConfig;
  result?: MergedResult;
  /** Energy sweep: shared settings and one row per finished energy. */
  sweep?: { base: SimConfig; rows: SweepRow[] };
  /** Name of the subfolder this run was written to in the project folder, if any. */
  folder?: string;
}

export type SavedRunMeta = Omit<SavedRun, 'inputs' | 'config' | 'result' | 'sweep'>;

export const PROJECT_FORMAT = 'opti-trim-project';

const DB_NAME = 'opti-trim';
const DB_VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('runs')) d.createObjectStore('runs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open the saved-runs database.'));
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Saving failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Saving was cancelled (the disk may be full).'));
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Tells open lists (the Saved runs tab) that something changed. */
export const RUNS_CHANGED = 'opti-trim:runs-changed';
/** Asks the simulation page to open a saved run: detail = run id. */
export const OPEN_RUN = 'opti-trim:open-run';

export function metaOf(run: SavedRun): SavedRunMeta {
  const { inputs: _i, config: _c, result: _r, sweep: _s, ...meta } = run;
  return meta;
}

export async function saveRun(run: SavedRun): Promise<void> {
  const d = await db();
  const tx = d.transaction(['meta', 'runs'], 'readwrite');
  tx.objectStore('meta').put(metaOf(run));
  tx.objectStore('runs').put(run);
  await done(tx);
  dispatchEvent(new Event(RUNS_CHANGED));
}

export async function listRuns(): Promise<SavedRunMeta[]> {
  const d = await db();
  const all = await request(d.transaction('meta').objectStore('meta').getAll() as IDBRequest<SavedRunMeta[]>);
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function loadRun(id: string): Promise<SavedRun | undefined> {
  const d = await db();
  return request(d.transaction('runs').objectStore('runs').get(id) as IDBRequest<SavedRun | undefined>);
}

export async function deleteRun(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['meta', 'runs'], 'readwrite');
  tx.objectStore('meta').delete(id);
  tx.objectStore('runs').delete(id);
  await done(tx);
  dispatchEvent(new Event(RUNS_CHANGED));
}

export async function renameRun(id: string, name: string): Promise<void> {
  const run = await loadRun(id);
  if (run) await saveRun({ ...run, name });
}

/** Runs still marked "running" belong to a tab that closed or crashed: they can be continued. */
export async function markInterrupted(exceptId: string | null): Promise<void> {
  for (const m of await listRuns()) {
    if (m.status === 'running' && m.id !== exceptId) {
      const run = await loadRun(m.id);
      if (run) await saveRun({ ...run, status: 'interrupted' });
    }
  }
}

/** Asks the browser not to clear saved runs when space is short. */
export function requestPersistentStorage() {
  void navigator.storage?.persist?.().catch(() => undefined);
}

export function newRunId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------- Project files ----------

export function projectFile(run: SavedRun, appVersion: string): string {
  return JSON.stringify({ format: PROJECT_FORMAT, formatVersion: 1, app: `OPTI-TRIM version 2, engine ${appVersion}`, ...run });
}

/** Reads a project file; throws a readable error if it isn't one. */
export function parseProjectFile(text: string): SavedRun {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not an OPTI-TRIM project file (it is not valid JSON).');
  }
  const d = data as Partial<SavedRun> & { format?: string };
  if (d.format !== PROJECT_FORMAT || !d.inputs || !d.kind) {
    throw new Error('This file is not an OPTI-TRIM project file.');
  }
  const { format: _f, formatVersion: _v, app: _a, ...run } = d as SavedRun & { format: string; formatVersion: number; app: string };
  return { ...run, status: run.status === 'running' ? 'interrupted' : run.status };
}

/** A safe, readable file or folder name. */
export function safeName(s: string): string {
  return s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100) || 'run';
}

// ---------- Project folder (File System Access API: Chrome, Edge) ----------

interface DirHandle {
  name: string;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }> }>;
  queryPermission?(opts: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(opts: { mode: 'readwrite' }): Promise<PermissionState>;
}

export const folderSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

export async function chooseFolder(): Promise<DirHandle | null> {
  try {
    const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
    const handle = await picker({ id: 'opti-trim-projects', mode: 'readwrite' });
    const d = await db();
    const tx = d.transaction('settings', 'readwrite');
    tx.objectStore('settings').put(handle, 'folder');
    await done(tx);
    dispatchEvent(new Event(RUNS_CHANGED));
    return handle;
  } catch {
    return null; // cancelled
  }
}

export async function forgetFolder(): Promise<void> {
  const d = await db();
  const tx = d.transaction('settings', 'readwrite');
  tx.objectStore('settings').delete('folder');
  await done(tx);
  dispatchEvent(new Event(RUNS_CHANGED));
}

export async function savedFolder(): Promise<DirHandle | null> {
  if (!folderSupported) return null;
  const d = await db();
  return ((await request(d.transaction('settings').objectStore('settings').get('folder'))) as DirHandle | undefined) ?? null;
}

/** 'granted' | 'prompt' | 'denied' for the saved folder (null if none). */
export async function folderPermission(): Promise<PermissionState | null> {
  const h = await savedFolder();
  if (!h) return null;
  return (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
}

/** Must be called from a click: the browser asks the user once per session. */
export async function allowFolder(): Promise<boolean> {
  const h = await savedFolder();
  if (!h) return false;
  const ok = ((await h.requestPermission?.({ mode: 'readwrite' })) ?? 'granted') === 'granted';
  dispatchEvent(new Event(RUNS_CHANGED));
  return ok;
}

/**
 * Writes files into <project folder>/<sub>/, creating it if needed. Returns
 * false (without throwing) if there is no folder or permission isn't granted.
 */
export async function writeToFolder(sub: string, files: [string, string | Blob][]): Promise<boolean> {
  const root = await savedFolder();
  if (!root || ((await root.queryPermission?.({ mode: 'readwrite' })) ?? 'granted') !== 'granted') return false;
  let dir = root;
  for (const part of sub.split('/')) dir = await dir.getDirectoryHandle(safeName(part), { create: true });
  for (const [path, data] of files) {
    const parts = path.split('/');
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(safeName(p), { create: true });
    const fh = await d.getFileHandle(safeName(parts[parts.length - 1]), { create: true });
    const w = await fh.createWritable();
    await w.write(data);
    await w.close();
  }
  return true;
}

// ---------- Form auto-restore ----------

const FORM_KEY = 'opti-trim:simulation-form';

export function saveFormInputs(inputs: FormInputs) {
  try {
    localStorage.setItem(FORM_KEY, JSON.stringify(inputs));
  } catch {
    /* storage full or blocked: not critical */
  }
}

export function loadFormInputs(): FormInputs | null {
  try {
    const s = localStorage.getItem(FORM_KEY);
    return s ? (JSON.parse(s) as FormInputs) : null;
  } catch {
    return null;
  }
}
