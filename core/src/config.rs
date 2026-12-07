//! Loads the simulation settings from `config/default.toml`.
//!
//! The file is copied into the program at compile time (`include_str!`), so
//! the same settings work in the browser, in Python and in tests, with no
//! file access needed at runtime.

use serde::Deserialize;

use crate::vehicle::{VehicleKind, VehicleSpec};

/// The default config file, embedded at compile time.
/// The path is relative to this file: core/src -> repo root -> config/.
const DEFAULT_TOML: &str = include_str!("../../config/default.toml");

/// All settings for a simulation run.
#[derive(Debug, Clone, Deserialize)]
pub struct Config {
    pub sim: SimConfig,
    pub demand: DemandConfig,
    /// One entry per vehicle type, written as `[[vehicle]]` in the TOML file.
    pub vehicle: Vec<VehicleSpec>,
}

/// Timing and randomness settings.
#[derive(Debug, Clone, Deserialize)]
pub struct SimConfig {
    /// Seconds per simulation step.
    pub dt: f64,
    /// Random seed. Same seed = identical run.
    pub seed: u64,
    /// Length of the lane in metres (milestone 1).
    pub lane_length_m: f64,
}

/// How many vehicles arrive, and of which types.
#[derive(Debug, Clone, Deserialize)]
pub struct DemandConfig {
    /// Average arrivals per hour.
    pub rate_veh_per_hour: f64,
    /// Share of each vehicle type among arrivals.
    pub mix: Vec<MixEntry>,
}

/// One line of the vehicle mix, e.g. "cars are 50% of arrivals".
#[derive(Debug, Clone, Deserialize)]
pub struct MixEntry {
    pub kind: VehicleKind,
    pub weight: f64,
}

impl Config {
    /// Parse a config from TOML text. Returns an error if the text is invalid.
    pub fn from_toml_str(text: &str) -> Result<Config, toml::de::Error> {
        toml::from_str(text)
    }

    /// The settings from `config/default.toml`.
    /// Panics if that file is broken, which the tests check for.
    pub fn default_config() -> Config {
        Config::from_toml_str(DEFAULT_TOML).expect("config/default.toml must be valid TOML")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config_loads() {
        let config = Config::default_config();
        assert!((config.sim.dt - 0.1).abs() < 1e-12);
        assert_eq!(config.vehicle.len(), 9, "one preset per vehicle type");
    }

    #[test]
    fn every_vehicle_in_the_mix_has_a_preset() {
        let config = Config::default_config();
        for entry in &config.demand.mix {
            assert!(
                config.vehicle.iter().any(|spec| spec.kind == entry.kind),
                "no preset for {:?}",
                entry.kind
            );
        }
    }

    #[test]
    fn mix_weights_are_positive() {
        let config = Config::default_config();
        assert!(config.demand.mix.iter().all(|m| m.weight > 0.0));
    }
}
