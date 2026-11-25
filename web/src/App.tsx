import { useEffect, useState } from 'react';
import { callEngine } from './engine/client';
import SimulationPage from './components/SimulationPage';
import StoppingCalculator from './components/StoppingCalculator';

type Tool = 'stopping' | 'simulation';

function toolFromHash(): Tool {
  return location.hash === '#/simulation' ? 'simulation' : 'stopping';
}

export default function App() {
  const [engine, setEngine] = useState<string>('Loading engine…');
  const [tool, setTool] = useState<Tool>(toolFromHash);

  useEffect(() => {
    callEngine('version')
      .then((v) => setEngine(`Engine v${v} (WebAssembly)`))
      .catch((e: Error) => setEngine(`The engine failed to load: ${e.message}`));
    const onHash = () => setTool(toolFromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = tool === 'simulation' ? 'Ion simulation · OPTI-TRIM' : 'Stopping & Range · OPTI-TRIM';
  }, [tool]);

  return (
    <div className="page">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <header className="header">
        <div>
          <h1>OPTI-TRIM</h1>
          <p className="tagline">Stopping and range of ions in matter</p>
        </div>
        <nav aria-label="Tools">
          <ul className="tabs">
            <li>
              <a href="#/stopping" aria-current={tool === 'stopping' ? 'page' : undefined}>
                Stopping &amp; Range
              </a>
            </li>
            <li>
              <a href="#/simulation" aria-current={tool === 'simulation' ? 'page' : undefined}>
                Ion simulation
              </a>
            </li>
          </ul>
        </nav>
      </header>

      {/* Both tools stay mounted so a running simulation survives switching tabs. */}
      <main id="main" tabIndex={-1}>
        <div hidden={tool !== 'stopping'}>
          <StoppingCalculator />
        </div>
        <div hidden={tool !== 'simulation'}>
          <SimulationPage />
        </div>
      </main>

      <footer className="footer">
        {engine} · Stopping data validated against NIST PSTAR/ASTAR · MIT License
      </footer>
    </div>
  );
}
