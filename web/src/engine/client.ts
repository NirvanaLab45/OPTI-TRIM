/**
 * Promise-based client for the engine worker.
 *
 *   const v = await callEngine('version');
 *   const sum = await callEngine('add', 2, 3);
 */
import type { EngineMethods, EngineRequest, EngineResponse, Method } from './protocol';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const pending = new Map<number, Pending>();
let nextId = 1;

worker.onmessage = (event: MessageEvent<EngineResponse>) => {
  const response = event.data;
  const entry = pending.get(response.id);
  if (!entry) return;
  pending.delete(response.id);
  if (response.ok) {
    entry.resolve(response.result);
  } else {
    entry.reject(new Error(response.error));
  }
};

worker.onerror = (event) => {
  const error = new Error(event.message || 'The engine worker failed to start.');
  for (const entry of pending.values()) entry.reject(error);
  pending.clear();
};

export function callEngine<M extends Method>(
  method: M,
  ...args: EngineMethods[M]['args']
): Promise<EngineMethods[M]['result']> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    const request: EngineRequest<M> = { id, method, args };
    worker.postMessage(request);
  });
}
