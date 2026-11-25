/**
 * Web Worker that hosts the WebAssembly engine, so long calculations never
 * freeze the page. Later phases will run one of these per CPU core.
 */
import init, { add, engineVersion, stoppingPower } from '../engine-pkg/engine';
import type { EngineMethods, EngineRequest, EngineResponse, Method } from './protocol';

type Handlers = {
  [M in Method]: (...args: EngineMethods[M]['args']) => EngineMethods[M]['result'];
};

const handlers: Handlers = {
  version: () => engineVersion(),
  add: (a, b) => add(a, b),
  stoppingPower: (z1, m1, formula, density, e) => {
    const [electronic, nuclear] = stoppingPower(z1, m1, formula, density, e);
    return [electronic, nuclear];
  },
};

const ready = init();

function reply(message: EngineResponse) {
  self.postMessage(message);
}

self.onmessage = async (event: MessageEvent<EngineRequest>) => {
  const { id, method, args } = event.data;
  try {
    await ready;
    const handler = handlers[method] as (...a: unknown[]) => unknown;
    if (!handler) throw new Error(`Unknown engine method: ${method}`);
    reply({ id, ok: true, result: handler(...args) });
  } catch (err) {
    reply({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
