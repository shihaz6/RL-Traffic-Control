//! `traffic_core`: the headless traffic simulation engine.
//!
//! This crate has no web, drawing or training code. It is used three ways:
//! plain Rust tests and examples (now), WebAssembly in the browser (milestone 4)
//! and a Python module (milestone 5).

pub mod config;
pub mod controller;
pub mod experiment;
pub mod junction;
pub mod lane;
pub mod rng;
pub mod sensor;
pub mod signal;
pub mod vehicle;
