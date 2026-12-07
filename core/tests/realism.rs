//! Realism checks for the whole junction. These use only the public API, the
//! way the web page and Python will use the core.
//!
//! Run with `cargo test --test realism -- --nocapture` to also see the numbers.

use traffic_core::config::Config;
use traffic_core::controller::{Action, Controller, FixedTimer};
use traffic_core::junction::Junction;
use traffic_core::sensor::Observation;
use traffic_core::signal::{Approach, Phase};
use traffic_core::vehicle::{Movement, Vehicle, VehicleKind};

/// Gives `target` the green once the first green has lasted `after_s` seconds.
struct SwitchTo {
    target: Approach,
    after_s: f64,
}

impl Controller for SwitchTo {
    fn act(&mut self, obs: &Observation) -> Action {
        if obs.phase == Phase::Green && obs.green != self.target && obs.time >= self.after_s {
            Action::SwitchTo(self.target)
        } else {
            Action::Hold
        }
    }
}

/// Asks for the same approach every time, whatever the traffic is doing.
struct Stubborn(Approach);

impl Controller for Stubborn {
    fn act(&mut self, _: &Observation) -> Action {
        Action::SwitchTo(self.0)
    }
}

/// Place `count` stopped cars in a queue at the stop line of one lane.
/// Cars are spaced as they would be in a real jam (length + minimum gap).
fn place_car_queue(junction: &mut Junction, config: &Config, approach: Approach, lane: usize, count: usize) -> Vec<u32> {
    let car = *config.vehicle.iter().find(|s| s.kind == VehicleKind::Car).unwrap();
    let stop = config.junction.approach_length_m;
    let mut ids = Vec::new();
    for i in 0..count {
        let id = junction.new_id();
        let x = stop - 1.0 - i as f64 * (car.length + car.min_gap);
        junction.lane_mut(approach, lane).insert(Vehicle {
            id,
            spec: car,
            movement: Movement::Straight,
            driver: 0.0,
            x,
            y: 0.0,
            v: 0.0,
            exit_x: stop + config.junction.box_straight_m,
            arrived_at: 0.0,
            queued_since: None,
        });
        ids.push(id);
    }
    ids
}

/// Total queue on one approach, from the sensor.
fn queue_on(junction: &Junction, approach: Approach) -> usize {
    junction.observe().approaches[approach.index()].queue
}

#[test]
fn no_overlaps_and_no_junction_conflicts_over_one_hour() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    let mut controller = FixedTimer { green_s: 30.0 };
    let stop = config.junction.approach_length_m;

    for _ in 0..36_000 {
        junction.step(&mut controller);

        // No two vehicles overlap anywhere.
        assert!(junction.find_overlap().is_none(), "overlap at t = {:.1} s", junction.time());

        // While one approach has green, no vehicle from another approach is
        // inside the junction box (that would be a crossing conflict).
        if junction.signal().phase() == Phase::Green {
            let green = junction.signal().green();
            for approach in Approach::ALL.into_iter().filter(|&a| a != green) {
                for lane in 0..2 {
                    let inside = junction.lane(approach, lane).vehicles().iter().any(|v| v.x > stop);
                    assert!(!inside, "{approach:?} vehicle in the box while {green:?} has green");
                }
            }
        }
    }

    let stats = junction.stats();
    assert!(stats.served > 0, "vehicles should have been served");
    println!("one hour: arrivals {}, served {}", stats.arrivals, stats.served);
}

#[test]
fn queue_discharging_from_red_releases_at_a_plausible_rate() {
    // Cars only, so the rate is for cars. Demand is off: only the placed queue moves.
    let mut config = Config::default_config();
    config.demand.mix.retain(|m| m.kind == VehicleKind::Car);
    config.demand.rates_veh_per_hour = [0.0; 4];

    let mut junction = Junction::new(&config);
    let ids = place_car_queue(&mut junction, &config, Approach::East, 0, 12);
    // North starts green (no vehicles there). East gets green at t = 7 s,
    // so the queue stands at a red light first.
    let mut controller = SwitchTo { target: Approach::East, after_s: 7.0 };
    let stop = config.junction.approach_length_m;

    let mut crossing_times: Vec<f64> = Vec::new();
    let mut seen = vec![false; ids.len()];
    for _ in 0..(150.0 / config.sim.dt) as usize {
        junction.step(&mut controller);
        for (k, id) in ids.iter().enumerate() {
            if seen[k] {
                continue;
            }
            let crossed = junction
                .lane(Approach::East, 0)
                .vehicles()
                .iter()
                .any(|v| v.id == *id && v.x >= stop);
            if crossed {
                seen[k] = true;
                crossing_times.push(junction.time());
            }
        }
    }
    assert_eq!(crossing_times.len(), ids.len(), "every car in the queue should cross");

    // Use the 3rd to 11th cars: skip the start-up loss of the first two.
    let headways: Vec<f64> = crossing_times.windows(2).map(|w| w[1] - w[0]).collect();
    let steady = &headways[1..10];
    let mean_headway = steady.iter().sum::<f64>() / steady.len() as f64;
    let flow_per_hour = 3600.0 / mean_headway;
    println!("saturation flow (cars, one lane): {flow_per_hour:.0} veh/h, headway {mean_headway:.2} s");

    // Real-world saturation flow is about 1,800 veh/h per lane. Accept a band around it.
    assert!(
        (1600.0..=2000.0).contains(&flow_per_hour),
        "discharge {flow_per_hour:.0} veh/h is outside the plausible 1600-2000 band"
    );
}

#[test]
fn queues_build_under_overload_and_clear_when_demand_stops() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    let mut controller = FixedTimer { green_s: 30.0 };
    let step = |junction: &mut Junction, controller: &mut FixedTimer, seconds: f64| {
        for _ in 0..(seconds / 0.1) as usize {
            junction.step(controller);
        }
    };

    // Normal demand for 10 minutes: queues stay short.
    let mut max_normal = 0;
    for _ in 0..6000 {
        junction.step(&mut controller);
        max_normal = max_normal.max(queue_on(&junction, Approach::East));
    }
    println!("normal demand: largest East queue {max_normal} vehicles");
    // A ~105 s red at 300 veh/h brings about 9 arrivals on average, so a peak
    // of 15 is still "short" (overload reached 114 in the same test).
    assert!(max_normal < 15, "queue should stay short at normal demand, got {max_normal}");

    // East overloaded (1500 veh/h) for 10 minutes: its queue must grow.
    junction.set_demand([300.0, 1500.0, 300.0, 300.0]);
    let before = queue_on(&junction, Approach::East);
    step(&mut junction, &mut controller, 600.0);
    let during = queue_on(&junction, Approach::East);
    println!("overload: East queue {before} -> {during} vehicles");
    assert!(during >= before + 20, "queue should build under overload ({before} -> {during})");

    // Demand stops: the queue must clear within 40 minutes.
    junction.set_demand([0.0; 4]);
    let mut cleared_after = None;
    for second in 0..2400 {
        step(&mut junction, &mut controller, 1.0);
        if queue_on(&junction, Approach::East) == 0 {
            cleared_after = Some(second + 1);
            break;
        }
    }
    println!("East queue cleared after {cleared_after:?} s");
    assert!(cleared_after.is_some(), "queue should clear once demand stops");
}

#[test]
fn same_seed_gives_identical_runs_and_different_seed_does_not() {
    fn snapshot(seed: u64) -> (u32, f64, Vec<(u32, f64, f64)>) {
        let mut config = Config::default_config();
        config.sim.seed = seed;
        let mut junction = Junction::new(&config);
        let mut controller = FixedTimer { green_s: 30.0 };
        for _ in 0..6000 {
            junction.step(&mut controller);
        }
        let mut positions = Vec::new();
        for approach in Approach::ALL {
            for lane in 0..2 {
                for v in junction.lane(approach, lane).vehicles() {
                    positions.push((v.id, v.x, v.v));
                }
            }
        }
        (junction.stats().arrivals, junction.stats().total_travel_s, positions)
    }

    assert_eq!(snapshot(42), snapshot(42), "same seed must give the same run");
    assert_ne!(snapshot(42), snapshot(7), "different seeds should give different runs");
}

#[test]
fn driver_variation_differs_between_seeds_and_repeats_within_a_seed() {
    // The deviation of every driver who has arrived so far, in arrival order.
    fn driver_values(seed: u64) -> Vec<f64> {
        let mut config = Config::default_config();
        config.sim.seed = seed;
        let mut junction = Junction::new(&config);
        let mut controller = FixedTimer { green_s: 30.0 };
        for _ in 0..6000 {
            junction.step(&mut controller);
        }
        let mut values: Vec<(u32, f64)> = Vec::new();
        for approach in Approach::ALL {
            for lane in 0..2 {
                values.extend(junction.lane(approach, lane).vehicles().iter().map(|v| (v.id, v.driver)));
            }
        }
        values.sort_by_key(|(id, _)| *id);
        values.into_iter().map(|(_, d)| d).collect()
    }

    let a = driver_values(1);
    assert!(a.len() > 10, "need several drivers to compare");
    assert_eq!(a, driver_values(1), "same seed must give the same drivers");
    assert_ne!(a, driver_values(2), "different seeds must give different drivers");

    // Drivers really do differ from one another, and stay within the config's imperfection.
    // Every driver's deviation must stay within the car's configured imperfection.
    let imperfection = Config::default_config()
        .vehicle
        .iter()
        .find(|s| s.kind == VehicleKind::Car)
        .unwrap()
        .imperfection;
    assert!(a.iter().any(|d| d.abs() > 0.01), "drivers should vary");
    assert!(
        a.iter().all(|d| d.abs() <= imperfection + 1e-12),
        "a deviation exceeds the configured imperfection {imperfection}"
    );
}

#[test]
fn safety_layer_keeps_every_approach_getting_green_under_a_stubborn_controller() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    let mut controller = Stubborn(Approach::North);
    let mut greens = [0u32; 4];
    let mut last = junction.signal().green();
    for _ in 0..12_000 {
        // 20 minutes
        junction.step(&mut controller);
        let now = junction.signal().green();
        if junction.signal().phase() == Phase::Green && now != last {
            greens[now.index()] += 1;
            last = now;
        }
    }
    println!("greens per approach over 20 min (stubborn controller): {greens:?}");
    assert!(greens.iter().all(|&n| n >= 3), "every approach must be served: {greens:?}");
}

#[test]
fn turning_movements_follow_the_configured_shares() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    let mut controller = FixedTimer { green_s: 30.0 };
    for _ in 0..36_000 {
        junction.step(&mut controller);
    }
    let stats = junction.stats();
    let j = &config.junction;
    let total = j.share_left + j.share_straight + j.share_right;
    let expected = [j.share_left / total, j.share_straight / total, j.share_right / total];
    for (k, want) in expected.iter().enumerate() {
        let got = stats.arrivals_by_movement[k] as f64 / stats.arrivals as f64;
        assert!((got - want).abs() < 0.03, "movement {k}: got {got:.3}, want {want:.3}");
    }
}
