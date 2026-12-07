//! Python bridge: the Rust junction simulator, seen from Python as `Simulator`.
//!
//! The bridge returns raw values. The RL-specific scaling (for example, dividing
//! queues by 50) happens in Python, in rl/traffic_env.py, so the RL settings stay
//! in rl/settings.toml.
//!
//! Each decision applies one action through the Rust signal, which holds the
//! safety layer (minimum green, maximum green, maximum wait, amber, all-red),
//! and then runs one decision interval of simulated time.

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::PyDict;

use traffic_core::config::Config;
use traffic_core::controller::{Action, Controller};
use traffic_core::experiment::{self, ControllerKind, EpisodeAccumulator, EpisodeSummary};
use traffic_core::junction::Junction;
use traffic_core::sensor::Observation;
use traffic_core::signal::{Approach, Phase};

/// Length of one agent decision, simulated seconds. Fixed by docs/interfaces.md.
const DECISION_S: f64 = 5.0;

/// Asks the signal for one approach, every step. The signal still decides whether
/// the request is allowed (the safety layer).
struct Hold(Approach);

impl Controller for Hold {
    fn act(&mut self, _: &Observation) -> Action {
        Action::SwitchTo(self.0)
    }
}

fn phase_name(phase: Phase) -> &'static str {
    match phase {
        Phase::Green => "green",
        Phase::Yellow => "yellow",
        Phase::AllRed => "all_red",
    }
}

/// One simulated episode, driven from Python: `reset`, then `decide` once per
/// decision. `summary()` gives the episode summary at any point.
#[pyclass]
pub struct Simulator {
    /// Simulation step, seconds (from config/default.toml, `[sim] dt`).
    dt: f64,
    /// Simulation steps per decision.
    substeps: usize,
    junction: Option<Junction>,
    /// Per-step numbers for the episode summary, recorded at every simulation step.
    acc: EpisodeAccumulator,
}

#[pymethods]
impl Simulator {
    #[new]
    fn new() -> PyResult<Self> {
        let config = Config::default_config();
        let substeps = (DECISION_S / config.sim.dt).round() as usize;
        Ok(Simulator {
            dt: config.sim.dt,
            substeps,
            junction: None,
            acc: EpisodeAccumulator::new(),
        })
    }

    /// The episode summary so far: `avg_delay_s`, `avg_queue`, `worst_wait_s`,
    /// `served`, `arrived`. Same definitions as the results table (see
    /// `traffic_core::experiment::EpisodeSummary`). Call after `reset()`.
    fn summary<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
        let junction = self
            .junction
            .as_ref()
            .ok_or_else(|| PyValueError::new_err("call reset() first"))?;
        summary_dict(py, &self.acc.summary(junction))
    }

    /// Start a new episode from the named scenario, with arrival rates multiplied by
    /// `demand_scale`. The same arguments always give the same episode.
    /// Returns the state before any decision.
    fn reset<'py>(
        &mut self,
        py: Python<'py>,
        scenario: &str,
        seed: u64,
        demand_scale: f64,
    ) -> PyResult<Bound<'py, PyDict>> {
        let mut config = Config::default_config();
        let rates = config
            .scenario
            .iter()
            .find(|s| s.name == scenario)
            .map(|s| s.rates_veh_per_hour)
            .ok_or_else(|| PyValueError::new_err(format!("unknown scenario '{scenario}'")))?;
        if !(demand_scale.is_finite() && demand_scale > 0.0) {
            return Err(PyValueError::new_err("demand_scale must be a positive number"));
        }
        config.sim.seed = seed;
        let mut junction = Junction::new(&config);
        junction.set_demand(rates.map(|r| r * demand_scale));
        self.junction = Some(junction);
        self.acc = EpisodeAccumulator::new();
        state_dict(py, self.junction.as_ref().unwrap(), false, 0.0)
    }

    /// Apply the action (0 = N, 1 = E, 2 = S, 3 = W) and run one decision interval
    /// of 5 simulated seconds. Returns the state, the switch flag, and true
    /// statistics for the interval.
    fn decide<'py>(&mut self, py: Python<'py>, action: i64) -> PyResult<Bound<'py, PyDict>> {
        if !(0..4).contains(&action) {
            return Err(PyValueError::new_err(format!("action must be 0..=3, got {action}")));
        }
        let approach = Approach::ALL[action as usize];
        let dt = self.dt;
        let substeps = self.substeps;
        let acc = &mut self.acc;
        let junction = self
            .junction
            .as_mut()
            .ok_or_else(|| PyValueError::new_err("call reset() before decide()"))?;

        let mut controller = Hold(approach);
        let mut switched = false;
        let mut queue_seconds = 0.0;
        for _ in 0..substeps {
            let before = junction.signal().phase();
            junction.step(&mut controller);
            acc.record(junction);
            let after = junction.signal().phase();
            if before == Phase::Green && after == Phase::Yellow {
                switched = true;
            }
            // True queue-seconds: every waiting vehicle, counted at every step.
            queue_seconds += junction.true_stats().waiting_vehicles as f64 * dt;
        }
        state_dict(py, junction, switched, queue_seconds)
    }

    /// The current state, without advancing time.
    fn state<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
        let junction = self
            .junction
            .as_ref()
            .ok_or_else(|| PyValueError::new_err("call reset() first"))?;
        state_dict(py, junction, false, 0.0)
    }
}

/// Build the dict Python sees. Sensor values are what the policy may use. The
/// `true` entry is the simulator's own state, for rewards and results.
fn state_dict<'py>(
    py: Python<'py>,
    junction: &Junction,
    switched: bool,
    queue_seconds: f64,
) -> PyResult<Bound<'py, PyDict>> {
    let obs = junction.observe();
    let signal = junction.signal();
    let truth = junction.true_stats();

    let queue: Vec<usize> = obs.approaches.iter().map(|a| a.queue).collect();
    let max_wait: Vec<f64> = obs.approaches.iter().map(|a| a.max_wait_s).collect();

    let true_dict = PyDict::new(py);
    true_dict.set_item("waiting_vehicles", truth.waiting_vehicles)?;
    true_dict.set_item("waiting_seconds", truth.waiting_seconds)?;
    true_dict.set_item("longest_wait_s", truth.longest_wait_s)?;
    true_dict.set_item("served", truth.served)?;
    true_dict.set_item("queue_seconds", queue_seconds)?;

    let dict = PyDict::new(py);
    dict.set_item("time", junction.time())?;
    dict.set_item("queue", queue)?;
    dict.set_item("max_wait_s", max_wait)?;
    dict.set_item("next_green", signal.next_green().index())?;
    dict.set_item("green", signal.green().index())?;
    dict.set_item("phase", phase_name(signal.phase()))?;
    dict.set_item("in_transition", signal.phase() != Phase::Green)?;
    dict.set_item("time_in_phase", signal.time_in_phase())?;
    dict.set_item("switched", switched)?;
    dict.set_item("true", true_dict)?;
    Ok(dict)
}

/// The episode summary as a dict. Fields are documented in
/// `traffic_core::experiment::EpisodeSummary` and in docs/interfaces.md.
fn summary_dict<'py>(py: Python<'py>, s: &EpisodeSummary) -> PyResult<Bound<'py, PyDict>> {
    let dict = PyDict::new(py);
    dict.set_item("avg_delay_s", s.avg_delay_s)?;
    dict.set_item("avg_queue", s.avg_queue)?;
    dict.set_item("worst_wait_s", s.worst_wait_s)?;
    dict.set_item("served", s.served)?;
    dict.set_item("arrived", s.arrived)?;
    Ok(dict)
}

/// Run a whole hour with a named controller ("fixed" or "max_pressure") on a named
/// scenario, with the same code as the results table. Returns the episode summary.
#[pyfunction]
#[pyo3(signature = (controller, scenario, seed, demand_scale = 1.0))]
fn run_episode<'py>(
    py: Python<'py>,
    controller: &str,
    scenario: &str,
    seed: u64,
    demand_scale: f64,
) -> PyResult<Bound<'py, PyDict>> {
    let kind = ControllerKind::from_id(controller).ok_or_else(|| {
        PyValueError::new_err(format!("unknown controller '{controller}' (use 'fixed' or 'max_pressure')"))
    })?;
    if !(demand_scale.is_finite() && demand_scale > 0.0) {
        return Err(PyValueError::new_err("demand_scale must be a positive number"));
    }
    let config = Config::default_config();
    let rates = config
        .scenario
        .iter()
        .find(|s| s.name == scenario)
        .map(|s| s.rates_veh_per_hour)
        .ok_or_else(|| PyValueError::new_err(format!("unknown scenario '{scenario}'")))?;
    let summary = experiment::run_episode(&config, kind, rates.map(|r| r * demand_scale), seed);
    summary_dict(py, &summary)
}

/// Version of the observation the policy sees (14 values, docs/interfaces.md).
/// Changing the observation means a new version, and retraining.
const OBSERVATION_CONTRACT: &str = "14-value-v1";

/// What engine this module is: the git commit it was built from, whether the tree
/// had uncommitted changes, a SHA-256 of config/default.toml, and the observation
/// contract. Store this with every result file. Filled in by build.rs.
#[pyfunction]
fn engine_info<'py>(py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
    let dict = PyDict::new(py);
    dict.set_item("git_commit", env!("TRAFFIC_PY_GIT_COMMIT"))?;
    dict.set_item("git_dirty", env!("TRAFFIC_PY_GIT_DIRTY") == "true")?;
    dict.set_item("config_sha256", env!("TRAFFIC_PY_CONFIG_SHA256"))?;
    dict.set_item("observation_contract", OBSERVATION_CONTRACT)?;
    dict.set_item("package_version", env!("CARGO_PKG_VERSION"))?;
    dict.set_item("decision_s", DECISION_S)?;
    Ok(dict)
}

#[pymodule]
fn traffic_py(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<Simulator>()?;
    m.add_function(wrap_pyfunction!(run_episode, m)?)?;
    m.add_function(wrap_pyfunction!(engine_info, m)?)?;
    m.add("DECISION_S", DECISION_S)?;
    Ok(())
}
