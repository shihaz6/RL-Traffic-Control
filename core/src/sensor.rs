//! The sensor: the only way a controller can see the junction.
//!
//! Values are exact for now. Noise (for example, cameras missing vehicles)
//! can be added in `observe` later without changing any controller.

use crate::junction::Junction;
use crate::lane::STOPPED_SPEED;
use crate::signal::{Approach, Phase};

/// What the sensor reports for one approach.
#[derive(Debug, Clone, Copy, Default)]
pub struct ApproachObs {
    /// Vehicles stopped or nearly stopped on the approach, plus vehicles
    /// waiting outside for room to enter.
    pub queue: usize,
    /// Vehicles currently counted as waiting: queued at some point and not yet
    /// across the stop line, including slow-moving ones and those outside.
    pub waiting: usize,
    /// Vehicles waiting outside the junction for room to enter. These are part of
    /// `queue` and `waiting`, but they are not on the road yet.
    pub outside: usize,
    /// Sum of how long each waiting vehicle has been waiting, seconds.
    pub total_wait_s: f64,
    /// Longest current wait of any waiting vehicle, seconds.
    pub max_wait_s: f64,
    /// Seconds since this approach last had green.
    pub time_since_green_s: f64,
}

/// Everything a controller is allowed to know at one moment.
#[derive(Debug, Clone, Copy)]
pub struct Observation {
    pub time: f64,
    /// The approach that has green (or last had it).
    pub green: Approach,
    pub phase: Phase,
    pub time_in_phase: f64,
    /// One entry per approach, indexed by `Approach::index()`.
    pub approaches: [ApproachObs; 4],
}

/// Read the junction state.
pub fn observe(junction: &Junction) -> Observation {
    let now = junction.time();
    let signal = junction.signal();
    let mut approaches = [ApproachObs::default(); 4];

    for approach in Approach::ALL {
        let mut obs = ApproachObs::default();
        for lane_index in 0..2 {
            let lane = junction.lane(approach, lane_index);
            for vehicle in lane.vehicles() {
                if vehicle.v < STOPPED_SPEED {
                    obs.queue += 1;
                }
                if let Some(since) = vehicle.queued_since {
                    let waited = now - since;
                    obs.waiting += 1;
                    obs.total_wait_s += waited;
                    obs.max_wait_s = obs.max_wait_s.max(waited);
                }
            }
            for pending in lane.pending() {
                let waited = now - pending.arrived_at;
                obs.queue += 1;
                obs.outside += 1;
                obs.waiting += 1;
                obs.total_wait_s += waited;
                obs.max_wait_s = obs.max_wait_s.max(waited);
            }
        }
        obs.time_since_green_s = signal.wait_of(approach);
        approaches[approach.index()] = obs;
    }

    Observation {
        time: now,
        green: signal.green(),
        phase: signal.phase(),
        time_in_phase: signal.time_in_phase(),
        approaches,
    }
}
