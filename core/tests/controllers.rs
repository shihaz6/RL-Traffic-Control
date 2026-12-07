//! Max-Pressure working on a real junction, together with the safety layer.
//! These use only the public API.

use traffic_core::config::Config;
use traffic_core::controller::MaxPressure;
use traffic_core::junction::Junction;
use traffic_core::signal::{Approach, Phase};
use traffic_core::vehicle::{Movement, Vehicle, VehicleKind};

/// Put `count` stopped cars in a queue on lane 0 of `approach` (no arrivals).
fn place_queue(junction: &mut Junction, config: &Config, approach: Approach, count: usize) {
    let car = *config.vehicle.iter().find(|s| s.kind == VehicleKind::Car).unwrap();
    let stop = config.junction.approach_length_m;
    for i in 0..count {
        let id = junction.new_id();
        let x = stop - 1.0 - i as f64 * (car.length + car.min_gap);
        junction.lane_mut(approach, 0).insert(Vehicle {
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
    }
}

/// Run until the signal's green changes, returning (time, new green).
fn first_switch(junction: &mut Junction, controller: &mut MaxPressure) -> (f64, Approach) {
    let start = junction.signal().green();
    for _ in 0..10_000 {
        junction.step(controller);
        let green = junction.signal().green();
        if junction.signal().phase() == Phase::Green && green != start {
            return (junction.time(), green);
        }
    }
    panic!("the signal never switched");
}

#[test]
fn max_pressure_serves_the_most_pressured_approach_once_minimum_green_has_passed() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    junction.set_demand([0.0; 4]);
    // North (green at the start) has 2 cars. East has 20 waiting.
    place_queue(&mut junction, &config, Approach::North, 2);
    place_queue(&mut junction, &config, Approach::East, 20);

    let mut controller = MaxPressure;
    let (time, next) = first_switch(&mut junction, &mut controller);

    assert_eq!(next, Approach::East, "East is the most pressured approach");
    // The request came at once, but the safety layer holds the switch until minimum green.
    assert!((time - (7.0 + 5.0)).abs() < 0.2, "East green at {time:.1} s, expected 12 s (7 s min green + 5 s amber and all-red)");
}

#[test]
fn safety_layer_overrides_max_pressure_when_its_choice_would_hold_forever() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    junction.set_demand([0.0; 4]);
    // North has the most pressure, so Max-Pressure keeps asking to hold it.
    // The queue is long enough to keep North the most pressured for the whole
    // green. Only the maximum-green rule can end it.
    place_queue(&mut junction, &config, Approach::North, 40);

    let mut controller = MaxPressure;
    let (time, _) = first_switch(&mut junction, &mut controller);

    // 40 cars need about 80 s to clear, so North still has a queue at 60 s.
    // Max-Pressure keeps asking to hold North, so the switch decision at the
    // 60 s maximum green can only come from the safety layer. The new green
    // then appears after 3 s amber and 2 s all-red: 65 s.
    assert!((time - 65.0).abs() < 0.2, "new green at {time:.1} s, expected 60 s + 3 s amber + 2 s all-red");
    // Count every North vehicle still on the approach, moving or not. (The
    // sensor's queue counts only stopped vehicles, so it is not used here.)
    let north_left: usize = (0..2).map(|l| junction.lane(Approach::North, l).vehicles().len()).sum();
    assert!(north_left > 0, "North should still have had vehicles when the safety layer switched");
}

#[test]
fn starved_approaches_are_still_served_when_one_approach_is_always_pressured() {
    let config = Config::default_config();
    let mut junction = Junction::new(&config);
    // North receives far more than it can clear, so Max-Pressure always wants North.
    // East gets a trickle, which Max-Pressure would never serve on its own.
    junction.set_demand([1500.0, 60.0, 60.0, 60.0]);
    let mut controller = MaxPressure;

    let mut east_greens = 0;
    let mut last_green = junction.signal().green();
    let mut east_last_green_time = 0.0f64;
    let mut longest_gap = 0.0f64;
    for _ in 0..12_000 {
        // 20 minutes
        junction.step(&mut controller);
        let green = junction.signal().green();
        if junction.signal().phase() == Phase::Green && green != last_green {
            if green == Approach::East {
                east_greens += 1;
                longest_gap = longest_gap.max(junction.time() - east_last_green_time);
                east_last_green_time = junction.time();
            }
            last_green = green;
        }
    }
    assert!(east_greens >= 5, "East was served only {east_greens} times in 20 minutes");
    // The maximum-wait rule (90 s) plus one green and clearance is the bound.
    assert!(longest_gap < 200.0, "East waited {longest_gap:.0} s between greens");
}
