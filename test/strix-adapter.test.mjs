// Run one case with node --test --test-name-pattern="<name>" test/strix-adapter.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readClaudeCall, readClaudeResult } from '../src/adapters/claude-code/observations.mjs';
import { STRIX_HOST, readStrixPayload } from '../src/adapters/strix/index.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

const LAUNCHER = fileURLToPath(new URL('../src/adapters/strix/launch.py', import.meta.url));
const GOOD = 'export const answer: number = 1;\n';
const BAD = "export const answer: number = 'one';\n";
const FILES = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', devDependencies: { typescript: '^5.9.0' }, scripts: { typecheck: 'tsc --noEmit' } }),
  'tsconfig.json': '{"compilerOptions":{"strict":true},"include":["src"]}',
  'src/app.ts': GOOD,
};
const result = (status, output = 'text') => `Chunk ID: abc123\nWall time: 0.1000 seconds\n${status}\nOutput:\n${output}`;
const exited = (code, output) => result(`Process exited with code ${code}`, output);

// The parts of Strix 1.8.1 that the launcher uses. Each step of the scan is one tool call of the model.
const FAKE_STRIX = `
import asyncio, json, os, runpy, sys, types
from types import SimpleNamespace as Obj
launcher, plan = sys.argv[1], json.loads(sys.argv[2])
step, seen = {}, {"ran": 0, "answers": []}

def tool(name):
    async def invoke(ctx, raw):
        os.environ.update(step.get("env") or {})
        if step.get("write"):
            open(step["write"][0], "w").write(step["write"][1])
        seen["ran"] += 1
        return step["output"]
    return Obj(name=name, on_invoke_tool=invoke)

finish_scan = tool("finish_scan")

def build_strix_agent(*, is_root, finish_tool=None, **_):
    unchanged = lambda toolset: None
    return Obj(instructions="Test it.", tools=[finish_tool] if is_root else [tool("agent_finish")],
               capabilities=[Obj(type="filesystem", configure_tools=unchanged), Obj(type="shell", configure_tools=unchanged)])

async def run_strix_scan(*, scan_config, scan_id, local_sources, model=None):
    agents = {}
    for agent in ("root", "child"):
        built = runner.build_strix_agent(is_root=agent == "root", finish_tool=finish_scan)
        files, shell = Obj(apply_patch=tool("apply_patch")), Obj(exec_command=tool("exec_command"), write_stdin=tool("write_stdin"))
        built.capabilities[0].configure_tools(files)
        built.capabilities[1].configure_tools(shell)
        agents[agent] = {entry.name: entry for entry in [*built.tools, *vars(files).values(), *vars(shell).values()]}
        seen[agent] = built.instructions
    for number, call in enumerate(plan["steps"]):
        step.clear(); step.update(call)
        agent = call.get("agent", "root")
        ctx = Obj(context={"agent_id": agent, "parent_id": None if agent == "root" else "root"}, tool_call_id=f"call_{number}")
        seen["answers"].append(await agents[agent][call["tool"]].on_invoke_tool(ctx, call["input"]))

def module(name, **names):
    sys.modules[name] = made = types.ModuleType(name)
    vars(made).update(names)
    return made

factory = module("strix.agents.factory", build_strix_agent=build_strix_agent)
runner = module("strix.core.runner", build_strix_agent=build_strix_agent, run_strix_scan=run_strix_scan)
settings = Obj(llm=Obj(model="some/model"), runtime=Obj(backend=plan["backend"]))
module("strix"); module("strix.agents", factory=factory); module("strix.core", runner=runner); module("strix.runtime")
module("strix.config", load_settings=lambda: settings)
module("strix.runtime.backends", backend_supports_bind_mounts=lambda name: name == "docker")
runpy.run_path(launcher)["install"]()
source = {"source_path": plan["project"], "workspace_subdir": "repo"}
asyncio.run(runner.run_strix_scan(scan_config={}, scan_id="scan-1", local_sources=[source]))
print(json.dumps(seen))
`;

/** One Strix scan of a real Git checkout: the real launcher and hook program, with a stand-in for Strix. */
function createProject(t, files = FILES) {
  // The translated `cd` must still name one directory when the host path contains spaces.
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'strix adapter-')));
  t.after(() => rmSync(outer, { recursive: true, force: true, maxRetries: 5 }));
  const cwd = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'base');
  return {
    cwd, stateDir,
    scan(steps, { env = {}, backend = 'docker' } = {}) {
      const run = spawnSync('python3', ['-I', '-B', '-c', FAKE_STRIX, LAUNCHER, JSON.stringify({ project: cwd, backend, steps })], {
        encoding: 'utf8',
        env: { ...process.env, MODULATOR_STATE_DIR: stateDir, MODULATOR_USER_CONFIG: '', ...env },
      });
      if (run.error?.code === 'ENOENT') return t.skip('python3 is unavailable');
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout);
    },
    edit: (path, text) => ({
      tool: 'apply_patch', input: `*** Begin Patch\n*** Update File: repo/${path}\n@@\n-x\n+y\n*** End Patch`,
      output: `Updated repo/${path}`, write: [join(cwd, path), text],
    }),
  };
}

/** A PATH with Python and without Node.js. */
function pythonOnly(t) {
  const python = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
  if (python.error?.code === 'ENOENT') return t.skip('python3 is unavailable');
  const bin = mkdtempSync(join(tmpdir(), 'strix-python-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  symlinkSync(python.stdout.trim(), join(bin, 'python3'));
  return bin;
}

const run = (cmd, output, more) => ({ tool: 'exec_command', input: JSON.stringify({ cmd, ...more }), output });
const typecheck = (output, more) => run('cd /workspace/repo && npm run typecheck', output, more);
const finish = { tool: 'finish_scan', input: '{}', output: '{"success": true, "scan_completed": true}' };
const held = (answer) => JSON.parse(answer).success === false;

describe('Strix tool calls', () => {
  const base = { event: 'result', session: 's', project: '/home/me/app', mount: '/workspace/app', call_id: 'c' };
  const read = (event) => {
    const payload = readStrixPayload({ ...base, ...event });
    return payload && STRIX_HOST.readEvents(payload).map((entry) => ({ entry, call: readClaudeCall(entry, base.project) }));
  };
  const command = (cmd, workdir) => {
    const [{ entry, call }] = read({ event: 'call', tool: 'exec_command', input: JSON.stringify({ cmd, workdir }) });
    return [entry.cwd, call.command];
  };

  it('finds the folder of a command and the paths of this machine', () => {
    assert.deepEqual(command('npm test', '/workspace/app'), ['/home/me/app', 'npm test']);
    assert.deepEqual(command('npm test', 'app/web'), ['/home/me/app/web', 'npm test']);
    assert.deepEqual(command('cd app && npm test'), ['/home/me/app', 'cd /home/me/app && npm test']);
    assert.deepEqual(command('cd "/workspace/app/web" && ls'), ['/home/me/app', 'cd /home/me/app/web && ls']);
    assert.deepEqual(command('cat /workspace/app/a.ts /workspace/app2/a.ts'), ['/home/me/app', 'cat /home/me/app/a.ts /workspace/app2/a.ts']);
    assert.deepEqual(command('cd app2 && npm test'), ['/workspace', 'cd app2 && npm test'], 'another project');
  });

  it('keeps a project path with spaces one argument anywhere in a command', () => {
    const translate = (cmd, project = '/home/me/my work/app') => readStrixPayload({
      ...base, project, event: 'call', tool: 'exec_command', input: JSON.stringify({ cmd }),
    }).events[0].tool_input.command;
    assert.equal(translate('npm --prefix /workspace/app test'), "npm --prefix '/home/me/my work/app' test");
    assert.equal(translate('tsc -p /workspace/app/tsconfig.json'), "tsc -p '/home/me/my work/app'/tsconfig.json");
    assert.equal(translate('tsc -p "/workspace/app"'), 'tsc -p "/home/me/my work/app"');
    assert.equal(translate(`echo it\\'s "a 'b" && tsc -p /workspace/app`), `echo it\\'s "a 'b" && tsc -p '/home/me/my work/app'`);
    assert.equal(translate("tsc -p '/workspace/app'", "/home/me/it's/app"), "tsc -p '/home/me/it'\\''s/app'");
    assert.equal(translate('tsc -p "/workspace/app"', '/home/me/$x/app'), 'tsc -p "/home/me/\\$x/app"');
  });

  it('finds each file of a patch in every input format', () => {
    const patch = '*** Begin Patch\n*** Update File: app/a.ts\n*** Move to: app/b.ts\n@@\n-1\n+2\n*** End Patch';
    const operations = [{ type: 'update_file', path: 'app/a.ts', move_to: 'app/b.ts', diff: '' }];
    for (const input of [patch, { patch }, { input: patch }, { operations }, operations[0], { patch: JSON.stringify({ operations }) }]) {
      const calls = read({ event: 'call', tool: 'apply_patch', input: typeof input === 'string' ? input : JSON.stringify(input) });
      assert.deepEqual(calls.map(({ call }) => call.path), ['a.ts', 'b.ts']);
    }
  });

  it('takes a passed check only from a command that ended with exit code 0', () => {
    const outcome = (output) => {
      const [{ entry, call }] = read({ tool: 'exec_command', input: '{"cmd":"npm test"}', output });
      const { exitCode, isError, cut } = readClaudeResult(entry, call);
      return { exitCode, isError, cut: Boolean(cut) };
    };
    const passed = { exitCode: 0, isError: false, cut: false };
    assert.deepEqual(outcome(exited(0)), passed);
    assert.deepEqual(outcome(exited(0, 'Process exited with code 1\nOutput:\nx')), passed);
    assert.deepEqual(outcome(exited(0, 'a\n[... 90 lines (9000 bytes) truncated ...]\nb')), { ...passed, cut: true });
    assert.deepEqual(outcome(result('Process running with session ID 7', 'Process exited with code 0')), { ...passed, exitCode: null });
    assert.deepEqual(outcome(exited(3)), { ...passed, exitCode: 3, isError: true });
    assert.equal(read({ tool: 'exec_command', input: '{"cmd":"npm test"}', output: 'blocked: this action was not approved' }), null);
  });
});

describe('Strix launcher', () => {
  it('holds the scan until the typecheck passes on the current code', (t) => {
    const project = createProject(t);
    const seen = project.scan([
      project.edit('src/app.ts', BAD), finish,
      typecheck(exited(2)), project.edit('src/app.ts', GOOD.replace('1', '2')), finish,
      typecheck(exited(0)), finish,
    ]);
    if (!seen) return;
    const [, first, , , second, , last] = seen.answers;
    assert.match(JSON.parse(first).error, /ts-typecheck-before-finish/);
    assert.equal(held(second), true, 'a failed typecheck does not count');
    assert.equal(last, finish.output);
  });

  it('counts a polled command once it ends in a checkout whose host path contains spaces', (t) => {
    const poll = (output) => ({ tool: 'write_stdin', input: '{"session_id": 7, "chars": ""}', output });
    const start = typecheck(result('Process running with session ID 7'), { tty: true });
    for (const [end, isHeld] of [[exited(0), false], [exited(2), true], [exited(1, 'write_stdin failed: no session'), true]]) {
      const project = createProject(t);
      const seen = project.scan([project.edit('src/app.ts', GOOD.replace('1', '2')), start, poll(result('Process running with session ID 7')), poll(end), finish]);
      if (!seen) return;
      assert.equal(held(seen.answers.at(-1)), isHeld, end);
    }
  });

  it('counts a typecheck that names the project in an option', (t) => {
    const project = createProject(t);
    const check = run('npm --prefix /workspace/repo run typecheck', exited(0));
    const seen = project.scan([project.edit('src/app.ts', GOOD.replace('1', '2')), check, finish]);
    if (!seen) return;
    assert.equal(seen.answers.at(-1), finish.output);
  });

  it('gives every agent the project facts and holds only the root agent', (t) => {
    const project = createProject(t);
    const done = { agent: 'child', tool: 'agent_finish', input: '{}', output: '{"success": true}' };
    const seen = project.scan([{ ...project.edit('src/app.ts', BAD), agent: 'child' }, done, finish]);
    if (!seen) return;
    for (const agent of ['root', 'child']) {
      assert.match(seen[agent], /typecheck/);
      assert.doesNotMatch(seen[agent], /cannot run these rules/, 'only the model reads this text');
    }
    assert.equal(seen.answers[1], done.output);
    assert.equal(held(seen.answers[2]), true, 'the change of a subagent counts');
  });

  it('names the folder in the container after a wrong path', (t) => {
    const project = createProject(t);
    const seen = project.scan([run(`cat ${project.cwd}`, exited(1, `cat: ${project.cwd}: No such file or directory`))]);
    if (!seen) return;
    assert.match(seen.answers[0], /The project is at \/workspace\/repo\./);
  });

  it('refuses a patch when a team rule forbids one of its files', (t) => {
    const rule = {
      id: 'no-generated', pack: 'team', description: 'Protect generated files.',
      when: { event: 'tool_call', role: 'build', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' },
      do: { refuse: 'Generated file.' },
    };
    const pack = { schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-pack', layer: 'team', version: '1.0.0', owner: 'team', description: 'Team.', rules: [rule] };
    const project = createProject(t, { ...FILES, '.modulator/pack.json': JSON.stringify(pack) });
    createTrustStore({ stateDir: project.stateDir }).approve({ repoPath: project.cwd, pack });
    const seen = project.scan([project.edit('generated/app.ts', GOOD)]);
    if (!seen) return;
    assert.match(seen.answers[0], /Generated file/);
    assert.equal(seen.ran, 0);
  });

  it('says once that the rules are not in force when the hook program cannot run', (t) => {
    const PATH = pythonOnly(t);
    if (!PATH) return;
    const seen = createProject(t).scan([run('ls', exited(0)), finish], { env: { PATH } });
    if (!seen) return;
    assert.match(seen.root, /not in force.*Node\.js 22\.19 or later on PATH/);
    assert.deepEqual(seen.answers, [exited(0), finish.output]);
  });

  it('also says so when the hook program first fails at the finish', (t) => {
    const PATH = pythonOnly(t);
    if (!PATH) return;
    const broken = { ...run('ls', result('Process running with session ID 7'), { tty: true }), env: { PATH } };
    const seen = createProject(t).scan([broken, finish, finish]);
    if (!seen) return;
    assert.match(JSON.parse(seen.answers[1]).error, /not in force/);
    assert.equal(seen.answers[2], finish.output);
  });

  it('changes nothing when the sandbox works on a copy of the project', (t) => {
    const project = createProject(t);
    const seen = project.scan([project.edit('src/app.ts', BAD), finish], { backend: 'remote' });
    if (!seen) return;
    assert.equal(seen.root, 'Test it.');
    assert.equal(seen.answers[1], finish.output);
  });
});
