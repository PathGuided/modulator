"""Hermes hook transport. The adjacent Node bridge owns all Modulator state and policy."""

import atexit
import json
import logging
import os
from pathlib import Path
import subprocess
import threading


_LOG = logging.getLogger(__name__)
_BRIDGE = Path(__file__).resolve().with_name("bridge.mjs")
_CHILD_ENV = {
    "MODULATOR_MODEL_PROFILES", "MODULATOR_PROFILE_CONTEXT",
    "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR",
    "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "LOCALAPPDATA", "APPDATA",
}
_CHILD_ENV.update(
    prefix + key
    for prefix in ("MODULATOR_", "HERMES_MODULATOR_")
    for key in ("MODE", "ROLE", "STACK", "OPINIONS", "DISABLE_RULES", "STATE_DIR")
)


class _Bridge:
    """Serialize request/reply pairs across Hermes' concurrent tool callbacks."""

    def __init__(self):
        self.lock = threading.Lock()
        self.process = None

    def _stop(self):
        proc, self.process = self.process, None
        if proc is not None:
            with proc:
                proc.kill()

    def close(self):
        with self.lock:
            self._stop()
            atexit.unregister(self.close)

    def request(self, payload):
        # Encode first: a value that JSON cannot hold must not end the other sessions' process.
        line = json.dumps(payload, allow_nan=False).encode() + b"\n"
        with self.lock:
            if self.process is None:
                if payload["event"] in ("end", "compact"):
                    return {}
                self.process = subprocess.Popen(
                    ["node", str(_BRIDGE)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    env={k: os.environ[k] for k in _CHILD_ENV if k in os.environ},
                )
            proc = self.process
            # Bound writes as well as reads. Hermes abandons timed-out hook workers.
            timeout = threading.Timer(10, proc.kill)
            timeout.daemon = True
            timeout.start()
            try:
                proc.stdin.write(line)
                proc.stdin.flush()
                reply = json.loads(proc.stdout.readline())
                if not isinstance(reply, dict):
                    raise ValueError("Invalid Modulator reply")
                return reply
            except (OSError, ValueError, TypeError):
                self._stop()
                raise
            finally:
                timeout.cancel()


def _workspace(ctx):
    # A gateway can run several sessions, none based in its process cwd.
    try:
        from terminal_backends.terminal_scope import terminal_env
    except ImportError:
        terminal_env = os.environ.get
    if terminal_env("TERMINAL_ENV", "local") != "local":
        return None
    raw = ctx.session_cwd() if hasattr(ctx, "session_cwd") else terminal_env("TERMINAL_CWD")
    if raw:
        path = Path(raw).expanduser()
        if path.is_absolute() and path.is_dir():
            return str(path)
    return None


def register(ctx):
    mode = os.getenv("HERMES_MODULATOR_MODE", os.getenv("MODULATOR_MODE", "active")).strip().lower()
    if mode == "off":
        return
    bridge = _Bridge()
    atexit.register(bridge.close)
    if hasattr(ctx, "on_unload"):
        ctx.on_unload(bridge.close)

    def send(event, session_id, **fields):
        if not session_id:
            return {}
        if event not in ("end", "compact"):
            try:
                cwd = _workspace(ctx)
            except (OSError, ValueError, RuntimeError):
                return {}
            if not cwd:
                return {}
            fields["cwd"] = cwd
        try:
            reply = bridge.request({"event": event, "session_id": session_id, **fields})
        except (OSError, ValueError, TypeError):
            # Do not log prompts, tool arguments, results or exception details.
            message = ("Modulator bridge unavailable. Check that Node.js 22.19 or later is on PATH, "
                       "or start Hermes with HERMES_MODULATOR_MODE=off to work without Modulator.")
            _LOG.warning(message)
            return {"block": mode != "silent", "message": message} if event == "tool_call" else {}
        if reply.get("warning"):
            _LOG.warning("%s", reply["warning"])
        return reply

    def start(session_id=None, model="", **_):
        reply = send("start", session_id, model=model)
        if reply.get("message"):
            return {"context": reply["message"]}

    def tool_call(session_id=None, tool_name="", args=None, tool_call_id="", **_):
        reply = send("tool_call", session_id, tool_name=tool_name, args=args or {}, tool_call_id=tool_call_id)
        if reply.get("block"):
            return {"action": "block", "message": reply.get("message") or "Blocked by Modulator."}

    def tool_result(session_id=None, tool_name="", args=None, tool_call_id="", result="", status="ok", **_):
        if not isinstance(result, str):
            return None
        reply = send("tool_result", session_id, tool_name=tool_name, args=args or {},
                     tool_call_id=tool_call_id, result=result, status=status)
        return reply.get("result")

    def finish(session_id=None, model="", **_):
        reply = send("finish", session_id, model=model)
        if reply.get("block") and reply.get("message"):
            return {"action": "continue", "message": reply["message"]}

    def end(session_id=None, **_):
        send("end", session_id)

    def reset(old_session_id=None, **_):
        # Reset names the new session. The classic CLI finalizes the old one separately.
        send("end", old_session_id)

    def subagent_stop(child_session_id=None, **_):
        # Hermes does not finalize the sessions of its subagents.
        send("end", child_session_id)

    def compact(session_id=None, old_session_id="", kind="", **_):
        send("compact", session_id, old_session_id=old_session_id, kind=kind)

    ctx.register_hook("pre_llm_call", start)
    ctx.register_hook("pre_tool_call", tool_call)
    ctx.register_hook("transform_tool_result", tool_result)
    ctx.register_hook("pre_verify", finish)
    ctx.register_hook("on_session_finalize", end)
    ctx.register_hook("on_session_reset", reset)
    ctx.register_hook("subagent_stop", subagent_stop)
    ctx.register_hook("post_compaction", compact)
