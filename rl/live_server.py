"""HTTP server for live learning in the browser (docs/live_training.md).

Run from the repository root:
    python rl/live_server.py                       # learns from scratch, port from [live]
    python rl/live_server.py --batch 256           # smaller PPO batches (for trying it out)

Endpoints (JSON; every response allows any origin, so the browser app can call it):
    GET  /policy   {"version": v, "policy": <policy.json>}       the policy to act with
    POST /experience  {"transitions": [...]}                       one or more decisions
                   -> {"version": v, "buffered": n, "updating": bool}
    GET  /status   counts: decisions, episodes, updates, last reward and loss

The learner writes its checkpoint and the current policy.json to --checkpoint-dir
(rl/checkpoints/live/ by default, git-ignored).
"""

from __future__ import annotations

import argparse
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from live_learner import LiveLearner, load_live_settings  # noqa: E402

MAX_BODY = 5_000_000  # bytes; a batch of 200 decisions is a few tens of kilobytes
DEFAULT_CHECKPOINTS = Path(__file__).resolve().parent / "checkpoints" / "live"


def make_handler(learner: LiveLearner):
    class Handler(BaseHTTPRequestHandler):
        server_version = "LiveLearner/1"

        def _send(self, code: int, body: dict) -> None:
            data = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):  # noqa: N802 (name fixed by http.server)
            self._send(204, {})

        def do_GET(self):  # noqa: N802
            if self.path == "/policy":
                version, policy = learner.current_policy()
                self._send(200, {"version": version, "policy": policy})
            elif self.path == "/status":
                self._send(200, learner.status())
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self):  # noqa: N802
            if self.path != "/experience":
                self._send(404, {"error": "not found"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_BODY:
                    raise ValueError("body must be between 1 byte and 5 MB")
                body = json.loads(self.rfile.read(length))
                transitions = body["transitions"]
                if not isinstance(transitions, list):
                    raise ValueError("transitions must be a list")
                learner.add(transitions)
            except (ValueError, KeyError, TypeError, json.JSONDecodeError) as err:
                self._send(400, {"error": str(err)})
                return
            status = learner.status()
            self._send(200, {"version": status["version"], "buffered": status["buffered"],
                             "updating": status["updating"]})

        def log_message(self, format, *args):  # keep the console for the learner's own lines
            return

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--batch", type=int, default=None,
                        help="transitions per PPO update (default: [train] n_steps)")
    parser.add_argument("--checkpoint-dir", type=Path, default=DEFAULT_CHECKPOINTS)
    parser.add_argument("--resume", action="store_true",
                        help="continue from the checkpoint in --checkpoint-dir (default: start fresh)")
    args = parser.parse_args()

    settings = load_live_settings()
    if args.batch is not None:
        settings["train"]["n_steps"] = args.batch
    host = args.host or settings["live"]["host"]
    port = args.port or int(settings["live"]["port"])

    learner = LiveLearner(seed=args.seed, settings=settings, checkpoint_dir=args.checkpoint_dir,
                          resume=args.resume)
    server = ThreadingHTTPServer((host, port), make_handler(learner))
    print(f"Live learner on http://{host}:{port}  (PPO update every {learner.n_steps} decisions)", flush=True)
    print(f"Checkpoints: {args.checkpoint_dir}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("stopped", flush=True)


if __name__ == "__main__":
    main()
