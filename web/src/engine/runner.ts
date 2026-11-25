/**
 * Runs a Monte Carlo simulation across a pool of workers.
 *
 * Ions are handed out in batches by index; batch sizes adapt so each takes
 * about a quarter of a second. Every ion has its own random stream, so the
 * result is the same whatever the number of cores, batch sizes or pauses.
 */
import { callEngine } from './client';
import type { MergedResult, SimConfig } from './protocol';
import type { SimWorkerIn, SimWorkerOut } from './simWorker';

export type RunState = 'starting' | 'running' | 'pausing' | 'paused' | 'finished' | 'stopped' | 'error';

export interface RunProgress {
  state: RunState;
  done: number;
  total: number;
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

  constructor(
    private config: SimConfig,
    private total: number,
    private onProgress: (p: RunProgress) => void,
    private onResult: (r: MergedResult) => void,
    private workerCount = defaultWorkerCount(),
  ) {}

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
    this.setState(this.done >= this.total ? 'finished' : 'stopped');
    this.dispose();
  }

  dispose() {
    this.disposed = true;
    clearInterval(this.timer);
    this.slots.forEach((s) => s.worker.terminate());
  }

  private dispatch(slot: Slot) {
    if (this.state !== 'running' || slot.busy || this.next >= this.total) return;
    const count = Math.min(slot.batch, this.total - this.next);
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
    if (this.done >= this.total && this.state !== 'finished') {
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
      const merged = await callEngine('mergeTallies', jsons);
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
      total: this.total,
      workers: this.workerCount,
      elapsedMs: elapsed,
      ionsPerSecond: elapsed > 0 ? (this.done / elapsed) * 1000 : 0,
      error,
    });
  }
}
