# OPTI-TRIM

An open, accessible simulator for the stopping and range of ions in matter. It runs in any modern web browser, with a physics engine written in Rust and compiled to WebAssembly.

> Status: Phase 2 done. The **Stopping & Range calculator** works: pick any ion and any element or compound to get stopping powers, path length and projected range as charts and a table, with CSV export. Validated against NIST ([validation/REPORT.md](validation/REPORT.md)). See [PLAN.md](PLAN.md) for the roadmap.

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
| `npm run build` | `web/` | Production build into `web/dist/` |
| `npm run build:engine` | `web/` | Rebuilds only the WebAssembly engine |
| `npm run typecheck` | `web/` | Type-checks the interface code |

## License

MIT. See [LICENSE](LICENSE).
