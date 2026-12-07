//! Controllers decide when the signal should change.
//!
//! A controller only sees an `Observation` (through the sensor) and returns an
//! `Action`. It cannot break the rules: the signal's safety layer decides what
//! actually happens (see `signal.rs`). A request the safety layer refuses is
//! simply not carried out, and the controller is asked again on the next step.

use crate::sensor::Observation;
use crate::signal::{Approach, Phase};

/// What a controller asks the signal to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Keep the current phase.
    Hold,
    /// Give green to this approach next (after yellow and all-red).
    SwitchTo(Approach),
}

/// Anything that can choose signal actions. Baselines and the RL policy
/// will all implement this trait.
pub trait Controller {
    fn act(&mut self, obs: &Observation) -> Action;
}

/// The simplest controller: every approach gets the same fixed green time, in turn.
pub struct FixedTimer {
    /// Green time per approach, seconds.
    pub green_s: f64,
}

impl Controller for FixedTimer {
    fn act(&mut self, obs: &Observation) -> Action {
        if obs.phase == Phase::Green && obs.time_in_phase >= self.green_s {
            Action::SwitchTo(obs.green.next())
        } else {
            Action::Hold
        }
    }
}

/// Max-Pressure: give green to the approach with the most vehicles waiting.
///
/// The textbook version uses "pressure" = queue upstream minus queue
/// downstream. In this model outbound roads never back up, so the downstream
/// term is always zero and pressure is simply the queue on the approach.
///
/// Ties go to the approach that already has green, so the signal does not
/// switch for no reason. Switches still wait for minimum green, and the
/// safety layer still enforces maximum green and maximum wait.
pub struct MaxPressure;

impl Controller for MaxPressure {
    fn act(&mut self, obs: &Observation) -> Action {
        // Only decide while green. During amber and all-red nothing can change anyway.
        if obs.phase != Phase::Green {
            return Action::Hold;
        }
        let current = obs.green;
        let mut best = current;
        for approach in Approach::ALL {
            if obs.approaches[approach.index()].queue > obs.approaches[best.index()].queue {
                best = approach;
            }
        }
        if best != current {
            Action::SwitchTo(best)
        } else {
            Action::Hold
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sensor::ApproachObs;

    /// An observation in the green phase with the given queues (N, E, S, W).
    fn observation(green: Approach, queues: [usize; 4], time_in_phase: f64) -> Observation {
        let mut approaches = [ApproachObs::default(); 4];
        for (i, q) in queues.iter().enumerate() {
            approaches[i].queue = *q;
        }
        Observation {
            time: 100.0,
            green,
            phase: Phase::Green,
            time_in_phase,
            approaches,
        }
    }

    #[test]
    fn max_pressure_asks_for_the_most_pressured_approach() {
        let mut mp = MaxPressure;
        let obs = observation(Approach::North, [2, 12, 3, 1], 10.0);
        assert_eq!(mp.act(&obs), Action::SwitchTo(Approach::East));
    }

    #[test]
    fn max_pressure_holds_when_the_current_approach_is_the_most_pressured() {
        let mut mp = MaxPressure;
        let obs = observation(Approach::South, [2, 3, 9, 1], 10.0);
        assert_eq!(mp.act(&obs), Action::Hold);
    }

    #[test]
    fn ties_go_to_the_approach_that_already_has_green() {
        let mut mp = MaxPressure;
        let obs = observation(Approach::West, [5, 5, 5, 5], 10.0);
        assert_eq!(mp.act(&obs), Action::Hold);
    }

    #[test]
    fn max_pressure_does_nothing_during_amber_or_all_red() {
        let mut mp = MaxPressure;
        let mut obs = observation(Approach::North, [0, 20, 0, 0], 1.0);
        obs.phase = Phase::Yellow;
        assert_eq!(mp.act(&obs), Action::Hold);
        obs.phase = Phase::AllRed;
        assert_eq!(mp.act(&obs), Action::Hold);
    }
}
