//! One lane of an approach. Vehicles drive along it, obey the stop line when
//! the light says so, and leave at the end of their route (after the junction).
//! Motorcycles and three-wheelers may also squeeze past slow traffic sideways.
//!
//! Coordinates:
//! * `x` = metres from the start of the approach (front bumper).
//! * `y` = sideways offset from the lane centre (metres, positive = left).
//! * The stop line is at `stop_s` (the approach length).

use std::collections::VecDeque;

use crate::config::Config;
use crate::vehicle::{idm_accel, lateral_overlap, Movement, Vehicle, VehicleSpec};

/// Below this speed (m/s) a vehicle counts as stopped.
pub const STOPPED_SPEED: f64 = 0.5;

/// What the traffic light shows to vehicles on this lane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Light {
    Green,
    Yellow,
    Red,
}

/// A vehicle that has arrived at the approach and is waiting for room to enter.
#[derive(Debug, Clone, Copy)]
pub struct Pending {
    pub id: u32,
    pub spec: VehicleSpec,
    /// This driver's personal deviation (see `Vehicle::driver`).
    pub driver: f64,
    pub movement: Movement,
    /// Position at which this vehicle's route ends.
    pub exit_x: f64,
    pub arrived_at: f64,
}

/// A vehicle within this many metres of the entrance counts as "close" when
/// another one is trying to enter behind it.
const ENTRY_LOOKAHEAD_M: f64 = 30.0;

pub struct Lane {
    stop_s: f64,
    width: f64,
    dt: f64,
    lateral_speed: f64,
    filter_speed: f64,
    filter_range: f64,
    vehicles: Vec<Vehicle>,
    waiting: VecDeque<Pending>,
}

impl Lane {
    /// An empty lane with the geometry and filtering rules from the config.
    pub fn new(config: &Config) -> Lane {
        Lane {
            stop_s: config.junction.approach_length_m,
            width: config.junction.lane_width_m,
            dt: config.sim.dt,
            lateral_speed: config.junction.lateral_speed_mps,
            filter_speed: config.junction.filter_speed_kmh / 3.6,
            filter_range: config.junction.filter_range_m,
            vehicles: Vec::new(),
            waiting: VecDeque::new(),
        }
    }

    /// Queue a vehicle that wants to enter at the start of the lane.
    pub fn push_pending(&mut self, pending: Pending) {
        self.waiting.push_back(pending);
    }

    /// Put a vehicle on the lane directly. Used by tests and scenario set-up.
    pub fn insert(&mut self, vehicle: Vehicle) {
        self.vehicles.push(vehicle);
    }

    /// Advance the lane by one time step. Returns the vehicles that left.
    pub fn step(&mut self, light: Light) -> Vec<Vehicle> {
        let n = self.vehicles.len();

        // 1. Decide accelerations, and who wants to filter sideways.
        let mut accel = Vec::with_capacity(n);
        let mut wants_side = Vec::with_capacity(n);
        for i in 0..n {
            let me = self.vehicles[i];
            let real = self.nearest_ahead(i);
            // The stop line acts like a stopped vehicle, if the light asks for it.
            let stop = self.stop_line_gap(&me, light).map(|gap| (gap, 0.0));
            let real_leader = real.map(|(j, gap)| (gap, self.vehicles[j].v));
            // Whichever is closer is the one we react to.
            let leader = match (real_leader, stop) {
                (Some(r), Some(s)) => Some(if r.0 <= s.0 { r } else { s }),
                (r, s) => r.or(s),
            };
            accel.push(idm_accel(&me.spec, me.driver, me.v, leader));
            wants_side.push(self.wants_to_filter(&me, real));
        }

        // 2. Move forward (speed first, then position: a stable way to step physics).
        for (vehicle, a) in self.vehicles.iter_mut().zip(accel) {
            let new_v = (vehicle.v + a * self.dt).max(0.0);
            vehicle.x += new_v * self.dt;
            vehicle.v = new_v;
        }

        // 3. Sideways moves for filtering. Each move is only made if it does
        //    not overlap anything, so filtering can never create a collision.
        for i in 0..n {
            self.move_sideways(i, wants_side[i]);
        }

        // 4. Vehicles whose route has ended leave.
        let (done, rest): (Vec<Vehicle>, Vec<Vehicle>) =
            self.vehicles.drain(..).partition(|v| v.x >= v.exit_x);
        self.vehicles = rest;

        // 5. Let the first waiting vehicle in, if there is room.
        self.try_enter();

        done
    }

    /// Start or stop each vehicle's queue clock, given the time at the end of the
    /// step. A vehicle becomes queued when it is stopped or nearly stopped short
    /// of the stop line. It stays queued, even if it creeps forward, until it
    /// crosses the stop line. Vehicles already queued keep their original time.
    pub fn update_queue_clock(&mut self, now: f64) {
        let stop = self.stop_s;
        for vehicle in &mut self.vehicles {
            if vehicle.x >= stop {
                vehicle.queued_since = None; // crossed the stop line: the wait ends
            } else if vehicle.queued_since.is_none() && vehicle.v < STOPPED_SPEED {
                vehicle.queued_since = Some(now);
            }
        }
    }

    // ----- read-only access for tests, sensor and output ---------------------

    pub fn vehicles(&self) -> &[Vehicle] {
        &self.vehicles
    }

    pub fn pending(&self) -> &VecDeque<Pending> {
        &self.waiting
    }

    /// Position of the stop line, metres from the start of the approach.
    pub fn stop_s(&self) -> f64 {
        self.stop_s
    }

    /// Returns the ids of two vehicles that overlap (both sideways and along
    /// the lane), or `None` if no two vehicles overlap. This is the core
    /// "no collisions" check.
    pub fn find_overlap(&self) -> Option<(u32, u32)> {
        for (i, a) in self.vehicles.iter().enumerate() {
            for b in &self.vehicles[i + 1..] {
                let along = a.rear() < b.x && b.rear() < a.x;
                if along && a.side_by_side_with(b) {
                    return Some((a.id, b.id));
                }
            }
        }
        None
    }

    // ----- private helpers ----------------------------------------------------

    /// The nearest vehicle ahead of vehicle `i` that sits side by side with it.
    /// Returns its index and the gap (rear of leader minus front of `i`).
    fn nearest_ahead(&self, i: usize) -> Option<(usize, f64)> {
        let me = &self.vehicles[i];
        let mut best: Option<(usize, f64)> = None;
        for (j, other) in self.vehicles.iter().enumerate() {
            if j == i || other.x <= me.x || !me.side_by_side_with(other) {
                continue;
            }
            let gap = other.rear() - me.x;
            if best.map_or(true, |(_, g)| gap < g) {
                best = Some((j, gap));
            }
        }
        best
    }

    /// Gap to the stop line if this vehicle must stop for the light, else `None`.
    fn stop_line_gap(&self, vehicle: &Vehicle, light: Light) -> Option<f64> {
        if vehicle.x >= self.stop_s {
            return None; // already past the stop line, committed to the junction
        }
        let must_stop = match light {
            Light::Green => false,
            Light::Red => true,
            // Amber: stop only if we can do so comfortably. Otherwise go through.
            Light::Yellow => {
                let distance = self.stop_s - vehicle.x;
                distance >= vehicle.v * vehicle.v / (2.0 * vehicle.spec.decel)
            }
        };
        if must_stop {
            Some(self.stop_s - vehicle.x)
        } else {
            None
        }
    }

    /// A motorcycle or three-wheeler wants to filter if it is slow, the vehicle
    /// directly ahead is a slow car-like vehicle, and that vehicle is close.
    fn wants_to_filter(&self, me: &Vehicle, real: Option<(usize, f64)>) -> bool {
        match real {
            Some((j, gap)) => {
                let leader = &self.vehicles[j];
                me.spec.filters
                    && me.v < self.filter_speed
                    && gap < self.filter_range
                    && !leader.spec.filters
                    && leader.v < self.filter_speed
            }
            None => false,
        }
    }

    /// Move vehicle `i` sideways towards the filtering spot (or back to the
    /// centre), one small step at a time, only if the new spot is free.
    fn move_sideways(&mut self, i: usize, wants_side: bool) {
        let me = self.vehicles[i];
        // The furthest sideways offset that keeps the vehicle inside the lane.
        let room = self.width / 2.0 - me.spec.width / 2.0;
        let target = if wants_side {
            // Prefer the side we are already on.
            let (first, second) = if me.y < 0.0 { (-room, room) } else { (room, -room) };
            if self.is_clear_at(i, first) {
                first
            } else if self.is_clear_at(i, second) {
                second
            } else {
                me.y
            }
        } else {
            0.0
        };

        let max_step = self.lateral_speed * self.dt;
        let new_y = me.y + (target - me.y).clamp(-max_step, max_step);
        if new_y != me.y && self.is_clear_at(i, new_y) {
            self.vehicles[i].y = new_y;
        }
    }

    /// True if vehicle `i` placed at sideways offset `y` would overlap no other vehicle.
    fn is_clear_at(&self, i: usize, y: f64) -> bool {
        let me = &self.vehicles[i];
        self.vehicles.iter().enumerate().all(|(j, other)| {
            if j == i {
                return true;
            }
            let along = other.rear() < me.x && me.rear() < other.x;
            !(along && lateral_overlap(y, me.spec.width, other.y, other.spec.width))
        })
    }

    /// Enter the first waiting vehicle at x = 0, if there is room for it.
    fn try_enter(&mut self) {
        let Some(p) = self.waiting.front().copied() else {
            return;
        };
        // Room: no vehicle sitting in the entrance area is too close behind.
        let blocked = self.vehicles.iter().any(|o| {
            lateral_overlap(0.0, p.spec.width, o.y, o.spec.width) && o.rear() < p.spec.min_gap
        });
        if blocked {
            return;
        }
        // Enter no faster than the nearest vehicle that is close to the entrance.
        let desired = p.spec.desired_speed() * (1.0 + p.driver);
        let nearest = self
            .vehicles
            .iter()
            .filter(|o| lateral_overlap(0.0, p.spec.width, o.y, o.spec.width))
            .min_by(|a, b| a.x.total_cmp(&b.x));
        let v = match nearest {
            Some(o) if o.rear() < ENTRY_LOOKAHEAD_M => desired.min(o.v),
            _ => desired,
        };
        self.waiting.pop_front();
        self.vehicles.push(Vehicle {
            id: p.id,
            spec: p.spec,
            movement: p.movement,
            driver: p.driver,
            x: 0.0,
            y: 0.0,
            v,
            exit_x: p.exit_x,
            arrived_at: p.arrived_at,
            // It has been waiting outside since it arrived, so its wait carries on.
            queued_since: Some(p.arrived_at),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vehicle::VehicleKind;

    fn config() -> Config {
        Config::default_config()
    }

    /// A vehicle of the given type on a lane that never ends (exit far away).
    fn vehicle(config: &Config, id: u32, kind: VehicleKind, x: f64, v: f64) -> Vehicle {
        let spec = *config.vehicle.iter().find(|s| s.kind == kind).unwrap();
        Vehicle {
            id,
            spec,
            movement: Movement::Straight,
            driver: 0.0,
            x,
            y: 0.0,
            v,
            exit_x: 1.0e9,
            arrived_at: 0.0,
            queued_since: None,
        }
    }

    #[test]
    fn follower_stays_behind_leader_and_matches_its_speed() {
        let cfg = config();
        let mut lane = Lane::new(&cfg);
        lane.insert(vehicle(&cfg, 1, VehicleKind::Car, 150.0, 8.0)); // slow leader
        lane.insert(vehicle(&cfg, 2, VehicleKind::Car, 140.0, 15.0)); // fast follower
        for _ in 0..1200 {
            // 120 s, green light
            lane.step(Light::Green);
            assert!(lane.find_overlap().is_none(), "overlap at t={}", lane.vehicles()[0].x);
        }
        let leader = lane.vehicles().iter().find(|v| v.id == 1).unwrap();
        let follower = lane.vehicles().iter().find(|v| v.id == 2).unwrap();
        assert!((follower.v - leader.v).abs() < 0.5, "speeds should match");
        assert!(leader.rear() > follower.x, "follower stays behind");
    }

    #[test]
    fn red_light_stops_a_car_before_the_stop_line() {
        let cfg = config();
        let stop = cfg.junction.approach_length_m;
        let mut lane = Lane::new(&cfg);
        lane.insert(vehicle(&cfg, 1, VehicleKind::Car, 60.0, 13.9));
        for _ in 0..300 {
            lane.step(Light::Red);
            assert!(lane.vehicles()[0].x < stop, "car crossed a red light");
        }
        let car = lane.vehicles()[0];
        assert!(car.v < 0.1, "car should be stopped, v = {}", car.v);
    }

    #[test]
    fn amber_lets_through_a_car_that_cannot_stop_and_stops_one_that_can() {
        let cfg = config();
        let stop = cfg.junction.approach_length_m;

        // 1 m from the line at 15 m/s: cannot stop comfortably, goes through.
        let mut lane = Lane::new(&cfg);
        lane.insert(vehicle(&cfg, 1, VehicleKind::Car, stop - 1.0, 15.0));
        for _ in 0..30 {
            lane.step(Light::Yellow);
        }
        assert!(lane.vehicles()[0].x > stop, "should have gone through on amber");

        // 60 m away at 15 m/s: can stop comfortably, stops.
        let mut lane = Lane::new(&cfg);
        lane.insert(vehicle(&cfg, 2, VehicleKind::Car, stop - 60.0, 15.0));
        for _ in 0..300 {
            lane.step(Light::Yellow);
        }
        assert!(lane.vehicles()[0].x < stop, "should have stopped on amber");
    }

    #[test]
    fn motorcycle_filters_past_a_stopped_car_to_the_front_of_the_queue() {
        let cfg = config();
        let stop = cfg.junction.approach_length_m;
        let mut lane = Lane::new(&cfg);
        lane.insert(vehicle(&cfg, 1, VehicleKind::Car, stop - 5.0, 0.0)); // stopped at red
        lane.insert(vehicle(&cfg, 2, VehicleKind::Motorcycle, stop - 15.0, 2.0));

        let mut sidestepped = false;
        for _ in 0..600 {
            // 60 s at red
            lane.step(Light::Red);
            assert!(lane.find_overlap().is_none(), "collision while filtering");
            if lane.vehicles().iter().any(|v| v.id == 2 && v.y.abs() > 0.0) {
                sidestepped = true;
            }
        }
        assert!(sidestepped, "motorcycle should have moved sideways");
        let car = *lane.vehicles().iter().find(|v| v.id == 1).unwrap();
        let moto = *lane.vehicles().iter().find(|v| v.id == 2).unwrap();
        assert!(moto.x > car.x - 0.5, "motorcycle should be level with the car");
    }
}
