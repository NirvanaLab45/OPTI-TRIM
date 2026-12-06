/**
 * Runs a Monte Carlo simulation across a pool of workers.
 *
 * Ions are handed out in batches by index; batch sizes adapt so each takes
 * about a quarter of a second. Every ion has its own random stream, so the
 * result is the same whatever the number of cores, batch sizes or pauses.
 *
 * Auto-stop: the run pauses dispatching at fixed checkpoints (1,000 ions, then
 * a count predicted from the precision so far). At a checkpoint exactly ions
 * 0..K-1 are done, so the decision, the stopping point and the results are the
 * same on any number of cores.
 */
import { callEngine } from './client';
import type { MergedResult, SimConfig, Summary } from './protocol';
import type { SimWorkerIn, SimWorkerOut } from './simWorker';

export type RunState = 'starting' | 'running' | 'pausing' | 'paused' | 'finished' | 'stopped' | 'error';

/** Results that auto-stop can target. */
export type PrecisionQuantity = 'meanDepthNm' | 'straggleNm' | 'vacanciesPerIon' | 'sputterYield';

export interface AutoStop {
  quantity: PrecisionQuantity;
  /** Target relative standard error, e.g. 0.01 for ±1%. */
  relative: number;
}

/** Relative standard error of a result, or null if it can't be judged yet (zero value). */
export function relativeError(s: Summary, q: PrecisionQuantity): number | null {
  const v = Math.abs(s[q]);
  return v > 0 ? s.errors[q] / v : null;
}

export const FIRST_CHECKPOINT = 1000;

/** Next checkpoint: enough ions for the target if errors fall as 1/√n, at least 25% more, at most 8×, rounded up to 2 significant figures. */
export function nextCheckpoint(done: number, rel: number | null, target: number, cap: number): number {
  const needed = rel === null ? done * 2 : done * (rel / target) ** 2 * 1.1;
  const raw = Math.min(done * 8, Math.max(done * 1.25, needed));
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 1);
  return Math.min(cap, Math.ceil(raw / mag) * mag);
}

/** Continue an earlier run: ions 0..startIndex-1 are already in priorTally. */
export interface ResumeFrom {
  startIndex: number;
  /** The earlier run's merged tally, as JSON. */
  priorTally: string;
  /** Simulation time already spent (ms), so ions/s and totals stay right. */
  priorMs: number;
}

export interface RunProgress {
  state: RunState;
  done: number;
  /** Ions this run is currently heading for (the next checkpoint with auto-stop). */
  total: number;
  /** Auto-stop status: target, latest relative error at a checkpoint, and the ion cap. */
  autoStop?: { quantity: PrecisionQuantity; relative: number; current: number | null; cap: number; reached: boolean };
  workers: number;
  elapsedMs: number;
  ionsPerSecond: number;
  error?: string;
}

const TARGET_BATCH_MS = 250;
const REFRESH_MS = 1000;

interface Slot {
  worker: Worker;
  busy: boolean;
  batch: number;
  /** Pending tally request resolver. */
  onTally?: (json: string) => void;
}

export function defaultWorkerCount(): number {
  return Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
}

export class SimulationRunner {
  private slots: Slot[] = [];
  private next = 0;
  private done = 0;
  private state: RunState = 'starting';
  private startedAt = 0;
  private activeMs = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private inflight: Promise<void> | null = null;
  private disposed = false;
  /** Dispatch only ions below this (the next checkpoint; = total without auto-stop). */
  private limit: number;
  private checking = false;
  private latest: MergedResult | null = null;
  private currentRel: number | null = null;
  private reached = false;

  constructor(
    private config: SimConfig,
    private total: number,
    private onProgress: (p: RunProgress) => void,
    private onResult: (r: MergedResult) => void,
    private workerCount = defaultWorkerCount(),
    private autoStop: AutoStop | null = null,
    private resumeFrom: ResumeFrom | null = null,
  ) {
    const start = resumeFrom?.startIndex ?? 0;
    this.next = start;
    this.done = start;
    this.activeMs = resumeFrom?.priorMs ?? 0;
    this.limit = autoStop ? Math.min(total, Math.max(FIRST_CHECKPOINT, start)) : total;
  }

  start() {
    const json = JSON.stringify(this.config);
    let ready = 0;
    this.startedAt = performance.now();
    for (let i = 0; i < this.workerCount; i++) {
      const worker = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' });
      const slot: Slot = { worker, busy: false, batch: 2 };
      worker.onmessage = (e: MessageEvent<SimWorkerOut>) => {
        const msg = e.data;
        if (msg.type === 'ready') {
          ready++;
          if (ready === this.workerCount) {
            this.setState('running');
            this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
            this.slots.forEach((s) => this.dispatch(s));
            // A resumed run may already be at a checkpoint or at its maximum.
            this.checkIdle();
          }
        } else if (msg.type === 'done') {
          slot.busy = false;
          this.done += msg.count;
          // Aim for ~TARGET_BATCH_MS per batch.
          const scale = msg.ms > 1 ? TARGET_BATCH_MS / msg.ms : 4;
          slot.batch = Math.max(1, Math.min(5000, Math.round(slot.batch * Math.min(4, Math.max(0.25, scale)))));
          this.dispatch(slot);
          this.checkIdle();
        } else if (msg.type === 'tally') {
          slot.onTally?.(msg.json);
          slot.onTally = undefined;
        } else {
          this.fail(msg.message);
        }
      };
      worker.onerror = (e) => this.fail(e.message || 'A simulation worker crashed.');
      this.slots.push(slot);
      const init: SimWorkerIn = { type: 'init', config: json };
      worker.postMessage(init);
    }
    this.emit();
  }

  pause() {
    if (this.state === 'running') this.setState('pausing');
    this.checkIdle();
  }

  resume() {
    if (this.state !== 'paused' && this.state !== 'pausing') return;
    this.setState('running');
    this.startedAt = performance.now();
    this.slots.forEach((s) => this.dispatch(s));
  }

  /** Stops after the current batches, keeping the results so far. */
  async stop() {
    if (this.disposed) return;
    if (this.state === 'running') this.setState('pausing');
    await this.waitIdle();
    await this.refresh(true);
    this.setState(this.done >= this.total || this.reached ? 'finished' : 'stopped');
    this.dispose();
  }

  dispose() {
    this.disposed = true;
    clearInterval(this.timer);
    this.slots.forEach((s) => s.worker.terminate());
  }

  private dispatch(slot: Slot) {
    if (this.state !== 'running' || slot.busy || this.next >= this.limit) return;
    const count = Math.min(slot.batch, this.limit - this.next);
    const msg: SimWorkerIn = { type: 'run', start: this.next, count };
    this.next += count;
    slot.busy = true;
    slot.worker.postMessage(msg);
  }

  private checkIdle() {
    const idle = this.slots.every((s) => !s.busy);
    if (!idle) {
      this.emit();
      return;
    }
    if (this.done >= this.limit && this.limit < this.total && !this.checking && !this.reached) {
      void this.checkpoint();
    } else if (this.checking) {
      this.emit();
    } else if ((this.done >= this.total || this.reached) && this.state !== 'finished') {
      this.accumulateTime();
      void this.refresh(true).then(() => {
        this.setState('finished');
        this.dispose();
      });
    } else if (this.state === 'pausing') {
      this.accumulateTime();
      void this.refresh(true).then(() => this.setState('paused'));
    } else {
      this.emit();
    }
  }

  /** All ions below the checkpoint are done: judge the precision, then finish or carry on. */
  private async checkpoint() {
    this.checking = true;
    try {
      await this.refresh(true);
      if (this.disposed || !this.latest || !this.autoStop) return;
      const { quantity, relative } = this.autoStop;
      this.currentRel = relativeError(this.latest.summary, quantity);
      if (this.currentRel !== null && this.currentRel <= relative) {
        this.reached = true;
      } else {
        this.limit = nextCheckpoint(this.done, this.currentRel, relative, this.total);
      }
    } finally {
      this.checking = false;
    }
    if (this.reached) {
      this.accumulateTime();
      this.setState('finished');
      this.dispose();
    } else if (this.state === 'pausing') {
      this.accumulateTime();
      this.setState('paused');
    } else {
      this.slots.forEach((s) => this.dispatch(s));
      this.checkIdle();
    }
  }

  private waitIdle(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => (this.slots.every((s) => !s.busy) ? resolve() : setTimeout(check, 50));
      check();
    });
  }

  /**
   * Collects every worker's running tally and merges them. Periodic refreshes
   * skip if one is already running; a forced refresh waits for it and then
   * runs again, so the final result always includes every ion.
   */
  private async refresh(force = false): Promise<void> {
    if (this.inflight) {
      if (!force) return this.inflight;
      await this.inflight;
    }
    if (this.disposed || this.done === 0) return;
    this.inflight = this.collect().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async collect() {
    try {
      const jsons = await Promise.all(
        this.slots.map(
          (slot) =>
            new Promise<string>((resolve) => {
              slot.onTally = resolve;
              const msg: SimWorkerIn = { type: 'tally' };
              slot.worker.postMessage(msg);
            }),
        ),
      );
      if (this.resumeFrom) jsons.unshift(this.resumeFrom.priorTally);
      const merged = await callEngine('mergeTallies', jsons);
      this.latest = merged;
      if (!this.disposed) this.onResult(merged);
    } catch (e) {
      this.fail(e instanceof Error ? e.message : String(e));
    } finally {
      this.emit();
    }
  }

  private accumulateTime() {
    if (this.startedAt) {
      this.activeMs += performance.now() - this.startedAt;
      this.startedAt = 0;
    }
  }

  private fail(message: string) {
    this.dispose();
    this.state = 'error';
    this.emit(message);
  }

  private setState(state: RunState) {
    this.state = state;
    this.emit();
  }

  private emit(error?: string) {
    const elapsed = this.activeMs + (this.startedAt ? performance.now() - this.startedAt : 0);
    this.onProgress({
      state: this.state,
      done: this.done,
      total: this.reached ? this.done : this.limit,
      autoStop: this.autoStop ? { ...this.autoStop, current: this.currentRel, cap: this.total, reached: this.reached } : undefined,
      workers: this.workerCount,
      elapsedMs: elapsed,
      ionsPerSecond: elapsed > 0 ? ((this.done - (this.resumeFrom?.startIndex ?? 0)) / Math.max(1, elapsed - (this.resumeFrom?.priorMs ?? 0))) * 1000 : 0,
      error,
    });
  }
}
