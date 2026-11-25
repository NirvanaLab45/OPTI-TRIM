import { useEffect, useState } from 'react';
import { callEngine } from './engine/client';
import StoppingCalculator from './components/StoppingCalculator';

export default function App() {
  const [engine, setEngine] = useState<string>('Loading engine…');

  useEffect(() => {
    callEngine('version')
      .then((v) => setEngine(`Engine v${v} (WebAssembly)`))
      .catch((e: Error) => setEngine(`The engine failed to load: ${e.message}`));
  }, []);

  return (
    <div className="page">
      <a className="skip-link" href="#results">
        Skip to results
      </a>
      <header className="header">
        <div>
          <h1>OPTI-TRIM</h1>
          <p className="tagline">Stopping and range of ions in matter</p>
        </div>
        <nav aria-label="Tools">
          <ul className="tabs">
            <li>
              <a href="#" aria-current="page">
                Stopping &amp; Range
              </a>
            </li>
            <li>
              <span className="tab-soon">
                Ion simulation <span className="soon">coming soon</span>
              </span>
            </li>
          </ul>
        </nav>
      </header>

      <main>
        <StoppingCalculator />
      </main>

      <footer className="footer">
        {engine} · Stopping data validated against NIST PSTAR/ASTAR · MIT License
      </footer>
    </div>
  );
}
