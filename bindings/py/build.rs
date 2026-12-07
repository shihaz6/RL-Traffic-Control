//! Records which engine was built, for `traffic_py.engine_info()`:
//! the git commit, whether the tree had uncommitted changes, and a SHA-256 of
//! config/default.toml (the same file the core copies in at compile time).
//!
//! Every result file should store `engine_info()`, so a number can be traced to
//! the exact engine that produced it.

use std::path::PathBuf;
use std::process::Command;

use sha2::{Digest, Sha256};

fn git(root: &PathBuf, args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).current_dir(root).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    // bindings/py -> repository root
    let root = manifest.join("..").join("..");

    // Without git (for example a source archive) the commit is "unknown" and the
    // tree counts as dirty, so no one mistakes it for a clean, tagged build.
    let commit = git(&root, &["rev-parse", "HEAD"]).unwrap_or_else(|| "unknown".to_string());
    let dirty = match git(&root, &["status", "--porcelain"]) {
        Some(status) => !status.is_empty(),
        None => true,
    };

    // The hash is of the text with line endings removed (CR dropped), so a checkout
    // with CRLF (Windows) and one with LF (Linux, macOS) give the same hash.
    let config: Vec<u8> = std::fs::read(root.join("config").join("default.toml"))
        .expect("config/default.toml")
        .into_iter()
        .filter(|&b| b != b'\r')
        .collect();
    let config_sha256 = format!("{:x}", Sha256::digest(&config));

    println!("cargo:rustc-env=TRAFFIC_PY_GIT_COMMIT={commit}");
    println!("cargo:rustc-env=TRAFFIC_PY_GIT_DIRTY={dirty}");
    println!("cargo:rustc-env=TRAFFIC_PY_CONFIG_SHA256={config_sha256}");

    // Rebuild when the inputs change, including the git state.
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=../../core/src");
    println!("cargo:rerun-if-changed=../../config/default.toml");
    println!("cargo:rerun-if-changed=../../.git/HEAD");
    println!("cargo:rerun-if-changed=../../.git/index");
}
