//! WebAssembly bindings for `traffic_core`, used by the browser simulator.
//!
//! Layout:
//! * `SimState` holds one running simulation. It is plain Rust, so the tests
//!   below can run natively with `cargo test`.
//! * `Sim` is the small wrapper JavaScript actually calls. It only converts
//!   types and errors.
//!
//! The simulation state is sent to the page as a JSON string. The page parses
//! it once per frame and draws it.

use serde_json::{json, Value};
use wasm_bindgen::prelude::*;

use traffic_core::config::Config;
use traffic_core::controller::{Action, Controller};
use traffic_core::experiment::ControllerKind;
use traffic_core::junction::Junction;
use traffic_core::sensor::Observation;
use traffic_core::signal::{Approach, Phase};
use traffic_core::vehicle::{Movement, VehicleKind};

/// Controller name for the learned policy. The page chooses the approach at each
/// 5 s decision and passes it in with `request_green`.
pub const RL_ID: &str = "rl";

/// Asks the signal for one approach at every step, or for nothing. This is the same
/// rule as the Python bridge's `decide`: the request is held for the whole decision,
/// and the safety layer still decides whether the switch happens.
pub struct Requested(Option<Approach>);

impl Controller for Requested {
    fn act(&mut self, _: &Observation) -> Action {
        match self.0 {
            Some(approach) => Action::SwitchTo(approach),
            None => Action::Hold,
        }
    }
}

/// One running simulation, with the choices the user made.
pub struct SimState {
    config: Config,
    junction: Junction,
    controller: Box<dyn Controller>,
    controller_kind: ControllerKind,
    /// True when the learned policy is in control (`set_controller("rl")`).
    rl: bool,
    scenario: String,
    scale: f64,
}

impl SimState {
    /// Start a simulation.
    /// * `controller`: "fixed", "max_pressure" or "rl" (the learned policy, which
    ///   starts with no request until `request_green` is called).
    /// * `scenario`: a scenario name from the config, e.g. "normal".
    /// * `scale`: multiplier on the scenario's arrival rates (1.0 = as configured).
    pub fn new(seed: u32, controller: &str, scenario: &str, scale: f64) -> Result<SimState, String> {
        let mut config = Config::default_config();
        config.sim.seed = seed as u64;
        let rl = controller == RL_ID;
        // For "rl" the built-in kind is only a placeholder for the id; the controller is Requested.
        let kind = if rl { ControllerKind::FixedTimer } else { parse_controller(controller)? };
        let rates = scenario_rates(&config, scenario)?;
        let mut junction = Junction::new(&config);
        junction.set_demand(scaled(rates, scale));
        Ok(SimState {
            config,
            junction,
            controller: if rl { Box::new(Requested(None)) } else { kind.build() },
            controller_kind: kind,
            rl,
            scenario: scenario.to_string(),
            scale,
        })
    }

    /// Advance by `steps` simulation steps (0.1 s each by default).
    pub fn step(&mut self, steps: u32) {
        for _ in 0..steps {
            self.junction.step(self.controller.as_mut());
        }
    }

    /// Change the controller. The signal keeps its current phase.
    /// `"rl"` hands control to the learned policy; until the first `request_green`
    /// the signal holds its phase.
    pub fn set_controller(&mut self, name: &str) -> Result<(), String> {
        if name == RL_ID {
            self.rl = true;
            self.controller = Box::new(Requested(None));
            return Ok(());
        }
        let kind = parse_controller(name)?;
        self.controller = kind.build();
        self.controller_kind = kind;
        self.rl = false;
        Ok(())
    }

    /// The learned policy's choice for the next decision: give green to `approach`
    /// (0 = N, 1 = E, 2 = S, 3 = W). Only valid while the RL controller is selected.
    pub fn request_green(&mut self, approach: u32) -> Result<(), String> {
        if !self.rl {
            return Err(format!("the '{RL_ID}' controller is not selected"));
        }
        let chosen = *Approach::ALL
            .get(approach as usize)
            .ok_or_else(|| format!("approach must be 0..=3, got {approach}"))?;
        self.controller = Box::new(Requested(Some(chosen)));
        Ok(())
    }

    /// Change the scenario and/or the rate multiplier. Traffic from now on
    /// follows the new rates; vehicles already on the road stay.
    pub fn set_demand(&mut self, scenario: &str, scale: f64) -> Result<(), String> {
        let rates = scenario_rates(&self.config, scenario)?;
        self.junction.set_demand(scaled(rates, scale));
        self.scenario = scenario.to_string();
        self.scale = scale;
        Ok(())
    }

    /// Start again from an empty junction, keeping the controller and demand.
    pub fn reset(&mut self, seed: u32) -> Result<(), String> {
        let name = controller_id(self.controller_kind);
        let rl = self.rl;
        *self = SimState::new(seed, name, &self.scenario, self.scale)?;
        if rl {
            self.set_controller(RL_ID)?;
        }
        Ok(())
    }

    /// The simulator's own count of waiting vehicles (for the reward), not the sensor's.
    /// Same definition as `true_stats().waiting_vehicles` in the Python bridge.
    pub fn true_waiting(&self) -> u32 {
        self.junction.true_stats().waiting_vehicles as u32
    }

    /// Everything the page needs to draw one frame, as JSON.
    pub fn snapshot_json(&self) -> String {
        let obs = self.junction.observe();
        let now = self.junction.time();
        let approaches: Vec<Value> = Approach::ALL
            .iter()
            .map(|a| {
                let o = &obs.approaches[a.index()];
                json!({
                    "queue": o.queue,
                    "waiting": o.waiting,
                    "outside": o.outside,
                    "max_wait": o.max_wait_s,
                    "total_wait": o.total_wait_s,
                    "since_green": o.time_since_green_s,
                })
            })
            .collect();

        let mut vehicles = Vec::new();
        for approach in Approach::ALL {
            for lane in 0..2 {
                for v in self.junction.lane(approach, lane).vehicles() {
                    vehicles.push(json!({
                        "id": v.id,
                        "approach": approach.index(),
                        "lane": lane,
                        "x": v.x,
                        "y": v.y,
                        "v": v.v,
                        "kind": kind_name(v.spec.kind),
                        "length": v.spec.length,
                        "width": v.spec.width,
                        "movement": movement_name(v.movement),
                        "wait": v.queued_since.map_or(0.0, |since| now - since),
                    }));
                }
            }
        }

        let waiting_total: usize = obs.approaches.iter().map(|a| a.waiting).sum();
        let next_green = self.junction.signal().next_green().index();
        let stats = self.junction.stats();
        json!({
            "time": obs.time,
            "green": obs.green.index(),
            "phase": phase_name(obs.phase),
            "time_in_phase": obs.time_in_phase,
            "next_green": next_green,
            "in_transition": obs.phase != Phase::Green,
            "controller": if self.rl { RL_ID } else { controller_id(self.controller_kind) },
            "scenario": self.scenario,
            "scale": self.scale,
            "approaches": approaches,
            "vehicles": vehicles,
            "stats": {
                "waiting": waiting_total,
                "arrivals": stats.arrivals,
                "served": stats.served,
                "avg_delay": stats.average_delay_s(),
                "avg_travel": stats.average_travel_s(),
            },
        })
        .to_string()
    }
}

/// Settings the page needs before the first frame, as JSON.
pub fn config_json_string() -> String {
    let c = Config::default_config();
    let j = &c.junction;
    json!({
        "approach_length_m": j.approach_length_m,
        "lane_width_m": j.lane_width_m,
        "box_left_m": j.box_left_m,
        "box_straight_m": j.box_straight_m,
        "box_right_m": j.box_right_m,
        "signal": {
            "yellow_s": c.signal.yellow_s,
            "all_red_s": c.signal.all_red_s,
            "min_green_s": c.signal.min_green_s,
            "max_green_s": c.signal.max_green_s,
            "max_wait_s": c.signal.max_wait_s,
        },
        "scenarios": c.scenario.iter().map(|s| json!({
            "name": s.name,
            "rates": s.rates_veh_per_hour,
        })).collect::<Vec<_>>(),
        "controllers": ControllerKind::ALL.iter().map(|k| json!({
            "id": controller_id(*k),
            "name": k.name(),
        })).collect::<Vec<_>>(),
        "vehicles": c.vehicle.iter().map(|v| json!({
            "kind": kind_name(v.kind),
            "length": v.length,
            "width": v.width,
        })).collect::<Vec<_>>(),
    })
    .to_string()
}

// ----- helpers ---------------------------------------------------------------

fn controller_id(kind: ControllerKind) -> &'static str {
    match kind {
        ControllerKind::FixedTimer => "fixed",
        ControllerKind::MaxPressure => "max_pressure",
    }
}

fn parse_controller(name: &str) -> Result<ControllerKind, String> {
    ControllerKind::ALL
        .into_iter()
        .find(|k| controller_id(*k) == name)
        .ok_or_else(|| format!("unknown controller '{name}'"))
}

fn scenario_rates(config: &Config, name: &str) -> Result<[f64; 4], String> {
    config
        .scenario
        .iter()
        .find(|s| s.name == name)
        .map(|s| s.rates_veh_per_hour)
        .ok_or_else(|| format!("unknown scenario '{name}'"))
}

fn scaled(rates: [f64; 4], scale: f64) -> [f64; 4] {
    rates.map(|r| r * scale)
}

fn kind_name(kind: VehicleKind) -> &'static str {
    match kind {
        VehicleKind::Motorcycle => "motorcycle",
        VehicleKind::ThreeWheeler => "three_wheeler",
        VehicleKind::Car => "car",
        VehicleKind::Van => "van",
        VehicleKind::MiniBus => "mini_bus",
        VehicleKind::LargeBus => "large_bus",
        VehicleKind::LightGoods => "light_goods",
        VehicleKind::MediumGoods => "medium_goods",
        VehicleKind::HeavyGoods => "heavy_goods",
    }
}

fn movement_name(m: Movement) -> &'static str {
    match m {
        Movement::Left => "left",
        Movement::Straight => "straight",
        Movement::Right => "right",
    }
}

fn phase_name(p: Phase) -> &'static str {
    match p {
        Phase::Green => "green",
        Phase::Yellow => "yellow",
        Phase::AllRed => "all_red",
    }
}

// ----- the JavaScript-facing wrapper -------------------------------------------

/// A running simulation, as seen from JavaScript.
#[wasm_bindgen]
pub struct Sim {
    state: SimState,
}

#[wasm_bindgen]
impl Sim {
    /// Start a simulation. Errors are returned as strings to JavaScript.
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32, controller: &str, scenario: &str, scale: f64) -> Result<Sim, JsValue> {
        SimState::new(seed, controller, scenario, scale)
            .map(|state| Sim { state })
            .map_err(|e| JsValue::from_str(&e))
    }

    /// Advance by `steps` steps of 0.1 s each.
    pub fn step(&mut self, steps: u32) {
        self.state.step(steps);
    }

    pub fn set_controller(&mut self, name: &str) -> Result<(), JsValue> {
        self.state.set_controller(name).map_err(|e| JsValue::from_str(&e))
    }

    /// The simulator's own count of waiting vehicles, for the reward.
    pub fn true_waiting(&self) -> u32 {
        self.state.true_waiting()
    }

    /// The learned policy's choice for the next decision (0 = N, 1 = E, 2 = S, 3 = W).
    pub fn request_green(&mut self, approach: u32) -> Result<(), JsValue> {
        self.state.request_green(approach).map_err(|e| JsValue::from_str(&e))
    }

    pub fn set_demand(&mut self, scenario: &str, scale: f64) -> Result<(), JsValue> {
        self.state.set_demand(scenario, scale).map_err(|e| JsValue::from_str(&e))
    }

    pub fn reset(&mut self, seed: u32) -> Result<(), JsValue> {
        self.state.reset(seed).map_err(|e| JsValue::from_str(&e))
    }

    /// The current state as JSON.
    pub fn snapshot(&self) -> String {
        self.state.snapshot_json()
    }
}

/// The fixed settings (geometry, scenarios, controllers, vehicles) as JSON.
#[wasm_bindgen]
pub fn config_json() -> String {
    config_json_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(state: &SimState) -> Value {
        serde_json::from_str(&state.snapshot_json()).expect("snapshot must be valid JSON")
    }

    #[test]
    fn snapshot_has_every_field_the_page_needs() {
        let mut state = SimState::new(42, "max_pressure", "normal", 1.0).unwrap();
        state.step(600);
        let v = parsed(&state);
        assert_eq!(v["approaches"].as_array().unwrap().len(), 4);
        assert!(v["time"].as_f64().unwrap() > 59.0);
        assert!(["green", "yellow", "all_red"].contains(&v["phase"].as_str().unwrap()));
        assert_eq!(v["controller"], "max_pressure");
        assert_eq!(v["scenario"], "normal");
        assert!(v["stats"]["arrivals"].as_u64().unwrap() > 0);
        assert!(v["vehicles"].as_array().unwrap().iter().all(|car| car["x"].is_number()));
    }

    #[test]
    fn queue_includes_vehicles_outside_and_the_page_can_see_them() {
        // Heavy demand so that some vehicles wait outside the junction.
        let mut state = SimState::new(3, "fixed", "peak", 1.5).unwrap();
        let mut seen_outside = false;
        for _ in 0..600 {
            state.step(10);
            let v = parsed(&state);
            let on_road = v["vehicles"].as_array().unwrap().len() as u64;
            let mut queue_total = 0u64;
            let mut outside_total = 0u64;
            for a in v["approaches"].as_array().unwrap() {
                queue_total += a["queue"].as_u64().unwrap();
                outside_total += a["outside"].as_u64().unwrap();
                assert!(a["outside"].as_u64().unwrap() <= a["queue"].as_u64().unwrap());
            }
            if outside_total > 0 {
                seen_outside = true;
            }
            // Every queued vehicle is either on the road or outside: the page must
            // be able to account for each of them.
            assert!(queue_total <= on_road + outside_total + 1, "queue {queue_total} road {on_road} outside {outside_total}");
        }
        assert!(seen_outside, "the test needs vehicles waiting outside");
    }

    #[test]
    fn same_seed_gives_the_same_snapshot() {
        let mut a = SimState::new(7, "fixed", "peak", 1.0).unwrap();
        let mut b = SimState::new(7, "fixed", "peak", 1.0).unwrap();
        a.step(3000);
        b.step(3000);
        assert_eq!(a.snapshot_json(), b.snapshot_json());
    }

    #[test]
    fn both_controllers_see_exactly_the_same_traffic() {
        // Compare mode depends on this: the same seed and demand must give the
        // same arrivals, whatever the signal does.
        let mut fixed = SimState::new(3, "fixed", "uneven", 1.0).unwrap();
        let mut mp = SimState::new(3, "max_pressure", "uneven", 1.0).unwrap();
        fixed.step(6000);
        mp.step(6000);
        let a = parsed(&fixed);
        let b = parsed(&mp);
        assert_eq!(a["stats"]["arrivals"], b["stats"]["arrivals"]);
    }

    #[test]
    fn zero_demand_means_no_arrivals() {
        let mut state = SimState::new(1, "fixed", "normal", 0.0).unwrap();
        state.step(3000);
        assert_eq!(parsed(&state)["stats"]["arrivals"], 0);
    }

    #[test]
    fn changing_the_controller_and_demand_takes_effect() {
        let mut state = SimState::new(1, "fixed", "light", 1.0).unwrap();
        state.set_controller("max_pressure").unwrap();
        state.set_demand("peak", 1.0).unwrap();
        state.step(600);
        let v = parsed(&state);
        assert_eq!(v["controller"], "max_pressure");
        assert_eq!(v["scenario"], "peak");
    }

    #[test]
    fn reset_starts_again_with_the_same_settings() {
        let mut state = SimState::new(1, "max_pressure", "normal", 1.5).unwrap();
        state.step(1000);
        state.reset(9).unwrap();
        let v = parsed(&state);
        assert_eq!(v["controller"], "max_pressure");
        assert_eq!(v["scale"], 1.5);
        assert!(v["time"].as_f64().unwrap() < 1e-9);
    }

    #[test]
    fn unknown_names_are_reported_not_panicked() {
        assert!(SimState::new(1, "nope", "normal", 1.0).is_err());
        assert!(SimState::new(1, "fixed", "nope", 1.0).is_err());
    }

    #[test]
    fn rl_controller_gives_green_to_the_requested_approach() {
        let mut state = SimState::new(1, "fixed", "normal", 1.0).unwrap();
        state.set_controller(RL_ID).unwrap();
        assert_eq!(parsed(&state)["controller"], "rl");
        state.request_green(2).unwrap();
        // Minimum green 7 s, then amber 3 s and all-red 2 s: 20 s is plenty.
        state.step(200);
        assert_eq!(parsed(&state)["green"], 2);
        assert_eq!(parsed(&state)["next_green"], 2);
    }

    #[test]
    fn rl_requests_are_refused_unless_the_rl_controller_is_selected() {
        let mut state = SimState::new(1, "fixed", "normal", 1.0).unwrap();
        assert!(state.request_green(1).is_err());
        state.set_controller(RL_ID).unwrap();
        assert!(state.request_green(4).is_err());
        assert!(state.request_green(3).is_ok());
    }

    #[test]
    fn rl_selection_survives_a_reset_and_snapshot_reports_transition() {
        let mut state = SimState::new(1, "fixed", "normal", 1.0).unwrap();
        state.set_controller(RL_ID).unwrap();
        state.request_green(1).unwrap();
        state.reset(5).unwrap();
        assert_eq!(parsed(&state)["controller"], "rl");
        state.request_green(1).unwrap();
        state.step(600);
        let v = parsed(&state);
        assert_eq!(v["in_transition"], v["phase"] != "green");
        assert!(v["next_green"].as_u64().unwrap() < 4);
    }

    #[test]
    fn a_simulation_can_start_with_the_rl_controller() {
        // The page creates its simulations with the chosen controller, so "rl" must be accepted here.
        let mut state = SimState::new(2, RL_ID, "peak", 1.0).unwrap();
        assert_eq!(parsed(&state)["controller"], "rl");
        state.request_green(1).unwrap();
        state.step(100);
        assert_eq!(parsed(&state)["controller"], "rl");
    }

    #[test]
    fn true_waiting_counts_the_vehicles_the_snapshot_reports_as_waiting() {
        let mut state = SimState::new(3, "fixed", "peak", 1.5).unwrap();
        let mut seen = false;
        for _ in 0..600 {
            state.step(10);
            let snapshot_waiting = parsed(&state)["stats"]["waiting"].as_u64().unwrap() as u32;
            assert_eq!(state.true_waiting(), snapshot_waiting);
            seen |= snapshot_waiting > 0;
        }
        assert!(seen, "the test needs vehicles waiting");
    }

    #[test]
    fn config_json_lists_scenarios_and_controllers() {
        let v: Value = serde_json::from_str(&config_json_string()).unwrap();
        assert_eq!(v["scenarios"].as_array().unwrap().len(), 4);
        assert_eq!(v["controllers"].as_array().unwrap().len(), 2);
        assert_eq!(v["vehicles"].as_array().unwrap().len(), 9);
    }
}
