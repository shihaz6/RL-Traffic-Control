//! The per-vehicle wait clock: it starts when a vehicle first becomes queued,
//! keeps running while it creeps forward, and ends when it crosses the stop line.
//! Vehicles waiting outside the junction count from the moment they arrived.

use traffic_core::config::Config;
use traffic_core::controller::{Action, Controller};
use traffic_core::junction::Junction;
use traffic_core::lane::{Lane, Light, Pending};
use traffic_core::sensor::Observation;
use traffic_core::signal::Approach;
use traffic_core::vehicle::{Movement, Vehicle, VehicleKind};

const DT: f64 = 0.1;

fn config() -> Config {
    Config::default_config()
}

fn car(config: &Config) -> traffic_core::vehicle::VehicleSpec {
    *config.vehicle.iter().find(|s| s.kind == VehicleKind::Car).unwrap()
}

/// Asks for nothing: the signal keeps whatever it is doing.
struct Hold;

impl Controller for Hold {
    fn act(&mut self, _: &Observation) -> Action {
        Action::Hold
    }
}

#[test]
fn a_car_that_creeps_forward_keeps_its_original_start_time() {
    let config = config();
    let spec = car(&config);
    let mut lane = Lane::new(&config);
    // A car at rest, 30 m before the stop line, on a green light. It accelerates
    // from standstill: it is "nearly stopped" for the first steps, then speeds up.
    lane.insert(Vehicle {
        id: 0,
        spec,
        movement: Movement::Straight,
        driver: 0.0,
        x: 70.0,
        y: 0.0,
        v: 0.0,
        exit_x: 1.0e9,
        arrived_at: 0.0,
        queued_since: None,
    });

    let mut now = 0.0;
    let mut started_at = None;
    // The wait clock as seen by the car while it is above nearly-stopped speed.
    let mut clock_while_creeping = None;
    for _ in 0..60 {
        now += DT;
        lane.step(Light::Green);
        lane.update_queue_clock(now);
        let v = lane.vehicles()[0];
        if started_at.is_none() && v.queued_since.is_some() {
            started_at = v.queued_since;
        }
        if v.v > 0.5 && v.queued_since.is_some() {
            clock_while_creeping = v.queued_since;
        }
    }

    let started = started_at.expect("the car was queued at least once");
    assert!((started - DT).abs() < 1e-9, "queued from the first step, got {started}");
    assert_eq!(
        clock_while_creeping,
        Some(started),
        "moving above nearly-stopped speed must not restart the wait"
    );
}

#[test]
fn the_wait_ends_when_the_vehicle_crosses_the_stop_line() {
    let config = config();
    let spec = car(&config);
    let stop = config.junction.approach_length_m;
    let mut lane = Lane::new(&config);
    lane.insert(Vehicle {
        id: 0,
        spec,
        movement: Movement::Straight,
        driver: 0.0,
        x: stop - 2.0,
        y: 0.0,
        v: 0.0,
        exit_x: 1.0e9,
        arrived_at: 0.0,
        queued_since: None,
    });

    let mut now = 0.0;
    for _ in 0..100 {
        now += DT;
        lane.step(Light::Green);
        lane.update_queue_clock(now);
        if lane.vehicles()[0].x >= stop {
            break;
        }
    }
    let v = lane.vehicles()[0];
    assert!(v.x >= stop, "the car should have crossed the stop line");
    assert_eq!(v.queued_since, None, "crossing the stop line ends the wait");
}

#[test]
fn a_vehicle_that_never_stops_is_never_queued() {
    let config = config();
    let spec = car(&config);
    let mut lane = Lane::new(&config);
    lane.insert(Vehicle {
        id: 0,
        spec,
        movement: Movement::Straight,
        driver: 0.0,
        x: 0.0,
        y: 0.0,
        v: 10.0,
        exit_x: 1.0e9,
        arrived_at: 0.0,
        queued_since: None,
    });
    let mut now = 0.0;
    for _ in 0..200 {
        now += DT;
        lane.step(Light::Green);
        lane.update_queue_clock(now);
    }
    assert_eq!(lane.vehicles()[0].queued_since, None);
}

#[test]
fn a_vehicle_waiting_outside_keeps_its_arrival_time_when_it_enters() {
    let config = config();
    let spec = car(&config);
    let mut lane = Lane::new(&config);
    // Arrived at t = 3 s, entered the lane later: the wait counts from arrival.
    lane.push_pending(Pending {
        id: 7,
        spec,
        driver: 0.0,
        movement: Movement::Straight,
        exit_x: 1.0e9,
        arrived_at: 3.0,
    });
    lane.step(Light::Red);
    let entered = lane.vehicles()[0];
    assert_eq!(entered.queued_since, Some(3.0));
}

#[test]
fn sensor_reports_the_wait_of_a_car_stopped_at_a_red_light() {
    let config = config();
    let mut junction = Junction::new(&config);
    let spec = car(&config);
    let stop = config.junction.approach_length_m;
    // East is red at the start (North has green). Put one stopped car on East.
    let id = junction.new_id();
    junction.lane_mut(Approach::East, 0).insert(Vehicle {
        id,
        spec,
        movement: Movement::Straight,
        driver: 0.0,
        x: stop - 1.0,
        y: 0.0,
        v: 0.0,
        exit_x: stop + config.junction.box_straight_m,
        arrived_at: 0.0,
        queued_since: None,
    });

    // 10 s with no change of signal (North keeps green for at least 7 s; we stop
    // before it can switch by checking the time).
    for _ in 0..100 {
        junction.step(&mut Hold);
    }
    let obs = junction.observe();
    let east = obs.approaches[Approach::East.index()];
    assert_eq!(east.waiting, 1);
    assert!(
        (east.max_wait_s - 9.9).abs() < 0.2,
        "wait should be about 9.9 s (from the first step), got {}",
        east.max_wait_s
    );
    assert_eq!(east.queue, 1, "a stopped car is in the sensor queue");
}

#[test]
fn true_stats_include_slow_moving_vehicles_and_those_outside() {
    let config = config();
    let mut junction = Junction::new(&config);
    let spec = car(&config);
    let stop = config.junction.approach_length_m;
    let id = junction.new_id();
    // A car crawling at 1.5 m/s towards a red light: not "stopped", but queued.
    junction.lane_mut(Approach::West, 0).insert(Vehicle {
        id,
        spec,
        movement: Movement::Straight,
        driver: 0.0,
        x: stop - 20.0,
        y: 0.0,
        v: 1.5,
        exit_x: 1.0e9,
        arrived_at: 0.0,
        queued_since: None,
    });
    // A car waiting outside on North (no room), arrived at t = 0.
    let outside_id = junction.new_id();
    junction.lane_mut(Approach::North, 0).push_pending(Pending {
        id: outside_id,
        spec,
        driver: 0.0,
        movement: Movement::Straight,
        exit_x: 1.0e9,
        arrived_at: 0.0,
    });

    for _ in 0..50 {
        junction.step(&mut Hold);
    }
    let truth = junction.true_stats();
    assert!(truth.waiting_vehicles >= 2, "got {}", truth.waiting_vehicles);
    assert!(truth.longest_wait_s > 4.0, "got {}", truth.longest_wait_s);
}

#[test]
fn sensor_counts_vehicles_waiting_outside_separately() {
    let config = config();
    let mut junction = Junction::new(&config);
    let spec = car(&config);
    let outside_id = junction.new_id();
    junction.lane_mut(Approach::South, 1).push_pending(Pending {
        id: outside_id,
        spec,
        driver: 0.0,
        movement: Movement::Right,
        exit_x: 1.0e9,
        arrived_at: 0.0,
    });
    // Before the first step the vehicle is still outside the lane.
    let before = junction.observe().approaches[Approach::South.index()];
    assert_eq!(before.outside, 1);
    assert_eq!(before.queue, 1);
    assert_eq!(before.waiting, 1);
}
