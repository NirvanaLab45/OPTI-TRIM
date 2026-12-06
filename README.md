# OPTI-TRIM

An open, accessible simulator for the stopping and range of ions in matter. It runs in any modern web browser, with a physics engine written in Rust and compiled to WebAssembly.

> **Version 2** (tag `v2.0`). Three tabs in the browser:
> - **Stopping & Range:** stopping powers, path length and projected range for any ion in any element or compound, with CSV export. Validated against NIST ([validation/REPORT.md](validation/REPORT.md)).
> - **Ion simulation:** TRIM-style Monte Carlo of ions in layered targets, run on all CPU cores: ranges, damage (quick NRT or full cascade), dpa (NRT and arc-dpa), sputtering, energy and angle spectra of backscattered and transmitted ions, energy deposition, and live trajectories in side and 3D views ([validation/TRANSPORT_REPORT.md](validation/TRANSPORT_REPORT.md)). Every result has a statistical uncertainty; runs can stop at a chosen precision; energy sweeps; implanted concentration at a dose; comparison with a measured depth profile. Imports and exports SRIM `TRIM.IN` files and writes SRIM-format output files.
> - **Saved runs:** every run is saved automatically and can be reopened or continued; project files; an optional project folder where each run gets its own folder of files.
>
> What changed from version 1: [VERSION_2.md](VERSION_2.md). Version 1 baseline: [VERSION_1.md](VERSION_1.md). Roadmap: [PLAN.md](PLAN.md).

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

## Showing it to people (demo)

To show both versions offline: build version 2 (`npm run build` in `web/`, giving `web/dist/`) and version 1 the same way from tag `v1.0`, copy them into `v2/` and `v1/` of one folder, and run `node scripts/serve-demo.mjs <that folder>`. It opens http://localhost:8080 in the browser; close the window to stop it. Node.js must be installed.

Once the project is on GitHub Pages, anyone can use it from a link with nothing installed: version 2 at `https://<username>.github.io/OPTI-TRIM/` and version 1 at `.../OPTI-TRIM/v1/`. The workflow `.github/workflows/pages.yml` rebuilds and republishes both on every push to `main` (in the repository settings, under Pages, set Source to "GitHub Actions").

## License

MIT. See [LICENSE](LICENSE).
