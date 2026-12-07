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

/// Run `kind` on `scenario` for one simulated hour with the given seed.
/// The same inputs always give the same metrics.
pub fn run_hour(config: &Config, kind: ControllerKind, scenario: &ScenarioConfig, seed: u64) -> RunMetrics {
    let mut config = config.clone();
    config.sim.seed = seed;
    let mut junction = Junction::new(&config);
    junction.set_demand(scenario.rates_veh_per_hour);
    let mut controller = kind.build();

    let steps = (HOUR_S / config.sim.dt).round() as usize;
    let mut queue_sum = 0.0;
    let mut worst_wait = 0.0f64;
    for _ in 0..steps {
        junction.step(controller.as_mut());
        let obs = junction.observe();
        let mut queue = 0;
        for approach in obs.approaches {
            queue += approach.queue;
            worst_wait = worst_wait.max(approach.max_wait_s);
        }
        queue_sum += queue as f64;
    }

    let stats = junction.stats();
    RunMetrics {
        avg_delay_s: stats.average_delay_s(),
        avg_queue: queue_sum / steps as f64,
        worst_wait_s: worst_wait,
        served: stats.served,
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
