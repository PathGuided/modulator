// Both studies run checked-in fixtures offline. A model can change any source
// reached by a test, so check the full snapshot each time we launch Node.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isWorkspacePath } from '../dolstra-codegen-provenance-guard/workspace.mjs';

const fixtures = new WeakMap();

// Only task builders supply fixture definitions. Never register a submission.
export function copyFixture(original) {
  const files = new Map(original);
  fixtures.set(files, original);
  return files;
}

function unchanged(files) {
  return fixtures.has(files) && isDeepStrictEqual(files, fixtures.get(files));
}

export function withOracle(files, path, source) {
  const candidate = new Map(files);
  candidate.set(path, source);
  return unchanged(files) ? copyFixture(candidate) : candidate;
}

function nodeArgs(files, args, allowProbe) {
  if (allowProbe && args.length === 2 && args[0] === '-e') return args;
  const script = args[0]?.replace(/^\.\//, '');
  if (!isWorkspacePath(script) || !/\.[cm]?js$/.test(script) || !files.has(script)) return null;
  return ['--', './' + script, ...args.slice(1)];
}

export function runWorkspace(files, invocations, { timeoutMs, allowProbe = false }) {
  const commands = invocations.map(args => nodeArgs(files, args, allowProbe));
  if ([...files.keys()].some(path => !isWorkspacePath(path)) || !commands.length || commands.includes(null)) {
    return { exitCode: 1, output: 'Expected workspace paths and a local Node script or supported probe.' };
  }
  // Node permissions limit accidental access. Untrusted code requires the
  // caller to isolate the entire harness, including network access.
  if ((!unchanged(files) || commands.some(args => args[0] === '-e')) &&
      process.env.MODULATOR_STUDY_SANDBOX !== '1') {
    return { exitCode: 1, output: 'Model edits and inline probes require a disposable offline sandbox.' };
  }

  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-study-'));
  try {
    for (const [path, content] of files) {
      const full = join(dir, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, { flag: 'wx' });
    }
    const outputs = [];
    const stdout = [];
    let exitCode = 0;
    for (const args of commands) {
      const res = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + dir, ...args], {
        cwd: dir, env: {}, timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf8',
      });
      exitCode = res.status ?? 1;
      stdout.push(res.stdout ?? '');
      const text = ((res.stdout ?? '') + (res.stderr ?? '')).trim();
      if (text) outputs.push(text);
      if (exitCode !== 0) break;
    }
    const output = outputs.join('\n').slice(0, 2400) || (exitCode ? 'Exit ' + exitCode : 'OK (exit 0)');
    return { exitCode, output, stdout: stdout.join('\n') };
  } catch (error) {
    return { exitCode: 1, output: 'Workspace error: ' + error.message };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
