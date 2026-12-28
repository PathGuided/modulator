import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const adapter = fileURLToPath(new URL('../src/adapters/hermes/', import.meta.url));

// A stand-in for the parts of Hermes that the plugin uses. The real SDK needs a full Hermes installation.
export const HERMES = `
import contextvars, importlib.util, json, os, sys
from types import ModuleType, SimpleNamespace as Obj
hooks, tools, commands, cleanups, posts, settings = {}, {}, {}, [], [], {}
class Plugin:
    def setup(self, run):
        self.run = run
    def on(self, name):
        return lambda hook: hooks.setdefault(name, []).append(hook) or hook
    def tool(self, **options):
        return lambda run: tools.update({run.__name__: run})
    def command(self, name, *args, **options):
        return lambda run: commands.update({name: run})
    def skill(self, *args):
        pass
class Names:
    def __init__(self, group):
        self.group = group
    def __getattr__(self, name):
        return f"{self.group}.{name}"
class Event:
    def __init__(self, **fields):
        vars(self).update(fields)
    def __getattr__(self, name):
        return None
def module(name, **members):
    sys.modules[name] = ModuleType(name)
    vars(sys.modules[name]).update(members)
kinds = "ChildFinished ChildRequested Compacted SessionClosing SessionReset ToolProposed ToolResultReady TurnInput VerifyStop"
module("hermes_sdk", Plugin=Plugin, CommandContext=object, HookContext=object, SetupContext=object, ToolCall=object,
       ToolParams=object, **{name: Names(name) for name in ("session", "subagent", "tool", "turn")})
module("hermes_sdk.hooks", AddContext=str, ContinueTurn=str, ReplaceResult=str, ToolBlock=str, **{kind: object for kind in kinds.split()})
module("pydantic", Field=lambda **options: None)
def context(session_id=None):
    return Obj(session_id=session_id, interrupted=False, on_cleanup=cleanups.append,
               session=Obj(cwd=os.getcwd(), origin=None, post=posts.append),
               services=Obj(settings=settings, host_settings={}))
def load():
    spec = importlib.util.spec_from_file_location("plugin_under_test", sys.argv[1] + "__init__.py", submodule_search_locations=[sys.argv[1]])
    loaded = sys.modules["plugin_under_test"] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    loaded.plugin.run(context())
def fire(name, **event):
    return [reply for hook in hooks.get(name, []) if (reply := hook(context(), Event(**event)))]
`;

// The plugin needs Python 3.10. The first `python3` can be older: macOS comes with 3.9.
function findPython() {
  const candidates = ['python3', ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, 'python3'))];
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, [
      '-I', '-S', '-B', '-c',
      'import sys; print(sys.executable if sys.version_info >= (3, 10) else "")',
    ], { encoding: 'utf8' });
    const executable = probe.stdout?.trim();
    if (probe.status === 0 && executable) return executable;
  }
}

export const PYTHON = findPython();
export const NO_PYTHON = 'Python 3.10 or newer is unavailable';

/** Run Python code against the plugin. */
export function runPlugin(t, code, { cwd, env = {}, args = [] }) {
  if (!PYTHON) return t.skip(NO_PYTHON);
  const run = spawnSync(PYTHON, ['-I', '-B', '-c', HERMES + code, adapter, ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
}
