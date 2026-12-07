//! Print every episode behind the results table, one CSV row per run, at full
//! precision. The Python tests (rl/tests/test_episodes.py) compare the bridge with
//! these rows. Run it with:
//!
//!     cd core
//!     cargo run --release --example episode_values > ../rl/tests/data/core_episodes.csv
//!
//! Same controllers, scenarios and seeds (1 to 10) as the results table.

use traffic_core::config::Config;
use traffic_core::experiment::{run_episode, ControllerKind};

fn main() {
    let config = Config::default_config();
    println!("controller,scenario,seed,avg_delay_s,avg_queue,worst_wait_s,served,arrived");
    for kind in ControllerKind::ALL {
        for scenario in &config.scenario {
            for seed in 1..=10u64 {
                let s = run_episode(&config, kind, scenario.rates_veh_per_hour, seed);
                println!(
                    "{},{},{},{:?},{:?},{:?},{},{}",
                    kind.id(),
                    scenario.name,
                    seed,
                    s.avg_delay_s,
                    s.avg_queue,
                    s.worst_wait_s,
                    s.served,
                    s.arrived
                );
            }
        }
    }
}
