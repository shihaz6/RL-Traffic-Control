//! Controllers decide when the signal should change.
//!
//! A controller only sees an `Observation` (through the sensor) and returns an
//! `Action`. It cannot break the rules: the signal's safety layer decides what
//! actually happens (see `signal.rs`).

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
