/**
 * Messages between the UI thread and the engine Web Worker.
 *
 * To expose a new engine function: add it to EngineMethods here, then add a
 * handler in worker.ts. TypeScript checks both sides against this map.
 */
export interface EngineMethods {
  version: { args: []; result: string };
  add: { args: [number, number]; result: number };
}

export type Method = keyof EngineMethods;

export interface EngineRequest<M extends Method = Method> {
  id: number;
  method: M;
  args: EngineMethods[M]['args'];
}

export type EngineResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };
