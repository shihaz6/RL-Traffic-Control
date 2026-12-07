//! Text demo of the whole junction. Run it with:
//!
//!     cd core
//!     cargo run --example junction_text
//!
//! It runs 10 simulated minutes with a fixed timer (30 s green per approach)
//! and prints one row every 5 seconds: which approach is green, and per
//! approach the queue length and the longest current wait.

use traffic_core::config::Config;
use traffic_core::controller::FixedTimer;
use traffic_core::junction::Junction;

fn main() {
    let config = Config::default_config();
    let green_s = 30.0;
    let mut controller = FixedTimer { green_s };
    let mut junction = Junction::new(&config);

    println!("Four-way junction, fixed timer ({green_s} s green per approach), seed {}", config.sim.seed);
    println!("Arrivals per approach: {:?} veh/h (N, E, S, W)", config.demand.rates_veh_per_hour);
    println!();
    println!(
        "{:>6}  {:<5}  {:<6}  {:<21}  {:<26}",
        "time", "green", "phase", "queue    N   E   S   W", "longest wait s  N   E   S   W"
    );

    let steps = (600.0 / config.sim.dt).round() as usize;
    let steps_per_row = (5.0 / config.sim.dt).round() as usize;
    for step in 0..=steps {
        if step % steps_per_row == 0 {
            let obs = junction.observe();
            let queues: Vec<String> = obs.approaches.iter().map(|a| format!("{:>3}", a.queue)).collect();
            let waits: Vec<String> = obs.approaches.iter().map(|a| format!("{:>5.0}", a.max_wait_s)).collect();
            println!(
                "{:>6.1}  {:<5}  {:<6}  {:<21}  {:<26}",
                obs.time,
                format!("{:?}", obs.green),
                format!("{:?}", obs.phase),
                queues.join(""),
                waits.join("")
            );
        }
        if step < steps {
            junction.step(&mut controller);
        }
    }

    let stats = junction.stats();
    println!();
    println!("Arrivals: {}   served: {}", stats.arrivals, stats.served);
    println!(
        "Average travel time: {:.1} s   average delay: {:.1} s",
        stats.average_travel_s(),
        stats.average_delay_s()
    );
    println!(
        "Turns (left / straight / right): {:?}",
        stats.arrivals_by_movement
    );
}
