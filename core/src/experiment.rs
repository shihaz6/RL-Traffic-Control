//! Running controllers on scenarios and collecting the numbers we compare.
//!
//! Each run is one simulated hour, starting from an empty junction. The
//! three metrics are:
//! * average delay: extra time per vehicle compared with driving at full speed;
//! * average queue: vehicles waiting (on the approaches or outside), averaged
//!   over every step of the hour;
//! * worst-case wait: the longest time any single vehicle has been waiting
//!   at any moment of the hour.

use crate::config::{Config, ScenarioConfig};
use crate::controller::{Controller, FixedTimer, MaxPressure};
use crate::junction::Junction;

/// Green time per approach for the fixed-timer baseline, seconds.
pub const FIXED_GREEN_S: f64 = 30.0;

/// Length of one comparison run, seconds.
pub const HOUR_S: f64 = 3600.0;

/// The controllers that take part in the comparison.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControllerKind {
    FixedTimer,
    MaxPressure,
}

impl ControllerKind {
    pub const ALL: [ControllerKind; 2] = [ControllerKind::FixedTimer, ControllerKind::MaxPressure];

    pub fn name(self) -> &'static str {
        match self {
            ControllerKind::FixedTimer => "Fixed timer",
            ControllerKind::MaxPressure => "Max-Pressure",
        }
    }

    /// The identifier the bindings use ("fixed", "max_pressure").
    pub fn id(self) -> &'static str {
        match self {
            ControllerKind::FixedTimer => "fixed",
            ControllerKind::MaxPressure => "max_pressure",
        }
    }

    /// The controller with this identifier, if there is one.
    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.id() == id)
    }

    /// A fresh controller of this kind.
    pub fn build(self) -> Box<dyn Controller> {
        match self {
            ControllerKind::FixedTimer => Box::new(FixedTimer { green_s: FIXED_GREEN_S }),
            ControllerKind::MaxPressure => Box::new(MaxPressure),
        }
    }
}

/// The numbers from one run.
#[derive(Debug, Clone, Copy)]
pub struct RunMetrics {
    pub avg_delay_s: f64,
    pub avg_queue: f64,
    pub worst_wait_s: f64,
    pub served: u32,
}

/// The summary of one episode. The results table, the Python bridge and PPO runs
/// all use this one definition (see `EpisodeAccumulator`):
/// * `avg_delay_s`: `Stats::average_delay_s` at the end of the episode;
/// * `avg_queue`: the sensor queue (approaches plus outside, both lanes), summed
///   over the four approaches and averaged over every simulation step;
/// * `worst_wait_s`: the largest sensor `max_wait_s` of any approach, at any step;
/// * `served`: vehicles that have crossed the stop line (`Stats::served`);
/// * `arrived`: vehicles that have arrived at the junction (`Stats::arrivals`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EpisodeSummary {
    pub avg_delay_s: f64,
    pub avg_queue: f64,
    pub worst_wait_s: f64,
    pub served: u32,
    pub arrived: u32,
}

/// Collects the per-step numbers of one episode. Call `record` after every
/// simulation step, then `summary` at the end.
#[derive(Debug, Clone, Default)]
pub struct EpisodeAccumulator {
    steps: usize,
    queue_sum: f64,
    worst_wait_s: f64,
}

impl EpisodeAccumulator {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record the junction after one simulation step.
    pub fn record(&mut self, junction: &Junction) {
        let obs = junction.observe();
        let mut queue = 0;
        for approach in obs.approaches {
            queue += approach.queue;
            self.worst_wait_s = self.worst_wait_s.max(approach.max_wait_s);
        }
        self.queue_sum += queue as f64;
        self.steps += 1;
    }

    /// The summary of everything recorded so far.
    pub fn summary(&self, junction: &Junction) -> EpisodeSummary {
        let stats = junction.stats();
        EpisodeSummary {
            avg_delay_s: stats.average_delay_s(),
            avg_queue: if self.steps == 0 { 0.0 } else { self.queue_sum / self.steps as f64 },
            worst_wait_s: self.worst_wait_s,
            served: stats.served,
            arrived: stats.arrivals,
        }
    }
}

/// Run `kind` with arrival rates `rates` (vehicles per hour per approach) for one
/// simulated hour with the given seed. The same inputs always give the same summary.
pub fn run_episode(config: &Config, kind: ControllerKind, rates: [f64; 4], seed: u64) -> EpisodeSummary {
    let mut config = config.clone();
    config.sim.seed = seed;
    let mut junction = Junction::new(&config);
    junction.set_demand(rates);
    let mut controller = kind.build();

    let steps = (HOUR_S / config.sim.dt).round() as usize;
    let mut acc = EpisodeAccumulator::new();
    for _ in 0..steps {
        junction.step(controller.as_mut());
        acc.record(&junction);
    }
    acc.summary(&junction)
}

/// Run `kind` on `scenario` for one simulated hour with the given seed.
/// The same inputs always give the same metrics.
pub fn run_hour(config: &Config, kind: ControllerKind, scenario: &ScenarioConfig, seed: u64) -> RunMetrics {
    let s = run_episode(config, kind, scenario.rates_veh_per_hour, seed);
    RunMetrics {
        avg_delay_s: s.avg_delay_s,
        avg_queue: s.avg_queue,
        worst_wait_s: s.worst_wait_s,
        served: s.served,
    }
}

/// Mean and sample standard deviation of a list of values.
pub fn mean_and_spread(values: &[f64]) -> (f64, f64) {
    let n = values.len() as f64;
    let mean = values.iter().sum::<f64>() / n;
    if values.len() < 2 {
        return (mean, 0.0);
    }
    let variance = values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / (n - 1.0);
    (mean, variance.sqrt())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mean_and_spread_of_a_small_list() {
        let (mean, sd) = mean_and_spread(&[1.0, 2.0, 3.0]);
        assert!((mean - 2.0).abs() < 1e-12);
        assert!((sd - 1.0).abs() < 1e-12);
    }

    #[test]
    fn controller_ids_round_trip() {
        for kind in ControllerKind::ALL {
            assert_eq!(ControllerKind::from_id(kind.id()), Some(kind));
        }
        assert_eq!(ControllerKind::from_id("unknown"), None);
    }

    #[test]
    fn run_episode_and_run_hour_agree() {
        let config = Config::default_config();
        let scenario = &config.scenario[2]; // peak
        let hour = run_hour(&config, ControllerKind::MaxPressure, scenario, 3);
        let episode = run_episode(&config, ControllerKind::MaxPressure, scenario.rates_veh_per_hour, 3);
        assert_eq!(hour.avg_delay_s, episode.avg_delay_s);
        assert_eq!(hour.avg_queue, episode.avg_queue);
        assert_eq!(hour.worst_wait_s, episode.worst_wait_s);
        assert_eq!(hour.served, episode.served);
        assert!(episode.arrived >= episode.served);
    }

    #[test]
    fn an_empty_accumulator_gives_zero_queue() {
        let config = Config::default_config();
        let junction = Junction::new(&config);
        let summary = EpisodeAccumulator::new().summary(&junction);
        assert_eq!(summary.avg_queue, 0.0);
        assert_eq!(summary.arrived, 0);
    }

    #[test]
    fn a_run_is_reproducible_by_seed() {
        let config = Config::default_config();
        let scenario = &config.scenario[1]; // normal
        let a = run_hour(&config, ControllerKind::FixedTimer, scenario, 5);
        let b = run_hour(&config, ControllerKind::FixedTimer, scenario, 5);
        assert_eq!(a.avg_delay_s, b.avg_delay_s);
        assert_eq!(a.worst_wait_s, b.worst_wait_s);
        assert_eq!(a.served, b.served);
    }
}
