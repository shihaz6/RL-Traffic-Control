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
    pub junction: JunctionConfig,
    pub signal: SignalConfig,
    /// One entry per vehicle type, written as `[[vehicle]]` in the TOML file.
    pub vehicle: Vec<VehicleSpec>,
    /// Named demand patterns, written as `[[scenario]]`.
    pub scenario: Vec<ScenarioConfig>,
}

/// A named demand pattern with an exact arrival rate for each approach.
#[derive(Debug, Clone, Deserialize)]
pub struct ScenarioConfig {
    pub name: String,
    /// Arrivals per hour at each approach: North, East, South, West.
    pub rates_veh_per_hour: [f64; 4],
}

/// Timing and randomness settings.
#[derive(Debug, Clone, Deserialize)]
pub struct SimConfig {
    /// Seconds per simulation step.
    pub dt: f64,
    /// Random seed. Same seed = identical run.
    pub seed: u64,
}

/// How many vehicles arrive, and of which types.
#[derive(Debug, Clone, Deserialize)]
pub struct DemandConfig {
    /// Arrivals per hour at each approach: North, East, South, West.
    pub rates_veh_per_hour: [f64; 4],
    /// Share of each vehicle type among arrivals.
    pub mix: Vec<MixEntry>,
}

/// One line of the vehicle mix, e.g. "cars are 50% of arrivals".
#[derive(Debug, Clone, Deserialize)]
pub struct MixEntry {
    pub kind: VehicleKind,
    pub weight: f64,
}

/// Junction geometry and turning rules.
#[derive(Debug, Clone, Deserialize)]
pub struct JunctionConfig {
    /// Length of the inbound road from entry to stop line, metres.
    pub approach_length_m: f64,
    /// Width of each lane, metres.
    pub lane_width_m: f64,
    /// Distance from the stop line to the exit for each movement, metres.
    pub box_left_m: f64,
    pub box_straight_m: f64,
    pub box_right_m: f64,
    /// Share of vehicles turning left, going straight, turning right.
    pub share_left: f64,
    pub share_straight: f64,
    pub share_right: f64,
    /// Sideways speed when filtering, m/s (placeholder).
    pub lateral_speed_mps: f64,
    /// Filtering only happens when the slow vehicle is slower than this, km/h.
    pub filter_speed_kmh: f64,
    /// Filtering only happens when the slow vehicle is this close, metres.
    pub filter_range_m: f64,
}

/// Traffic light timings and safety limits, all in seconds.
#[derive(Debug, Clone, Deserialize)]
pub struct SignalConfig {
    pub yellow_s: f64,
    pub all_red_s: f64,
    /// A green phase can never end before this.
    pub min_green_s: f64,
    /// A green phase must end by this if another approach is waiting.
    pub max_green_s: f64,
    /// An approach waiting this long is served next, whatever the controller asks.
    pub max_wait_s: f64,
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
        assert_eq!(config.demand.rates_veh_per_hour.len(), 4);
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
    fn mix_and_turn_shares_are_positive() {
        let config = Config::default_config();
        assert!(config.demand.mix.iter().all(|m| m.weight > 0.0));
        let j = &config.junction;
        assert!(j.share_left + j.share_straight + j.share_right > 0.0);
    }

    #[test]
    fn the_four_named_scenarios_are_present() {
        let config = Config::default_config();
        let names: Vec<&str> = config.scenario.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["light", "normal", "peak", "uneven"]);
    }

    #[test]
    fn signal_safety_limits_are_consistent() {
        let s = Config::default_config().signal;
        assert!(s.min_green_s <= s.max_green_s);
        assert!(s.max_green_s <= s.max_wait_s, "a starved approach is served after max green at the latest");
    }
}
