//! Compare every controller on every scenario. Run it with:
//!
//!     cd core
//!     cargo run --release --example scenario_table
//!
//! Each row is one controller on one scenario, run for 10 seeds of one
//! simulated hour each. The numbers are mean ± standard deviation across seeds.

use traffic_core::config::Config;
use traffic_core::experiment::{mean_and_spread, run_hour, ControllerKind, RunMetrics};

fn main() {
    let config = Config::default_config();
    let seeds: Vec<u64> = (1..=10).collect();

    println!(
        "One simulated hour per run, {} seeds per row. Values: mean ± standard deviation across seeds.",
        seeds.len()
    );
    println!();
    println!(
        "{:<13} {:<8} {:>9}  {:>18}  {:>18}  {:>20}",
        "Controller", "Scenario", "Veh/h", "Avg delay (s)", "Avg queue (veh)", "Worst wait (s)"
    );
    println!("{}", "-".repeat(94));

    for kind in ControllerKind::ALL {
        for scenario in &config.scenario {
            let runs: Vec<RunMetrics> = seeds
                .iter()
                .map(|&seed| run_hour(&config, kind, scenario, seed))
                .collect();
            let column = |f: fn(&RunMetrics) -> f64| -> (f64, f64) {
                let values: Vec<f64> = runs.iter().map(f).collect();
                mean_and_spread(&values)
            };
            let (delay_m, delay_sd) = column(|r| r.avg_delay_s);
            let (queue_m, queue_sd) = column(|r| r.avg_queue);
            let (wait_m, wait_sd) = column(|r| r.worst_wait_s);
            let total_rate: f64 = scenario.rates_veh_per_hour.iter().sum();

            println!(
                "{:<13} {:<8} {:>9.0}  {:>9.1} ± {:<6.1}  {:>9.1} ± {:<6.1}  {:>9.1} ± {:<6.1}",
                kind.name(),
                scenario.name,
                total_rate,
                delay_m,
                delay_sd,
                queue_m,
                queue_sd,
                wait_m,
                wait_sd
            );
        }
    }
}
