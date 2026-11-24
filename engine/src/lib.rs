//! OPTI-TRIM physics engine.
//!
//! Phase 0 only proves the plumbing: the browser can load this crate as
//! WebAssembly inside a Web Worker and call into it. Physics arrives in Phase 1.

use wasm_bindgen::prelude::*;

/// Engine version, taken from Cargo.toml.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Returns the engine version so the UI can show which build it is talking to.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    VERSION.to_string()
}

/// Adds two numbers. Used by the UI as a round-trip check that the engine
/// loaded and can compute.
#[wasm_bindgen]
pub fn add(a: f64, b: f64) -> f64 {
    a + b
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_matches_cargo() {
        assert_eq!(engine_version(), env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn add_works() {
        assert_eq!(add(2.0, 3.0), 5.0);
        assert_eq!(add(-1.5, 0.5), -1.0);
    }
}
