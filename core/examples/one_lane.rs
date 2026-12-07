//! Text demo of one lane. Run it with:
//!
//!     cd core
//!     cargo run --example one_lane
//!
//! It runs one minute of traffic and prints a snapshot every 5 seconds:
//! how many vehicles are on the lane, how many are waiting to enter, and
//! where the first few vehicles are.

use traffic_core::config::Config;
use traffic_core::lane::Lane;

fn main() {
    let config = Config::default_config();
    let mut lane = Lane::new(&config);

    println!(
        "One lane, {} m long, {} veh/h, seed {}",
        lane.length(),
        config.demand.rate_veh_per_hour,
        config.sim.seed
    );
    println!();

    let steps_per_snapshot = (5.0 / config.sim.dt).round() as usize;
    for snapshot in 0..=12 {
        let v = lane.vehicles();
        println!(
            "t = {:5.1} s | on lane {:2} | waiting {:2} | exited {:2} | min gap {}",
            lane.time(),
            v.len(),
            lane.waiting_count(),
            lane.exited(),
            match lane.min_bumper_gap() {
                Some(gap) => format!("{gap:6.2} m"),
                None => "   -    ".to_string(),
            }
        );
        // Show the first three vehicles (front-most first).
        for vehicle in v.iter().take(3) {
            println!(
                "      {:<13} x = {:7.2} m   v = {:5.2} m/s",
                format!("{:?}", vehicle.spec.kind),
                vehicle.x,
                vehicle.v
            );
        }
        if snapshot < 12 {
            for _ in 0..steps_per_snapshot {
                lane.step();
            }
        }
    }
}
