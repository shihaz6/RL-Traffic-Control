//! The traffic signal, with its safety layer built in.
//!
//! One approach has green at a time. Between two greens there is a yellow
//! (amber) period and an all-red period, so the junction is clear.
//!
//! The SAFETY LAYER sits in `Signal::step`. A controller can only ask for a
//! switch; the signal decides whether that is allowed:
//! * minimum green: no switch before `min_green_s`
//! * maximum green: a switch is forced after `max_green_s`
//! * maximum wait: an approach waiting `max_wait_s` is served next, even if
//!   the controller asks for something else
//! * fixed yellow and all-red durations

use crate::config::SignalConfig;
use crate::controller::Action;

/// The four approaches to the junction, in the order the signal cycles through them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Approach {
    North,
    East,
    South,
    West,
}

impl Approach {
    /// All four approaches, in index order.
    pub const ALL: [Approach; 4] = [Approach::North, Approach::East, Approach::South, Approach::West];

    /// Position in `ALL` (0 to 3). Handy for arrays indexed by approach.
    pub fn index(self) -> usize {
        self as usize
    }

    /// The next approach in the cycle (North -> East -> South -> West -> North).
    pub fn next(self) -> Approach {
        Approach::ALL[(self.index() + 1) % 4]
    }
}

/// What the signal is doing right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    /// One approach has green.
    Green,
    /// The green approach has amber; vehicles that can stop comfortably do.
    Yellow,
    /// Everything is red while the junction clears.
    AllRed,
}

/// Tolerance for floating-point time comparisons (so 30 steps of 0.1 s count as 3.0 s).
const EPS: f64 = 1e-9;

pub struct Signal {
    cfg: SignalConfig,
    time: f64,
    /// The approach that currently has (or last had) green.
    green: Approach,
    phase: Phase,
    time_in_phase: f64,
    /// The approach that gets green after yellow and all-red.
    next_green: Approach,
    /// When each approach last stopped having green (0 at the start).
    green_ended_at: [f64; 4],
}

impl Signal {
    /// A new signal: North starts with green.
    pub fn new(cfg: SignalConfig) -> Signal {
        Signal {
            cfg,
            time: 0.0,
            green: Approach::North,
            phase: Phase::Green,
            time_in_phase: 0.0,
            next_green: Approach::East,
            green_ended_at: [0.0; 4],
        }
    }

    pub fn green(&self) -> Approach {
        self.green
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    /// The approach that gets green after amber and all-red. During a green it
    /// equals `green()`. During amber and all-red it is the approach that has
    /// just been given green.
    pub fn next_green(&self) -> Approach {
        self.next_green
    }

    pub fn time_in_phase(&self) -> f64 {
        self.time_in_phase
    }

    pub fn time(&self) -> f64 {
        self.time
    }

    /// Seconds since this approach last had green. 0 while it is green.
    pub fn wait_of(&self, approach: Approach) -> f64 {
        if approach == self.green && self.phase == Phase::Green {
            0.0
        } else {
            self.time - self.green_ended_at[approach.index()]
        }
    }

    /// Advance the signal by `dt` seconds. `action` is the controller's request.
    pub fn step(&mut self, dt: f64, action: Action) {
        self.time += dt;
        self.time_in_phase += dt;
        match self.phase {
            Phase::Green => self.step_green(action),
            Phase::Yellow => {
                if self.time_in_phase >= self.cfg.yellow_s - EPS {
                    self.phase = Phase::AllRed;
                    self.time_in_phase = 0.0;
                }
            }
            Phase::AllRed => {
                if self.time_in_phase >= self.cfg.all_red_s - EPS {
                    self.green = self.next_green;
                    self.phase = Phase::Green;
                    self.time_in_phase = 0.0;
                }
            }
        }
    }

    /// Decide whether the green should end now, and to which approach.
    fn step_green(&mut self, action: Action) {
        // SAFETY: minimum green. Nothing else matters until it has passed.
        if self.time_in_phase < self.cfg.min_green_s - EPS {
            return;
        }

        let (starved, starved_wait) = self.most_starved();
        // SAFETY: maximum wait. A starved approach is served next.
        let forced_by_wait = starved_wait >= self.cfg.max_wait_s - EPS;
        // SAFETY: maximum green. The green cannot last longer.
        let forced_by_time = self.time_in_phase >= self.cfg.max_green_s - EPS;
        // The controller's request, ignored if it asks for the current green.
        let requested = match action {
            Action::SwitchTo(a) if a != self.green => Some(a),
            _ => None,
        };

        let next = if forced_by_wait {
            Some(starved)
        } else if let Some(a) = requested {
            Some(a)
        } else if forced_by_time {
            Some(starved)
        } else {
            None
        };

        if let Some(next) = next {
            self.green_ended_at[self.green.index()] = self.time;
            self.next_green = next;
            self.phase = Phase::Yellow;
            self.time_in_phase = 0.0;
        }
    }

    /// The non-green approach that has been waiting longest, and for how long.
    fn most_starved(&self) -> (Approach, f64) {
        let mut best = (Approach::North, f64::NEG_INFINITY);
        for approach in Approach::ALL {
            if approach == self.green {
                continue;
            }
            let wait = self.time - self.green_ended_at[approach.index()];
            if wait > best.1 {
                best = (approach, wait);
            }
        }
        best
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;

    const DT: f64 = 0.1;

    fn signal() -> Signal {
        Signal::new(Config::default_config().signal)
    }

    /// Step until the phase leaves Green. Returns the time it happened.
    fn step_until_not_green(sig: &mut Signal, action: Action) -> f64 {
        for _ in 0..10_000 {
            sig.step(DT, action);
            if sig.phase() != Phase::Green {
                return sig.time();
            }
        }
        panic!("green never ended");
    }

    #[test]
    fn switch_request_is_ignored_during_minimum_green() {
        let mut sig = signal();
        let t = step_until_not_green(&mut sig, Action::SwitchTo(Approach::East));
        assert!((t - 7.0).abs() < 1e-6, "green ended at {t}, expected min green 7 s");
    }

    #[test]
    fn yellow_and_all_red_have_their_fixed_lengths() {
        let mut sig = signal();
        step_until_not_green(&mut sig, Action::SwitchTo(Approach::East));
        assert_eq!(sig.phase(), Phase::Yellow);

        // Count the steps taken while in each phase.
        let mut yellow_steps = 0;
        while sig.phase() == Phase::Yellow {
            sig.step(DT, Action::Hold);
            yellow_steps += 1;
        }
        assert_eq!(yellow_steps, 30, "3.0 s yellow");

        let mut red_steps = 0;
        while sig.phase() == Phase::AllRed {
            sig.step(DT, Action::Hold);
            red_steps += 1;
        }
        assert_eq!(red_steps, 20, "2.0 s all red");
        assert_eq!(sig.green(), Approach::East, "East gets green after the clearance");
    }

    #[test]
    fn maximum_green_forces_a_switch_even_if_controller_holds() {
        let mut sig = signal();
        let t = step_until_not_green(&mut sig, Action::Hold);
        assert!(t <= 60.0 + DT + 1e-6, "green lasted {t} s, max is 60 s");
        assert!(t >= 60.0 - 1e-6, "switched too early: {t} s");
    }

    #[test]
    fn stubborn_controller_cannot_starve_other_approaches() {
        // This controller asks for North forever. The safety layer must still
        // give every approach a green.
        let mut sig = signal();
        let mut greens = [0u32; 4];
        let mut last_green = Approach::North;
        for _ in 0..12_000 {
            // 1200 s
            sig.step(DT, Action::SwitchTo(Approach::North));
            if sig.phase() == Phase::Green && sig.green() != last_green {
                greens[sig.green().index()] += 1;
                last_green = sig.green();
            }
        }
        assert!(greens.iter().all(|&n| n >= 3), "greens per approach: {greens:?}");
    }
}
