/**
 * Simulation worker: one per CPU core. Holds a JsSimulation with a running
 * tally; the runner hands it batches of ion indices.
 *
 * In:  {type:'init', config}  {type:'run', start, count}  {type:'tally'}
 * Out: {type:'ready'}  {type:'done', count, ms}  {type:'tally', json}  {type:'error', message}
 */
import init, { JsSimulation } from '../engine-pkg/engine';

export type SimWorkerIn =
  | { type: 'init'; config: string }
  | { type: 'run'; start: number; count: number }
  | { type: 'tally' };

export type SimWorkerOut =
  | { type: 'ready' }
  | { type: 'done'; count: number; ms: number }
  | { type: 'tally'; json: string }
  | { type: 'error'; message: string };

const ready = init();
let sim: JsSimulation | null = null;

function send(message: SimWorkerOut) {
  self.postMessage(message);
}

self.onmessage = async (event: MessageEvent<SimWorkerIn>) => {
  const msg = event.data;
  try {
    await ready;
    if (msg.type === 'init') {
      sim?.free();
      sim = new JsSimulation(msg.config);
      send({ type: 'ready' });
    } else if (msg.type === 'run') {
      const t0 = performance.now();
      sim!.runIons(msg.start, msg.count);
      send({ type: 'done', count: msg.count, ms: performance.now() - t0 });
    } else {
      send({ type: 'tally', json: sim!.tallyJson() });
    }
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
