import { useEffect, useState, type FormEvent } from 'react';
import { callEngine } from './engine/client';

type EngineStatus =
  | { state: 'loading' }
  | { state: 'ready'; version: string; roundTripMs: number }
  | { state: 'error'; message: string };

export default function App() {
  const [status, setStatus] = useState<EngineStatus>({ state: 'loading' });
  const [a, setA] = useState('2');
  const [b, setB] = useState('3');
  const [sum, setSum] = useState<string | null>(null);

  useEffect(() => {
    const start = performance.now();
    Promise.all([callEngine('version'), callEngine('add', 2, 3)])
      .then(([version, check]) => {
        if (check !== 5) throw new Error(`Self-check failed: 2 + 3 returned ${check}`);
        setStatus({ state: 'ready', version, roundTripMs: performance.now() - start });
      })
      .catch((err: Error) => setStatus({ state: 'error', message: err.message }));
  }, []);

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    const result = await callEngine('add', Number(a), Number(b));
    setSum(String(result));
  }

  return (
    <div className="page">
      <header className="header">
        <h1>OPTI-TRIM</h1>
        <p className="tagline">Stopping and range of ions in matter</p>
      </header>

      <main>
        <section className="card" aria-labelledby="engine-heading">
          <h2 id="engine-heading">Engine status</h2>
          <p role="status" aria-live="polite" className={`status status-${status.state}`}>
            {status.state === 'loading' && 'Loading the physics engine…'}
            {status.state === 'ready' &&
              `Connected: engine v${status.version}, running as WebAssembly in a background worker (startup ${status.roundTripMs.toFixed(0)} ms).`}
            {status.state === 'error' && `The engine failed to load: ${status.message}`}
          </p>
        </section>

        <section className="card" aria-labelledby="test-heading">
          <h2 id="test-heading">Round-trip test</h2>
          <p>Sends two numbers to the engine and shows what it returns.</p>
          <form onSubmit={onAdd} className="add-form">
            <label>
              First number
              <input type="number" step="any" value={a} onChange={(e) => setA(e.target.value)} required />
            </label>
            <label>
              Second number
              <input type="number" step="any" value={b} onChange={(e) => setB(e.target.value)} required />
            </label>
            <button type="submit" disabled={status.state !== 'ready'}>
              Add in engine
            </button>
          </form>
          <p aria-live="polite">{sum !== null && <>Engine result: <output>{sum}</output></>}</p>
        </section>
      </main>

      <footer className="footer">
        Phase 0 skeleton · MIT License
      </footer>
    </div>
  );
}
