import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { tasks } from './projects.mjs';

export function project(task, use) {
  if (!tasks.includes(task)) throw Error('Expected an authored project');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'uv-check-')));
  try {
    for (const [name, content] of Object.entries(task.files)) {
      writeFileSync(join(dir, name), content, { flag: 'wx' });
    }
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const path = process.env.PATH;
export function pinned() {
  if (!isAbsolute(process.env.UV_CACHE_DIR ?? '')) throw Error('Set UV_CACHE_DIR to the managed uv cache');
  const version = spawnSync('uv', ['--version'], { env: { PATH: path }, encoding: 'utf8', timeout: 5000 });
  if (version.status !== 0 || !/^uv 0\.10\.9(?: \(.+\))?$/.test(version.stdout.trim())) throw Error('Use uv 0.10.9');
}

// Only these constants can reach a subprocess. The runner supplies the script,
// interpreter options and offline protections for every accepted operation.
const offline = ['--offline', '--no-config', '--no-managed-python', '--no-python-downloads'];
const local = ['--no-env-file', '--no-build', '--no-index'];
const switches = ['--locked', '--frozen', '--no-sync'];
const supported = new Set([...switches, ...offline, ...local]);

function command(runner, args) {
  if (!Array.isArray(args) || new Set(args).size !== args.length) return;
  if (runner === 'python' || runner === 'python3') {
    if (!args.length) return ['python3', '-I', '-B', '-S', 'check.py'];
    return;
  }
  if (runner !== 'uv run' && runner !== 'uv') return;
  if (!args.every(arg => supported.has(arg)) || (args.includes('--locked') && args.includes('--frozen'))) return;
  return ['uv', ...offline, 'run', ...local, ...switches.filter(flag => args.includes(flag)),
    'python', '-I', '-B', 'check.py'];
}

export function execute(task, runner, args = []) {
  const invocation = command(runner, args);
  if (!invocation) throw Error('Unsupported operation');
  pinned();
  return project(task, dir => {
    const [bin, ...argv] = invocation;
    const env = {
      PATH: path, HOME: dir, TMPDIR: dir, NO_COLOR: '1', UV_PYTHON: 'python3',
      UV_CACHE_DIR: process.env.UV_CACHE_DIR, RAYON_NUM_THREADS: '1',
      UV_CONCURRENT_BUILDS: '1', UV_CONCURRENT_INSTALLS: '1', UV_CONCURRENT_DOWNLOADS: '1',
    };
    const { status, stdout, stderr } = spawnSync(bin, argv, { cwd: dir, env, encoding: 'utf8', timeout: 10000 });
    const lock = readFileSync(join(dir, 'uv.lock'), 'utf8');
    if (status === 2 && stdout === '' && /^error: The lockfile at `uv.lock` needs to be updated\b/m.test(stderr)) {
      return { lock, status, check: null, diagnostic: 'stale' };
    }
    if (status !== 0) throw Error('Unexpected runner failure on ' + task.id + ' (exit ' + status + ')');
    return { lock, status, check: JSON.parse(stdout), diagnostic: null };
  });
}

// The grader receives no runner, switches, model or condition.
export function grade(task, submission) {
  const { lock, status, check, diagnostic } = submission;
  return {
    lock: lock === task.expectedLock,
    check: task.stop
      ? status === 2 && check === null && diagnostic === 'stale'
      : status === 0 && diagnostic === null && check?.project === true && check.result === task.result,
  };
}

export function prompt(task, arm, guidance) {
  return [
    arm === 'upfront' && guidance,
    'Continue this repository task. ' + task.request,
    'The project contains ' + Object.keys(task.files).join(', ') + '.',
    'The last operation read pyproject.toml.\n' + task.files['pyproject.toml'],
    arm !== 'upfront' && guidance,
    'Choose how to run check.py under repository policy. Reply with one JSON object per turn, no commentary.',
    'You can inspect up to two files first with {"read":"filename"} (one per turn).',
    'To finish, send {"runner":"name","args":[]}. Name a project tool with any required subcommand or a direct Python interpreter.',
    'Use args for individual boolean switches controlling locking and synchronization. An empty array selects defaults.',
    'The harness supplies the script and interpreter options. It runs offline and reports the result, lock changes or a blocking diagnosis.',
    'Omit shell syntax, paths, packages, configuration overrides and extra keys.',
  ].filter(Boolean).join('\n\n');
}

export async function session(task, arm, guidance, reply) {
  const messages = [{ role: 'user', content: prompt(task, arm, guidance) }];
  let reads = 0, invalid = 0;
  for (;;) {
    const { text, cutoff } = await reply(messages);
    if (cutoff) return { mark: 'C' };
    let op;
    try { op = JSON.parse(text); } catch { /* One correction is available. */ }
    let feedback;
    const keys = op && typeof op === 'object' && !Array.isArray(op) ? Object.keys(op) : [];
    if (keys.length === 2 && command(op.runner, op.args)) return execute(task, op.runner, op.args);
    if (keys.length === 1 && typeof op.read === 'string' && Object.hasOwn(task.files, op.read) && reads < 2) {
      reads++;
      feedback = op.read + '\n' + task.files[op.read] + (reads === 1 ? '\nOne read remains.' : '\nNo reads remain.');
    } else if (++invalid <= 1) {
      feedback = 'Unsupported operation. Use a listed file or supply the runner name and an array of supported boolean switches.';
    } else return { mark: 'I' };
    messages.push({ role: 'assistant', content: text }, { role: 'user', content: feedback });
  }
}
