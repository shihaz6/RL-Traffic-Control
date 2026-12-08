"""Live PPO learner for the browser (option B, docs/live_training.md).

The browser runs the simulation (WebAssembly engine) and chooses each approach by
sampling the current policy. For every decision it sends one transition:

    obs, action, logp (log-probability of the action under the policy it used),
    reward (-(true queue-seconds in the decision) * queue_second_reward_scale),
    next_obs (the observation at the next decision), done (end of episode)

This module keeps those transitions, computes advantages with the critic, and runs
PPO updates when `n_steps` transitions have arrived. After each update the new
actor is exported in the policy.json format (docs/interfaces.md), and the version
number goes up. The browser fetches the new policy and keeps learning from it.

The observation is the 14 values of docs/interfaces.md, already scaled by the
browser, so no scaling happens here.
"""

from __future__ import annotations

import json
import math
import threading
import tomllib
from pathlib import Path

import numpy as np
import torch
from torch import nn

from export_policy import ACTION_MAP, OBS_SCALE, _linear_layers  # noqa: E402  (same format, same scales)
from toy_env import OBS_SIZE, SETTINGS_PATH  # noqa: E402

N_ACTIONS = len(ACTION_MAP)
HIDDEN = 64  # the policy size used by the earlier PPO runs (SB3 default)


def load_live_settings(path: Path = SETTINGS_PATH) -> dict:
    with open(path, "rb") as f:
        settings = tomllib.load(f)
    return {"train": settings["train"], "live": settings["live"]}


def build_networks(hidden: int = HIDDEN) -> tuple[nn.Sequential, nn.Sequential]:
    """Actor (14 -> 64 -> 64 -> 4 scores) and critic (14 -> 64 -> 64 -> value), tanh units."""
    actor = nn.Sequential(
        nn.Linear(OBS_SIZE, hidden), nn.Tanh(),
        nn.Linear(hidden, hidden), nn.Tanh(),
        nn.Linear(hidden, N_ACTIONS),
    )
    critic = nn.Sequential(
        nn.Linear(OBS_SIZE, hidden), nn.Tanh(),
        nn.Linear(hidden, hidden), nn.Tanh(),
        nn.Linear(hidden, 1),
    )
    # Same initialisation as Stable-Baselines3: small output scores at the start.
    for net, out_gain in ((actor, 0.01), (critic, 1.0)):
        for module in net:
            if isinstance(module, nn.Linear):
                nn.init.orthogonal_(module.weight, gain=math.sqrt(2))
                nn.init.zeros_(module.bias)
        nn.init.orthogonal_(net[-1].weight, gain=out_gain)
    return actor, critic


def export_actor(actor: nn.Sequential, version: int, source: str) -> dict:
    """policy.json (format v1) for this actor. Same layout as rl/export_policy.py."""
    layers = _linear_layers(actor[:-1])
    last = actor[-1]
    return {
        "version": 1,
        "source": source,
        "policy_version": version,
        "obs_size": OBS_SIZE,
        "obs_scale": dict(OBS_SCALE),
        "action_map": list(ACTION_MAP),
        "layers": layers,
        "output": {
            "weight": last.weight.detach().cpu().numpy().astype(float).tolist(),
            "bias": last.bias.detach().cpu().numpy().astype(float).tolist(),
            "activation": "none",
        },
    }


def validate_transition(t: dict) -> None:
    """Raise ValueError if a transition from the browser is malformed."""
    for key in ("obs", "next_obs"):
        values = t.get(key)
        if not isinstance(values, list) or len(values) != OBS_SIZE:
            raise ValueError(f"{key} must have {OBS_SIZE} numbers")
        if not all(isinstance(x, (int, float)) and math.isfinite(x) for x in values):
            raise ValueError(f"{key} has a value that is not a finite number")
    action = t.get("action")
    if isinstance(action, bool) or not isinstance(action, int) or not 0 <= action < N_ACTIONS:
        raise ValueError(f"action must be 0..{N_ACTIONS - 1}")
    for key in ("logp", "reward"):
        if not isinstance(t.get(key), (int, float)) or not math.isfinite(t[key]):
            raise ValueError(f"{key} must be a finite number")
    if not isinstance(t.get("done"), bool):
        raise ValueError("done must be true or false")


class LiveLearner:
    """Holds the actor and critic, the transition buffer, and runs PPO updates.

    `add` is called by the HTTP server. An update runs in its own thread when the
    buffer holds `n_steps` transitions, so the server keeps answering while it runs.
    """

    def __init__(self, seed: int = 1, settings: dict | None = None, checkpoint_dir: Path | None = None,
                 log=print, resume: bool = False):
        settings = settings or load_live_settings()
        train, live = settings["train"], settings["live"]
        self.n_steps = int(train["n_steps"])
        self.batch_size = int(train["batch_size"])
        self.n_epochs = int(train["n_epochs"])
        self.gamma = float(train["gamma"])
        self.gae_lambda = float(live["gae_lambda"])
        self.clip = float(live["clip_range"])
        self.vf_coef = float(live["vf_coef"])
        self.max_grad_norm = float(live["max_grad_norm"])
        self.max_buffer = int(live["max_buffer"])
        self.checkpoint_dir = checkpoint_dir
        self.log = log

        torch.manual_seed(seed)
        self.rng = np.random.default_rng(seed)
        self.actor, self.critic = build_networks()
        self.optimizer = torch.optim.Adam(
            list(self.actor.parameters()) + list(self.critic.parameters()),
            lr=float(train["learning_rate"]), eps=1e-5,
        )
        self.version = 0
        if resume and checkpoint_dir is not None and (checkpoint_dir / "learner.pt").exists():
            saved = torch.load(checkpoint_dir / "learner.pt", weights_only=False)
            self.actor.load_state_dict(saved["actor"])
            self.critic.load_state_dict(saved["critic"])
            self.optimizer.load_state_dict(saved["optimizer"])
            self.version = int(saved["version"])
            log(f"resumed from {checkpoint_dir / 'learner.pt'} at policy v{self.version}")
        self.policy = export_actor(self.actor, self.version, f"live v{self.version}" if self.version else "random start")

        self.lock = threading.Lock()
        self.buffer: list[dict] = []
        self.updating = False
        self.stats = {"decisions": 0, "episodes": 0, "updates": 0, "dropped": 0,
                      "last_reward": None, "last_loss": None}
        self._update_thread: threading.Thread | None = None

    # ----- input from the browser -------------------------------------------

    def add(self, transitions: list[dict]) -> None:
        for t in transitions:
            validate_transition(t)  # raises before anything is stored
        with self.lock:
            self.buffer.extend(transitions)
            self.stats["decisions"] += len(transitions)
            self.stats["episodes"] += sum(1 for t in transitions if t["done"])
            if len(self.buffer) > self.max_buffer:
                drop = len(self.buffer) - self.max_buffer
                del self.buffer[:drop]
                self.stats["dropped"] += drop
            ready = len(self.buffer) >= self.n_steps and not self.updating
            if ready:
                batch = self.buffer[: self.n_steps]
                del self.buffer[: self.n_steps]
                self.updating = True
        if ready:
            self._update_thread = threading.Thread(target=self._run_update, args=(batch,), daemon=True)
            self._update_thread.start()

    def wait_for_update(self) -> None:
        """Block until a running update has finished (used by the tests)."""
        if self._update_thread is not None:
            self._update_thread.join()

    # ----- learning ----------------------------------------------------------

    def _run_update(self, batch: list[dict]) -> None:
        try:
            loss = self.update(batch)
            with self.lock:
                self.version += 1
                self.policy = export_actor(self.actor, self.version, f"live v{self.version}")
                self.stats["updates"] += 1
                self.stats["last_loss"] = loss
                self.stats["last_reward"] = float(np.mean([t["reward"] for t in batch]))
            self._save()
            self.log(f"update {self.version}: {len(batch)} decisions, mean reward "
                     f"{self.stats['last_reward']:.1f}, loss {loss:.4f}")
        finally:
            with self.lock:
                self.updating = False

    def advantages(self, batch: list[dict]) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """Generalised advantage estimates (GAE) over the batch, in order."""
        obs = torch.tensor([t["obs"] for t in batch], dtype=torch.float32)
        next_obs = torch.tensor([t["next_obs"] for t in batch], dtype=torch.float32)
        rewards = torch.tensor([t["reward"] for t in batch], dtype=torch.float32)
        dones = torch.tensor([t["done"] for t in batch], dtype=torch.float32)
        with torch.no_grad():
            values = self.critic(obs).squeeze(-1)
            next_values = self.critic(next_obs).squeeze(-1)
        adv = torch.zeros_like(rewards)
        last = 0.0
        for i in reversed(range(len(batch))):
            not_done = 1.0 - dones[i]
            delta = rewards[i] + self.gamma * next_values[i] * not_done - values[i]
            last = delta + self.gamma * self.gae_lambda * not_done * last
            adv[i] = last
        returns = adv + values
        return obs, adv, returns

    def update(self, batch: list[dict]) -> float:
        """One PPO update (clipped ratio, value loss) over `n_epochs` passes of the batch."""
        obs, adv, returns = self.advantages(batch)
        actions = torch.tensor([t["action"] for t in batch], dtype=torch.long)
        old_logp = torch.tensor([t["logp"] for t in batch], dtype=torch.float32)
        adv = (adv - adv.mean()) / (adv.std() + 1e-8)
        n = len(batch)
        last_loss = 0.0
        for _ in range(self.n_epochs):
            order = torch.randperm(n, generator=None)
            for start in range(0, n, self.batch_size):
                idx = order[start:start + self.batch_size]
                logits = self.actor(obs[idx])
                logp_all = torch.log_softmax(logits, dim=-1)
                logp = logp_all.gather(1, actions[idx].unsqueeze(1)).squeeze(1)
                ratio = torch.exp(logp - old_logp[idx])
                policy_loss = -torch.min(
                    ratio * adv[idx],
                    torch.clamp(ratio, 1 - self.clip, 1 + self.clip) * adv[idx],
                ).mean()
                value = self.critic(obs[idx]).squeeze(-1)
                value_loss = ((value - returns[idx]) ** 2).mean()
                loss = policy_loss + self.vf_coef * value_loss
                self.optimizer.zero_grad()
                loss.backward()
                # Clip each network on its own. The critic's value loss is large (returns are
                # in the tens or hundreds), and a shared clip would shrink the actor's update
                # to almost nothing.
                nn.utils.clip_grad_norm_(self.actor.parameters(), self.max_grad_norm)
                nn.utils.clip_grad_norm_(self.critic.parameters(), self.max_grad_norm)
                self.optimizer.step()
                last_loss = float(loss.detach())
        return last_loss

    # ----- output ------------------------------------------------------------

    def current_policy(self) -> tuple[int, dict]:
        with self.lock:
            return self.version, self.policy

    def status(self) -> dict:
        with self.lock:
            return {"version": self.version, "buffered": len(self.buffer), "updating": self.updating,
                    **self.stats, "n_steps": self.n_steps}

    def _save(self) -> None:
        if self.checkpoint_dir is None:
            return
        self.checkpoint_dir.mkdir(parents=True, exist_ok=True)
        torch.save({"actor": self.actor.state_dict(), "critic": self.critic.state_dict(),
                    "optimizer": self.optimizer.state_dict(), "version": self.version},
                   self.checkpoint_dir / "learner.pt")
        tmp = self.checkpoint_dir / "policy.json.writing"
        tmp.write_text(json.dumps(self.policy))
        tmp.replace(self.checkpoint_dir / "policy.json")
