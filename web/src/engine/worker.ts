/**
 * Web Worker that hosts the WebAssembly engine, so long calculations never
 * freeze the page. Later phases will run one of these per CPU core.
 */
import init, {
  add,
  elementTable,
  engineVersion,
  mergeTallies,
  parseTrimIn,
  writeTrimIn,
  srimOutputs,
  parseFormula,
  stoppingPower,
  stoppingTable,
} from '../engine-pkg/engine';
import type { ElementInfo, EngineMethods, EngineRequest, EngineResponse, MergedResult, Method, TrimInput } from './protocol';

type Handlers = {
  [M in Method]: (...args: EngineMethods[M]['args']) => EngineMethods[M]['result'];
};

const handlers: Handlers = {
  version: () => engineVersion(),
  add: (a, b) => add(a, b),
  elementTable: () => JSON.parse(elementTable()) as ElementInfo[],
  parseFormula: (formula) => Array.from(parseFormula(formula)),
  stoppingPower: (z1, m1, formula, density, e) => {
    const [electronic, nuclear] = stoppingPower(z1, m1, formula, density, e);
    return [electronic, nuclear];
  },
  mergeTallies: (tallies) => JSON.parse(mergeTallies(tallies)) as MergedResult,
  parseTrimIn: (text) => JSON.parse(parseTrimIn(text)) as TrimInput,
  writeTrimIn: (config, ions) => writeTrimIn(JSON.stringify(config), ions),
  srimOutputs: (config, tally) => JSON.parse(srimOutputs(JSON.stringify(config), JSON.stringify(tally))) as [string, string][],
  stoppingTable: (z1, m1, formula, density, eMin, eMax) => {
    const t = stoppingTable(z1, m1, formula, density, eMin, eMax);
    try {
      return {
        ionMass: t.ionMass,
        density: t.density,
        atomsPerCm3: t.atomsPerCm3,
        meanMass: t.meanMass,
        energies: Array.from(t.energies),
        electronic: Array.from(t.electronic),
        nuclear: Array.from(t.nuclear),
        pathLength: Array.from(t.pathLength),
        projectedRange: Array.from(t.projectedRange),
        notes: t.notes,
      };
    } finally {
      t.free();
    }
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
