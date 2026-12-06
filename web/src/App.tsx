import { useEffect, useState } from 'react';
import { callEngine } from './engine/client';
import SimulationPage from './components/SimulationPage';
import StoppingCalculator from './components/StoppingCalculator';
import SavedRunsPage from './components/SavedRunsPage';
import { OPEN_RUN, markInterrupted, requestPersistentStorage } from './storage';

type Tool = 'stopping' | 'simulation' | 'saved';

function toolFromHash(): Tool {
  return location.hash === '#/simulation' ? 'simulation' : location.hash === '#/saved' ? 'saved' : 'stopping';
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
    // Opening a saved run shows it on the simulation page.
    const onOpen = () => {
      location.hash = '#/simulation';
    };
    addEventListener(OPEN_RUN, onOpen);
    // Runs left "running" by a page that closed can be continued; keep saved data safe from cleanup.
    void markInterrupted(null).catch(() => undefined);
    requestPersistentStorage();
    return () => {
      removeEventListener('hashchange', onHash);
      removeEventListener(OPEN_RUN, onOpen);
    };
  }, []);

  useEffect(() => {
    document.title = tool === 'simulation' ? 'Ion simulation · OPTI-TRIM' : tool === 'saved' ? 'Saved runs · OPTI-TRIM' : 'Stopping & Range · OPTI-TRIM';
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
            <li>
              <a href="#/saved" aria-current={tool === 'saved' ? 'page' : undefined}>
                Saved runs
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
        <div hidden={tool !== 'saved'}>
          <SavedRunsPage />
        </div>
      </main>

      <footer className="footer">
        OPTI-TRIM version 2 · {engine} · Stopping data validated against NIST PSTAR/ASTAR · MIT License
      </footer>
    </div>
  );
}
