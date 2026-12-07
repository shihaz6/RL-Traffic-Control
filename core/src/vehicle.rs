//! Vehicle types, their settings, the car-following rule (IDM) and the
//! sideways "footprint" that lets motorcycles squeeze past slow traffic.

use serde::Deserialize;

/// The nine vehicle types used in Sri Lankan traffic.
/// `serde(rename_all)` lets the TOML file write them as "three_wheeler" etc.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VehicleKind {
    Motorcycle,
    ThreeWheeler,
    Car,
    Van,
    MiniBus,
    LargeBus,
    LightGoods,
    MediumGoods,
    HeavyGoods,
}

/// Which way a vehicle goes through the junction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Movement {
    Left,
    Straight,
    Right,
}

/// The fixed settings of one vehicle type (read from config/default.toml).
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct VehicleSpec {
    pub kind: VehicleKind,
    /// Maximum comfortable acceleration, m/s^2.
    pub accel: f64,
    /// Comfortable braking, m/s^2 (positive number).
    pub decel: f64,
    /// Length of the vehicle, metres.
    pub length: f64,
    /// Smallest gap to keep when stopped, metres (IDM's s0).
    pub min_gap: f64,
    /// Top speed, km/h.
    pub max_speed_kmh: f64,
    /// Whether this type may squeeze past slower traffic through gaps.
    pub filters: bool,
    /// PLACEHOLDER: width in metres. Sets the sideways footprint.
    pub width: f64,
    /// PLACEHOLDER: desired time gap to the car in front, seconds (IDM's T).
    pub time_headway: f64,
    /// PLACEHOLDER: how much individual drivers vary. A driver's personal
    /// deviation is drawn from [-imperfection, +imperfection] when they arrive.
    pub imperfection: f64,
}

impl VehicleSpec {
    /// Top speed in metres per second (the "desired speed" v0 in IDM).
    /// Speeds in the engine are always m/s; km/h is only for the config file.
    pub fn desired_speed(&self) -> f64 {
        self.max_speed_kmh / 3.6
    }
}

/// One vehicle on the road right now.
#[derive(Debug, Clone, Copy)]
pub struct Vehicle {
    pub id: u32,
    pub spec: VehicleSpec,
    pub movement: Movement,
    /// This driver's personal deviation, in [-imperfection, +imperfection].
    /// Positive = more aggressive: faster and closer to the car in front.
    pub driver: f64,
    /// Position of the FRONT bumper, metres from the start of the approach.
    pub x: f64,
    /// Sideways offset from the lane centre, metres (positive = left).
    pub y: f64,
    /// Speed, metres per second.
    pub v: f64,
    /// Position at which the vehicle has finished its route and leaves.
    pub exit_x: f64,
    /// Simulation time when the vehicle arrived at the approach.
    pub arrived_at: f64,
    /// When this vehicle first became queued: stopped or nearly stopped on the
    /// approach, short of the stop line. `None` if it has not been queued, or
    /// has already crossed the stop line. The wait runs from this time until the
    /// vehicle crosses the stop line, and is not reset if it creeps forward.
    pub queued_since: Option<f64>,
}

impl Vehicle {
    /// Position of the REAR bumper. The body covers [rear, x].
    pub fn rear(&self) -> f64 {
        self.x - self.spec.length
    }

    /// True if this vehicle and `other` sit side by side (their sideways
    /// footprints overlap). Only vehicles side by side can block each other.
    pub fn side_by_side_with(&self, other: &Vehicle) -> bool {
        lateral_overlap(self.y, self.spec.width, other.y, other.spec.width)
    }
}

/// True if two sideways footprints (centre `y`, width `w`) overlap.
pub fn lateral_overlap(y1: f64, w1: f64, y2: f64, w2: f64) -> bool {
    (y1 - y2).abs() < (w1 + w2) / 2.0
}

/// IDM acceleration in m/s^2.
///
/// * `driver`: this driver's personal deviation. It changes the driver's
///   desired speed by `+driver` (as a fraction) and the time gap they keep by
///   `-driver`, so an aggressive driver goes faster and follows closer.
/// * `v`: this vehicle's speed.
/// * `leader`: `None` if the road ahead is empty. Otherwise
///   `Some((gap, leader_speed))` where `gap` is the empty space in metres
///   between this vehicle's front bumper and the leader's rear bumper.
///   A stop line counts as a leader with speed 0.
///
/// Positive result = speed up. Negative = brake.
pub fn idm_accel(spec: &VehicleSpec, driver: f64, v: f64, leader: Option<(f64, f64)>) -> f64 {
    let v0 = spec.desired_speed() * (1.0 + driver);
    let t = spec.time_headway * (1.0 - driver);
    let a = spec.accel;
    let b = spec.decel;

    // Term 1: how far below the desired speed are we? Near 0 at desired speed.
    let free_road = 1.0 - (v / v0).powi(4);

    match leader {
        None => a * free_road,
        Some((gap, leader_speed)) => {
            // Never divide by zero or a negative gap; a tiny floor is enough.
            let gap = gap.max(0.01);
            // How fast we are closing in on the leader (positive = closing).
            let closing_speed = v - leader_speed;
            // The gap we would like to keep at this speed.
            let desired_gap =
                spec.min_gap + (v * t + v * closing_speed / (2.0 * (a * b).sqrt())).max(0.0);
            // Term 2: brake more the closer we are to the desired gap.
            a * (free_road - (desired_gap / gap).powi(2))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;

    /// The car preset from the default config.
    fn car() -> VehicleSpec {
        Config::default_config()
            .vehicle
            .into_iter()
            .find(|s| s.kind == VehicleKind::Car)
            .unwrap()
    }

    #[test]
    fn free_road_accelerates_at_full_rate_from_standstill() {
        let spec = car();
        let a = idm_accel(&spec, 0.0, 0.0, None);
        assert!((a - spec.accel).abs() < 1e-9);
    }

    #[test]
    fn no_acceleration_at_top_speed_on_free_road() {
        let spec = car();
        let a = idm_accel(&spec, 0.0, spec.desired_speed(), None);
        assert!(a.abs() < 1e-9);
    }

    #[test]
    fn brakes_hard_when_too_close_to_a_stopped_leader() {
        let spec = car();
        let a = idm_accel(&spec, 0.0, 15.0, Some((2.0, 0.0)));
        assert!(a < 0.0, "expected braking, got {a}");
    }

    #[test]
    fn accelerates_when_leader_is_far_and_same_speed() {
        let spec = car();
        let a = idm_accel(&spec, 0.0, 5.0, Some((300.0, 5.0)));
        assert!(a > 0.0, "expected to speed up, got {a}");
    }

    #[test]
    fn desired_speed_converts_km_h_to_m_s() {
        let spec = car();
        assert!((spec.desired_speed() - 55.0 / 3.6).abs() < 1e-9);
    }

    #[test]
    fn aggressive_driver_wants_a_higher_speed_than_a_cautious_one() {
        let spec = car();
        // At nominal speed, an aggressive driver still accelerates; a cautious one does not.
        let aggressive = idm_accel(&spec, 0.1, spec.desired_speed(), None);
        let cautious = idm_accel(&spec, -0.1, spec.desired_speed(), None);
        assert!(aggressive > 0.0 && cautious < 0.0, "{aggressive} vs {cautious}");
    }

    #[test]
    fn side_by_side_needs_overlapping_footprints() {
        // Two cars (1.8 m wide) one lane apart do not touch; half a lane does.
        assert!(!lateral_overlap(0.0, 1.8, 3.5, 1.8));
        assert!(lateral_overlap(0.0, 1.8, 1.0, 1.8));
    }
}
