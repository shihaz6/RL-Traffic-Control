//! The reported delay can never be negative. Delay is travel time minus the time
//! the same driver would need at their own free-flow speed, so a vehicle that
//! beats the nominal speed still has zero delay, not a negative one.

use traffic_core::config::Config;
use traffic_core::controller::FixedTimer;
use traffic_core::junction::Junction;

#[test]
fn average_delay_is_never_negative_during_a_run() {
    let config = Config::default_config();
    for seed in 1..=5u64 {
        for rates in [[300.0; 4], [650.0; 4]] {
            let mut cfg = config.clone();
            cfg.sim.seed = seed;
            let mut junction = Junction::new(&cfg);
            junction.set_demand(rates);
            let mut controller = FixedTimer { green_s: 30.0 };
            for step in 0..(900.0 / cfg.sim.dt) as usize {
                junction.step(&mut controller);
                let stats = junction.stats();
                if stats.served > 0 {
                    assert!(
                        stats.average_delay_s() >= 0.0,
                        "seed {seed}, step {step}: average delay {} is negative",
                        stats.average_delay_s()
                    );
                }
            }
        }
    }
}
