//! One straight lane of road. Vehicles arrive at the start (x = 0), follow
//! each other using IDM, and leave at the end (x = lane length).
//!
//! Convention used everywhere in this file:
//! * `vehicles[0]` is the FRONT-most vehicle (largest x).
//! * The leader of `vehicles[i]` is `vehicles[i - 1]`.
//! * New vehicles are added at the back of the list (they enter at x = 0).

use std::collections::VecDeque;

use crate::config::Config;
use crate::rng::Rng;
use crate::vehicle::{idm_accel, Vehicle, VehicleKind, VehicleSpec};

pub struct Lane {
    length: f64,
    dt: f64,
    /// Chance that a vehicle arrives in one step (see `step` for why).
    arrival_chance_per_step: f64,
    /// (vehicle type, weight) pairs from the config's demand mix.
    mix: Vec<(VehicleKind, f64)>,
    /// Settings for every vehicle type, from the config.
    specs: Vec<VehicleSpec>,
    /// Vehicles on the lane, front-most first.
    vehicles: Vec<Vehicle>,
    /// Vehicles that have arrived but cannot enter yet (no room at the start).
    waiting: VecDeque<VehicleKind>,
    next_id: u32,
    rng: Rng,
    time: f64,
    /// Total vehicles that have arrived (waiting or entered).
    arrivals: u32,
    /// Total vehicles that have left at the far end.
    exited: u32,
}

impl Lane {
    /// Build an empty lane from the config. The seed in the config fixes
    /// every random choice the lane makes.
    pub fn new(config: &Config) -> Lane {
        let mix: Vec<(VehicleKind, f64)> = config
            .demand
            .mix
            .iter()
            .map(|m| (m.kind, m.weight))
            .collect();
        assert!(!mix.is_empty(), "demand mix must not be empty");
        // Every type in the mix needs a preset, otherwise we cannot drive it.
        for (kind, _) in &mix {
            assert!(
                config.vehicle.iter().any(|s| s.kind == *kind),
                "no preset for {kind:?}"
            );
        }

        Lane {
            length: config.sim.lane_length_m,
            dt: config.sim.dt,
            // rate per hour -> rate per second -> chance per step.
            arrival_chance_per_step: config.demand.rate_veh_per_hour / 3600.0 * config.sim.dt,
            mix,
            specs: config.vehicle.clone(),
            vehicles: Vec::new(),
            waiting: VecDeque::new(),
            next_id: 0,
            rng: Rng::new(config.sim.seed),
            time: 0.0,
            arrivals: 0,
            exited: 0,
        }
    }

    /// Advance the lane by one time step (`dt` seconds).
    pub fn step(&mut self) {
        // 1. Arrivals. At ~1200 veh/h and 0.1 s steps, the chance of one
        //    arrival in a step is about 3%. Checking "random < chance" each
        //    step gives the same kind of random arrivals as a Poisson process.
        if self.rng.next_f64() < self.arrival_chance_per_step {
            let kind = self.pick_kind();
            self.waiting.push_back(kind);
            self.arrivals += 1;
        }

        // 2. Driving. Work out every vehicle's acceleration from the gap to
        //    the vehicle in front, BEFORE moving anything, so the order of
        //    the loop below does not matter.
        let accels: Vec<f64> = (0..self.vehicles.len())
            .map(|i| {
                let me = &self.vehicles[i];
                let leader = if i == 0 {
                    None
                } else {
                    let front = &self.vehicles[i - 1];
                    // gap = leader's rear bumper - my front bumper
                    Some((front.rear() - me.x, front.v))
                };
                idm_accel(&me.spec, me.v, leader)
            })
            .collect();

        // Move everyone. Speed is updated first, then position, which is a
        // stable way to step physics (semi-implicit Euler). Speed never goes
        // below zero: cars do not reverse.
        for (vehicle, accel) in self.vehicles.iter_mut().zip(accels) {
            let new_v = (vehicle.v + accel * self.dt).max(0.0);
            vehicle.x += new_v * self.dt;
            vehicle.v = new_v;
        }

        // 3. Exits. Vehicles whose front has passed the end are removed.
        let before = self.vehicles.len();
        self.vehicles.retain(|v| v.x < self.length);
        self.exited += (before - self.vehicles.len()) as u32;

        // 4. Entry. Let the first waiting vehicle in, if the back of the
        //    lane has room for it.
        if let Some(&kind) = self.waiting.front() {
            let spec = self.spec_for(kind);
            let room = match self.vehicles.last() {
                None => true,
                // The gap between the entering front bumper (at x = 0) and
                // the rear bumper of the last vehicle must be at least min_gap.
                Some(last) => last.rear() >= spec.min_gap,
            };
            if room {
                // Enter no faster than the vehicle in front of us.
                let v = match self.vehicles.last() {
                    None => spec.desired_speed(),
                    Some(last) => spec.desired_speed().min(last.v),
                };
                let id = self.next_id;
                self.next_id += 1;
                self.vehicles.push(Vehicle { id, spec, x: 0.0, v });
                self.waiting.pop_front();
            }
        }

        self.time += self.dt;
    }

    /// Place a vehicle on the lane directly. Used by tests and later by
    /// scenario set-up. Keeps the front-most-first order.
    pub fn add_vehicle(&mut self, kind: VehicleKind, x: f64, v: f64) {
        let spec = self.spec_for(kind);
        let id = self.next_id;
        self.next_id += 1;
        let position = self
            .vehicles
            .iter()
            .position(|other| other.x < x)
            .unwrap_or(self.vehicles.len());
        self.vehicles.insert(position, Vehicle { id, spec, x, v });
    }

    /// Smallest empty space between any two neighbouring vehicles, in metres.
    /// A value below 0 would mean two vehicles overlap. `None` if fewer than
    /// two vehicles are on the lane.
    pub fn min_bumper_gap(&self) -> Option<f64> {
        self.vehicles
            .windows(2)
            .map(|pair| pair[0].rear() - pair[1].x)
            .reduce(f64::min)
    }

    /// Vehicles currently on the lane, front-most first.
    pub fn vehicles(&self) -> &[Vehicle] {
        &self.vehicles
    }

    /// Simulated time in seconds.
    pub fn time(&self) -> f64 {
        self.time
    }

    /// Lane length in metres.
    pub fn length(&self) -> f64 {
        self.length
    }

    /// Total arrivals so far.
    pub fn arrivals(&self) -> u32 {
        self.arrivals
    }

    /// Total vehicles that have left the lane.
    pub fn exited(&self) -> u32 {
        self.exited
    }

    /// Vehicles waiting outside the lane for room to enter.
    pub fn waiting_count(&self) -> usize {
        self.waiting.len()
    }

    // ----- private helpers -------------------------------------------------

    /// Pick a vehicle type at random, using the demand mix weights.
    fn pick_kind(&mut self) -> VehicleKind {
        let total: f64 = self.mix.iter().map(|(_, w)| w).sum();
        let mut roll = self.rng.next_f64() * total;
        for (kind, weight) in &self.mix {
            if roll < *weight {
                return *kind;
            }
            roll -= weight;
        }
        // Only reached through rounding error; use the last type.
        self.mix.last().expect("mix is not empty").0
    }

    fn spec_for(&self, kind: VehicleKind) -> VehicleSpec {
        *self
            .specs
            .iter()
            .find(|s| s.kind == kind)
            .expect("preset checked in Lane::new")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Config with no random arrivals, so tests control the traffic exactly.
    fn quiet_config() -> Config {
        let mut config = Config::default_config();
        config.demand.rate_veh_per_hour = 0.0;
        config
    }

    #[test]
    fn fast_follower_slows_down_and_follows_leader_without_overlap() {
        // Long lane so neither vehicle reaches the end during the 120 s test
        // (the leader covers roughly 1,500 m in that time).
        let mut config = quiet_config();
        config.sim.lane_length_m = 3000.0;
        let mut lane = Lane::new(&config);
        lane.add_vehicle(VehicleKind::Car, 150.0, 8.0); // slow leader
        lane.add_vehicle(VehicleKind::Car, 140.0, 15.0); // fast follower, 6 m behind

        for _ in 0..1200 {
            // 120 s of simulated time
            lane.step();
            let gap = lane.min_bumper_gap().expect("two vehicles on the lane");
            assert!(gap >= 0.0, "overlap at t={:.1}: gap {gap}", lane.time());
        }

        let leader = lane.vehicles()[0];
        let follower = lane.vehicles()[1];
        // After 2 minutes the follower should be moving with the leader.
        assert!(
            (follower.v - leader.v).abs() < 0.5,
            "speeds should match: follower {} vs leader {}",
            follower.v,
            leader.v
        );
        assert!(leader.rear() > follower.x, "follower must stay behind leader");
    }

    #[test]
    fn one_hour_run_never_overlaps_and_no_vehicle_is_lost() {
        let mut lane = Lane::new(&Config::default_config());
        let steps = (3600.0 / 0.1) as usize;
        for _ in 0..steps {
            lane.step();
            if let Some(gap) = lane.min_bumper_gap() {
                assert!(gap >= 0.0, "overlap at t={:.1}: gap {gap}", lane.time());
            }
            // Every arrival is either on the lane, has left, or is waiting.
            let accounted = lane.vehicles().len() + lane.exited() as usize + lane.waiting_count();
            assert_eq!(lane.arrivals() as usize, accounted);
        }
        assert!(lane.exited() > 0, "some vehicles should have finished");
    }

    #[test]
    fn same_seed_gives_identical_runs() {
        let config = Config::default_config();
        let mut a = Lane::new(&config);
        let mut b = Lane::new(&config);
        for _ in 0..2000 {
            a.step();
            b.step();
        }
        let snapshot = |lane: &Lane| -> Vec<(u32, f64, f64)> {
            lane.vehicles().iter().map(|v| (v.id, v.x, v.v)).collect()
        };
        assert_eq!(snapshot(&a), snapshot(&b));
        assert!(!a.vehicles().is_empty(), "test should have vehicles to compare");
    }

    #[test]
    fn different_seed_gives_a_different_run() {
        let mut config_b = Config::default_config();
        config_b.sim.seed = 999;
        let mut a = Lane::new(&Config::default_config());
        let mut b = Lane::new(&config_b);
        for _ in 0..2000 {
            a.step();
            b.step();
        }
        let positions = |lane: &Lane| -> Vec<f64> { lane.vehicles().iter().map(|v| v.x).collect() };
        assert_ne!(positions(&a), positions(&b));
    }
}
