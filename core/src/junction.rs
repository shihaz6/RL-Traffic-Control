//! The four-way junction: four approaches with two lanes each, random arrivals,
//! turning movements, and the traffic signal. This is the object you step.
//!
//! Lane numbering per approach: lane 0 is the inner (left-hand) lane, used for
//! left turns; lane 1 is the outer lane, used for right turns. Straight
//! vehicles pick either lane at random.

use crate::config::Config;
use crate::controller::Controller;
use crate::lane::{Lane, Light, Pending};
use crate::rng::Rng;
use crate::sensor::{self, Observation};
use crate::signal::{Approach, Phase, Signal};
use crate::vehicle::{Movement, Vehicle, VehicleSpec};

/// Movements in the same order as `Stats::arrivals_by_movement` and `box_len`.
const MOVEMENTS: [Movement; 3] = [Movement::Left, Movement::Straight, Movement::Right];

/// Running totals for the whole run.
#[derive(Debug, Clone, Default)]
pub struct Stats {
    pub arrivals: u32,
    /// Arrivals per movement: Left, Straight, Right.
    pub arrivals_by_movement: [u32; 3],
    /// Vehicles that have completed their route.
    pub served: u32,
    /// Sum over served vehicles of (exit time - arrival time), seconds.
    pub total_travel_s: f64,
    /// Sum over served vehicles of the time they would take at full speed, seconds.
    pub total_free_flow_s: f64,
}

impl Stats {
    /// Average time from arrival to exit, seconds.
    pub fn average_travel_s(&self) -> f64 {
        if self.served == 0 {
            0.0
        } else {
            self.total_travel_s / self.served as f64
        }
    }

    /// Average extra time compared with driving at full speed, seconds.
    pub fn average_delay_s(&self) -> f64 {
        if self.served == 0 {
            0.0
        } else {
            (self.total_travel_s - self.total_free_flow_s) / self.served as f64
        }
    }
}

/// The true state of the junction, read straight from the vehicles. Use this
/// for rewards and reported results. The sensor is the controller's limited view.
#[derive(Debug, Clone, Copy, Default)]
pub struct TrueStats {
    /// Vehicles waiting, counting slow-moving ones and those outside the junction.
    pub waiting_vehicles: usize,
    /// Sum of the current wait of every waiting vehicle, seconds.
    pub waiting_seconds: f64,
    /// Longest current wait of any waiting vehicle, seconds.
    pub longest_wait_s: f64,
    /// Vehicles that have completed their route so far.
    pub served: u32,
}

impl TrueStats {
    fn add_wait(&mut self, waited: f64) {
        self.waiting_vehicles += 1;
        self.waiting_seconds += waited;
        self.longest_wait_s = self.longest_wait_s.max(waited);
    }
}

pub struct Junction {
    dt: f64,
    time: f64,
    rng: Rng,
    /// Eight lanes: index = approach * 2 + lane (see `lane_index`).
    lanes: Vec<Lane>,
    signal: Signal,
    /// Vehicle types and their weights in the arrival mix.
    specs: Vec<VehicleSpec>,
    spec_weights: Vec<f64>,
    /// Shares of left, straight, right turns (not normalised yet).
    shares: [f64; 3],
    /// Distance from stop line to exit for left, straight, right.
    box_len: [f64; 3],
    approach_len: f64,
    /// Arrivals per hour at each approach.
    rates: [f64; 4],
    next_id: u32,
    stats: Stats,
}

fn lane_index(approach: Approach, lane: usize) -> usize {
    approach.index() * 2 + lane
}

impl Junction {
    /// Build an empty junction from the config. Every random choice is fixed by the seed.
    pub fn new(config: &Config) -> Junction {
        let j = &config.junction;
        let specs: Vec<VehicleSpec> = config
            .demand
            .mix
            .iter()
            .map(|m| {
                *config
                    .vehicle
                    .iter()
                    .find(|s| s.kind == m.kind)
                    .expect("every mix vehicle needs a preset")
            })
            .collect();
        Junction {
            dt: config.sim.dt,
            time: 0.0,
            rng: Rng::new(config.sim.seed),
            lanes: (0..8).map(|_| Lane::new(config)).collect(),
            signal: Signal::new(config.signal.clone()),
            specs,
            spec_weights: config.demand.mix.iter().map(|m| m.weight).collect(),
            shares: [j.share_left, j.share_straight, j.share_right],
            box_len: [j.box_left_m, j.box_straight_m, j.box_right_m],
            approach_len: j.approach_length_m,
            rates: config.demand.rates_veh_per_hour,
            next_id: 0,
            stats: Stats::default(),
        }
    }

    /// Change the arrival rates (vehicles per hour per approach). Used by
    /// scenarios that change demand during a run.
    pub fn set_demand(&mut self, rates_veh_per_hour: [f64; 4]) {
        self.rates = rates_veh_per_hour;
    }

    /// Advance the whole junction by one time step, using `controller` to choose
    /// the signal action.
    pub fn step(&mut self, controller: &mut dyn Controller) {
        // 1. Random arrivals. Each approach has a fixed chance per step of one arrival.
        for approach in Approach::ALL {
            let chance = self.rates[approach.index()] / 3600.0 * self.dt;
            if self.rng.next_f64() < chance {
                self.arrive(approach);
            }
        }

        // 2. The controller looks at the sensor and asks; the signal decides.
        let obs = sensor::observe(&*self);
        let action = controller.act(&obs);
        self.signal.step(self.dt, action);

        // 3. Every lane moves under the light its approach currently shows.
        for approach in Approach::ALL {
            let light = self.light_for(approach);
            for lane in 0..2 {
                let lane_ix = lane_index(approach, lane);
                let exited = self.lanes[lane_ix].step(light);
                self.lanes[lane_ix].update_queue_clock(self.time + self.dt);
                for vehicle in exited {
                    self.record_exit(vehicle);
                }
            }
        }

        self.time += self.dt;
    }

    /// What the controller can see right now.
    pub fn observe(&self) -> Observation {
        sensor::observe(self)
    }

    /// Simulated time in seconds.
    pub fn time(&self) -> f64 {
        self.time
    }

    pub fn signal(&self) -> &Signal {
        &self.signal
    }

    pub fn stats(&self) -> &Stats {
        &self.stats
    }

    /// One lane (0 = inner/left, 1 = outer/right) of an approach.
    pub fn lane(&self, approach: Approach, lane: usize) -> &Lane {
        &self.lanes[lane_index(approach, lane)]
    }

    /// Mutable access to one lane, for tests and scenario set-up.
    pub fn lane_mut(&mut self, approach: Approach, lane: usize) -> &mut Lane {
        &mut self.lanes[lane_index(approach, lane)]
    }

    /// A fresh unique vehicle id. Use it when placing vehicles by hand.
    pub fn new_id(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    /// True waiting totals across the whole junction, from the vehicles themselves.
    pub fn true_stats(&self) -> TrueStats {
        let mut out = TrueStats {
            served: self.stats.served,
            ..TrueStats::default()
        };
        let now = self.time;
        for lane in &self.lanes {
            for vehicle in lane.vehicles() {
                if let Some(since) = vehicle.queued_since {
                    out.add_wait(now - since);
                }
            }
            for pending in lane.pending() {
                out.add_wait(now - pending.arrived_at);
            }
        }
        out
    }

    /// Ids of two overlapping vehicles anywhere in the junction, or `None`.
    pub fn find_overlap(&self) -> Option<(u32, u32)> {
        self.lanes.iter().find_map(|lane| lane.find_overlap())
    }

    // ----- private helpers ----------------------------------------------------

    /// Create a vehicle at `approach` with a random type, turn and lane.
    fn arrive(&mut self, approach: Approach) {
        let spec = self.specs[self.rng.weighted_index(&self.spec_weights)];
        let m = self.rng.weighted_index(&self.shares);
        let movement = MOVEMENTS[m];
        // Left turns use the inner lane, right turns the outer lane.
        // Straight vehicles choose either lane.
        let lane = match movement {
            Movement::Left => 0,
            Movement::Right => 1,
            Movement::Straight => {
                if self.rng.next_f64() < 0.5 {
                    0
                } else {
                    1
                }
            }
        };
        // Each driver gets their own deviation, drawn from the seeded generator.
        let driver = spec.imperfection * (2.0 * self.rng.next_f64() - 1.0);
        let id = self.new_id();
        let pending = Pending {
            id,
            spec,
            driver,
            movement,
            exit_x: self.approach_len + self.box_len[m],
            arrived_at: self.time,
        };
        self.lanes[lane_index(approach, lane)].push_pending(pending);
        self.stats.arrivals += 1;
        self.stats.arrivals_by_movement[m] += 1;
    }

    /// The light an approach shows: only the green approach gets green or
    /// amber; everything else is red.
    fn light_for(&self, approach: Approach) -> Light {
        if approach != self.signal.green() {
            return Light::Red;
        }
        match self.signal.phase() {
            Phase::Green => Light::Green,
            Phase::Yellow => Light::Yellow,
            Phase::AllRed => Light::Red,
        }
    }

    fn record_exit(&mut self, vehicle: Vehicle) {
        // The vehicle leaves at the end of this step.
        let travel = self.time + self.dt - vehicle.arrived_at;
        // Free flow is this driver's own desired speed, not the nominal one. A faster
        // driver then has zero delay, not a negative delay.
        let own_speed = vehicle.spec.desired_speed() * (1.0 + vehicle.driver);
        let free_flow = vehicle.exit_x / own_speed;
        self.stats.served += 1;
        self.stats.total_travel_s += travel;
        self.stats.total_free_flow_s += free_flow;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::controller::{Action, FixedTimer};

    /// Controller that never changes the signal.
    struct Hold;
    impl Controller for Hold {
        fn act(&mut self, _: &Observation) -> Action {
            Action::Hold
        }
    }

    #[test]
    fn a_vehicle_arrives_joins_a_lane_and_is_served() {
        let config = Config::default_config();
        let mut junction = Junction::new(&config);
        junction.set_demand([0.0; 4]);
        // Place one car by hand on the North approach (green from the start).
        let id = junction.new_id();
        let car = *config.vehicle.iter().find(|s| s.kind == crate::vehicle::VehicleKind::Car).unwrap();
        junction.lane_mut(Approach::North, 1).push_pending(Pending {
            id,
            spec: car,
            driver: 0.0,
            movement: Movement::Straight,
            exit_x: 125.0,
            arrived_at: 0.0,
        });
        let mut controller = FixedTimer { green_s: 1000.0 };
        for _ in 0..1200 {
            junction.step(&mut controller);
        }
        assert_eq!(junction.stats().served, 1, "the car should have left the junction");
        assert!(junction.find_overlap().is_none());
    }

    #[test]
    fn turning_shares_match_the_config() {
        let config = Config::default_config();
        let mut junction = Junction::new(&config);
        let mut controller = FixedTimer { green_s: 30.0 };
        for _ in 0..36_000 {
            // one hour
            junction.step(&mut controller);
        }
        let stats = junction.stats();
        let total = stats.arrivals as f64;
        let share = |n: u32| n as f64 / total;
        let j = &config.junction;
        let total_share = j.share_left + j.share_straight + j.share_right;
        assert!((share(stats.arrivals_by_movement[0]) - j.share_left / total_share).abs() < 0.03);
        assert!((share(stats.arrivals_by_movement[1]) - j.share_straight / total_share).abs() < 0.03);
        assert!((share(stats.arrivals_by_movement[2]) - j.share_right / total_share).abs() < 0.03);
    }

    #[test]
    fn signal_keeps_cycling_even_if_the_controller_always_holds() {
        // The controller never asks for a change. The safety layer's maximum
        // green must still rotate the signal, so vehicles keep getting served.
        let config = Config::default_config();
        let mut junction = Junction::new(&config);
        let mut hold = Hold;
        for _ in 0..3000 {
            // 300 s
            junction.step(&mut hold);
        }
        assert!(junction.stats().served > 0);
        assert_ne!(junction.signal().green(), Approach::North, "signal should have moved on");
    }
}
