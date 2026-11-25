# OPTI-TRIM

An open, accessible simulator for the stopping and range of ions in matter. It runs in any modern web browser, with a physics engine written in Rust and compiled to WebAssembly.

> Status: Phase 5 done. Two tools work in the browser:
> - **Stopping & Range:** stopping powers, path length and projected range for any ion in any element or compound, with CSV export. Validated against NIST ([validation/REPORT.md](validation/REPORT.md)).
> - **Ion simulation:** TRIM-style Monte Carlo of ions in layered targets, run on all CPU cores: ranges, damage (quick NRT or full cascade), dpa (NRT and arc-dpa), sputtering, energy and angle spectra of backscattered and transmitted ions, energy deposition, and live trajectories in side and 3D views ([validation/TRANSPORT_REPORT.md](validation/TRANSPORT_REPORT.md)). Imports and exports SRIM `TRIM.IN` files and downloads SRIM-format output files (TDATA, RANGE, VACANCY, IONIZ, PHONON, E2RECOIL, LATERAL, NOVAC, BACKSCAT, TRANSMIT, SPUTTER). Every chart can be saved as PNG or SVG.
>
> See [PLAN.md](PLAN.md) for the roadmap.

## Project layout

| Folder | What it holds |
|---|---|
| `engine/` | Rust physics engine (no UI). Compiles to WebAssembly for the browser and natively for tests. |
| `web/` | React + TypeScript interface. Runs the engine in a background Web Worker. |
| `data/` | Element data and fitted stopping parameters, with sources. |
| `validation/` | NIST reference tables and the accuracy report. |

## Prerequisites

Rust (via rustup) with the `wasm32-unknown-unknown` target, wasm-pack, Node.js LTS, and on Windows the Visual Studio C++ Build Tools.

## Quick start

```powershell
cd web
npm install
npm run dev
```

Then open http://localhost:5173. `npm run dev` compiles the engine to WebAssembly first, then starts the dev server.

## Other commands

| Command | Where | What it does |
|---|---|---|
| `cargo test` | repo root | Runs the engine's unit tests and the NIST accuracy guard |
| `cargo run --release --example validate` | repo root | Regenerates `validation/REPORT.md` |
| `cargo run --release --example fit_electronic` | repo root | Re-fits stopping parameters to NIST (several minutes) |
| `cargo run --release --example validate_transport` | repo root | Regenerates `validation/TRANSPORT_REPORT.md` (about a minute) |
| `cargo run --release --example simulate -- config.json 1000` | repo root | Runs a simulation from the command line (same JSON settings as the web app) |
| `npm run build` | `web/` | Production build into `web/dist/` |
| `npm run build:engine` | `web/` | Rebuilds only the WebAssembly engine |
| `npm run typecheck` | `web/` | Type-checks the interface code |

## License

MIT. See [LICENSE](LICENSE).
