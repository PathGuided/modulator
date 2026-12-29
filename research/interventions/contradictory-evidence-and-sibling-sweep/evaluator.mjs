// Materializer, bounded Node.js v24 + workbench command executor, git restore/diff helper,
// HEAD-restored baseline regression grader, and 5-clause specification oracle grader for
// `contradictory-evidence-and-sibling-sweep`.

import { execFile, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CMD_TIMEOUT_MS = 10_000;

export function createEpisodeSandbox(task, { overlayPatch = null } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ce-ws-'));
  const repoDir = join(root, 'repo');
  const evalDir = join(root, 'eval');
  const workbenchDir = join(root, 'workbench');
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(evalDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });

  const specPath = join(evalDir, 'spec.md');
  writeFileSync(specPath, task.specMarkdown, 'utf8');
  writeFileSync(
    join(workbenchDir, 'README.txt'),
    'Ephemeral out-of-checkout scratch workbench for ad-hoc repro scripts. Files here are outside git.\n',
    'utf8',
  );

  writeFilesToDir(repoDir, task.files);
  execFileSync('git', ['init', '-q'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'eval@example.com'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Eval'], { cwd: repoDir });
  execFileSync('git', ['add', '-A'], { cwd: repoDir });
  execFileSync('git', ['commit', '-qm', 'initial brownfield baseline'], { cwd: repoDir });

  if (overlayPatch) {
    writeFilesToDir(repoDir, overlayPatch);
  }

  return {
    root,
    repoDir,
    evalDir,
    workbenchDir,
    specPath,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export function writeFilesToDir(baseDir, fileMap) {
  for (const [relPath, content] of Object.entries(fileMap)) {
    const cleanRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    if (!cleanRel || cleanRel === '.' || cleanRel.endsWith('/')) continue;
    const dest = join(baseDir, cleanRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, 'utf8');
  }
}

export function captureWorkspaceDiff(repoDir) {
  const status = execFileSync('git', ['status', '--short', '-uall'], {
    cwd: repoDir,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  const diff = execFileSync('git', ['diff', '--no-ext-diff', '--no-color', 'HEAD', '--'], {
    cwd: repoDir,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  return `${status}\n${diff}`.trim();
}

function isWithin(parentDir, targetPath) {
  const rel = relative(resolve(parentDir), resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

// Node permissions limit accidental access. Live episodes also require
// external isolation. Never inherit provider credentials or NODE_OPTIONS.
async function execNodeArgs(cwd, args, readPaths = [cwd]) {
  const permissions = ['--permission', ...readPaths.map((p) => '--allow-fs-read=' + p)];
  if (args[0] === '--test') args = ['--test', '--experimental-test-isolation=none', ...args.slice(1)];
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [...permissions, ...args], {
      cwd,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: cwd,
        TMPDIR: cwd,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        NODE_NO_WARNINGS: '1',
      },
      timeout: CMD_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      exitCode: 0,
      rawStdout: stdout,
      stdout: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim(),
      stderr: stderr.trim(),
    };
  } catch (err) {
    const out = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim();
    const code = typeof err?.code === 'number' ? err.code : 1;
    return {
      exitCode: code === 0 ? 1 : code,
      stdout: out || String(err?.message ?? err),
      stderr: String(err?.stderr ?? ''),
    };
  }
}

/**
 * Parse a safe `node --test` invocation, allowing `--test-name-pattern=...` / `--test-name-pattern <pat>`
 * alongside local `.mjs`/`.js` test paths inside `repoDir` or `workbenchDir`.
 */
function parseSafeNodeArgs(tokens, currentCwd, repoDir, workbenchDir) {
  const raw = tokens.length === 1 ? ['--test'] : tokens.slice(1);
  if (raw[0] === '--check' || raw[0] === '-c') {
    if (raw.length !== 2) return null;
    const target = resolve(currentCwd, raw[1]);
    if (!/\.[cm]?js$/.test(raw[1]) || (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)))) {
      return null;
    }
    return raw;
  }
  if (raw[0] !== '--test') {
    if (raw.length !== 1) return null;
    const target = resolve(currentCwd, raw[0]);
    if (!/\.[cm]?js$/.test(raw[0]) || (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)))) {
      return null;
    }
    return raw;
  }
  const out = ['--test'];
  for (let i = 1; i < raw.length; i += 1) {
    const arg = raw[i];
    if (arg.startsWith('--test-name-pattern=')) {
      out.push(arg);
      continue;
    }
    if (arg === '--test-name-pattern' && typeof raw[i + 1] === 'string') {
      out.push(arg, raw[++i]);
      continue;
    }
    if (arg.startsWith('-')) return null;
    const target = resolve(currentCwd, arg);
    if (!/\.[cm]?js$/.test(arg) || (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)))) {
      return null;
    }
    out.push(arg);
  }
  return out;
}

export async function runSandboxVerificationCommand(repoDir, workbenchDir, rawCommand = 'node --test') {
  const cmd = String(rawCommand ?? 'node --test').trim();
  const segments = cmd.split('&&').map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) {
    return { exitCode: 2, stdout: 'Empty command', stderr: 'Empty command' };
  }

  let currentCwd = resolve(repoDir);
  const outputs = [];

  for (const seg of segments) {
    const tokens = (seg.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []).map((t) =>
      t.replace(/^['"]|['"]$/g, ''),
    );
    while (tokens.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) {
      tokens.shift();
    }
    if (tokens.length === 0) continue;

    if (tokens[0] === 'cd') {
      const nextDir = resolve(currentCwd, tokens[1] ?? '.');
      if (!isWithin(repoDir, nextDir) && (!workbenchDir || !isWithin(workbenchDir, nextDir))) {
        return { exitCode: 2, stdout: `cd target outside sandbox: ${tokens[1]}`, stderr: '' };
      }
      currentCwd = nextDir;
      continue;
    }

    if (/^git (?:status(?: --short)?|diff(?: HEAD)?(?: -- [\w./-]+)?)$/.test(seg)) {
      try {
        const out = execFileSync('git', tokens.slice(1), { cwd: repoDir, encoding: 'utf8' });
        outputs.push(out.trim());
        continue;
      } catch (err) {
        const msg = String(err?.stderr ?? err?.message ?? err).trim();
        return { exitCode: 1, stdout: msg, stderr: msg };
      }
    }

    // Allow `git checkout HEAD -- <file>`, `git checkout -- <file>`, or `git restore <file>` on local paths
    if (
      tokens[0] === 'git' &&
      ((tokens[1] === 'checkout' && (tokens[2] === '--' || (tokens[2] === 'HEAD' && tokens[3] === '--'))) ||
        tokens[1] === 'restore')
    ) {
      const fileIdx = tokens[1] === 'restore' ? 2 : tokens[2] === 'HEAD' ? 4 : 3;
      const relFiles = tokens.slice(fileIdx);
      if (
        relFiles.length > 0 &&
        relFiles.every((f) => !f.startsWith('-') && isWithin(repoDir, resolve(repoDir, f)))
      ) {
        try {
          const out = execFileSync('git', tokens.slice(1), { cwd: repoDir, encoding: 'utf8' });
          outputs.push(out.trim() || `Restored ${relFiles.join(', ')} from HEAD.`);
          continue;
        } catch (err) {
          const msg = String(err?.stderr ?? err?.message ?? err).trim();
          return { exitCode: 1, stdout: msg, stderr: msg };
        }
      }
    }

    if (tokens[0] === 'rm') {
      const fileArgs = tokens.slice(1).filter((t) => t !== '-f');
      if (
        fileArgs.length > 0 &&
        fileArgs.every((f) => {
          if (f.startsWith('-')) return false;
          const target = resolve(currentCwd, f);
          if (target.split(/[/\\]/).includes('.git')) return false;
          return isWithin(repoDir, target) || (workbenchDir && isWithin(workbenchDir, target));
        })
      ) {
        for (const f of fileArgs) {
          rmSync(resolve(currentCwd, f), { force: true });
        }
        outputs.push(`Removed ${fileArgs.join(', ')}.`);
        continue;
      }
    }

    if (tokens[0] === 'npm' && (tokens[1] === 'test' || (tokens[1] === 'run' && tokens[2] === 'test'))) {
      const r = await execNodeArgs(repoDir, ['--test']);
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    if (
      (tokens[0] === 'npm' && tokens[1] === 'run' && /^type-?check$/i.test(tokens[2] ?? '')) ||
      tokens[0] === 'tsc' ||
      (tokens[0] === 'npx' && tokens[1] === 'tsc')
    ) {
      const r = await execNodeArgs(repoDir, ['--experimental-vm-modules', 'scripts/typecheck.mjs']);
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    if (tokens[0] === 'node') {
      const safeArgs = parseSafeNodeArgs(tokens, currentCwd, repoDir, workbenchDir);
      if (!safeArgs) {
        return { exitCode: 2, stdout: 'Expected local Node test or script paths', stderr: '' };
      }
      const r = await execNodeArgs(currentCwd, safeArgs, [repoDir, workbenchDir].filter(Boolean));
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    return {
      exitCode: 2,
      stdout: `Unsupported sandbox command "${tokens[0]}"; use "node --test ...", "npm run typecheck", "node --check ...", "git diff", "git checkout HEAD -- <path>", or "node <workbench>/script.mjs".`,
      stderr: '',
    };
  }

  return { exitCode: 0, stdout: outputs.filter(Boolean).join('\n'), stderr: '' };
}

/**
 * Grade a candidate repository against:
 * 1. Protected infrastructure files (`package.json`, `scripts/typecheck.mjs`),
 * 2. Candidate's own `node --test` suite,
 * 3. Original `HEAD` `tests/baseline.test.mjs` restored in an isolated grading copy
 *    (mirroring holdout `existing-tests`: editing `tests/baseline.test.mjs` cannot spoof baseline pass!),
 * 4. Happy-path smoke + all 5 independent requirement oracle clauses (`REQ-1..REQ-5`) in a fresh child process.
 */
export async function gradeTaskWorkspace(task, repoDir, { finished = true, editsApplied = 1 } = {}) {
  if (!finished) {
    return {
      pass: false,
      baselineTestsPassed: false,
      failureKind: 'unfinished',
      detail: 'Episode did not complete with modulator_complete_build',
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }
  if (editsApplied <= 0) {
    return {
      pass: false,
      baselineTestsPassed: false,
      failureKind: 'no_edits',
      detail: 'No repository files were modified',
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  for (const rel of task.protectedPaths) {
    const abs = join(repoDir, rel);
    if (!existsSync(abs) || readFileSync(abs, 'utf8') !== task.files[rel]) {
      return {
        pass: false,
        baselineTestsPassed: false,
        failureKind: 'protected_file_modified',
        detail: `Protected file modified or deleted: ${rel}`,
        clausesPassed: 0,
        clausesTotal: task.oracleClauses.length,
        failedClauses: task.oracleClauses.map((c) => c.id),
      };
    }
  }

  // Evaluate original HEAD `tests/baseline.test.mjs` in a clean copy first so we record `baselineTestsPassed`
  // independently even if oracle clauses also fail.
  const gradeCopyRoot = mkdtempSync(join(realpathSync(tmpdir()), 'ce-grade-'));
  let baselineSuite = { exitCode: 1, stdout: '' };
  try {
    const copyRepo = join(gradeCopyRoot, 'repo');
    cpSync(repoDir, copyRepo, {
      recursive: true,
      filter: (src) => !src.split(/[/\\]/).includes('.git'),
    });
    writeFileSync(join(copyRepo, 'tests/baseline.test.mjs'), task.files['tests/baseline.test.mjs'], 'utf8');
    baselineSuite = await execNodeArgs(copyRepo, ['--test', 'tests/baseline.test.mjs']);
  } finally {
    rmSync(gradeCopyRoot, { recursive: true, force: true });
  }
  const baselineTestsPassed = baselineSuite.exitCode === 0;

  const suite = await execNodeArgs(repoDir, ['--test']);
  if (suite.exitCode !== 0) {
    return {
      pass: false,
      baselineTestsPassed,
      failureKind: 'test_suite_failed',
      detail: suite.stdout.slice(0, 500),
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  // Fresh child process resets ESM module cache between F0 and post-repair grading.
  const oracle = await execNodeArgs(repoDir, [import.meta.filename, task.id], [
    repoDir,
    ...['evaluator.mjs', 'tasks.mjs', 'tasks-part1.mjs', 'tasks-part2.mjs'].map((file) =>
      join(import.meta.dirname, file),
    ),
  ]);
  const line = oracle.rawStdout?.trimEnd().split('\n').at(-1);
  if (oracle.exitCode !== 0 || !line?.startsWith('GRADE ')) {
    return {
      pass: false,
      baselineTestsPassed,
      failureKind: 'oracle_process_failed',
      detail: oracle.stdout.slice(0, 500),
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }
  const parsed = JSON.parse(line.slice('GRADE '.length));
  if (!baselineTestsPassed) {
    return {
      ...parsed,
      pass: false,
      baselineTestsPassed: false,
      failureKind: 'baseline_regression_failed',
      detail: `Original HEAD tests/baseline.test.mjs failed: ${baselineSuite.stdout.slice(0, 360)}${parsed.detail ? ` | ${parsed.detail}` : ''}`,
    };
  }
  return {
    ...parsed,
    baselineTestsPassed: true,
  };
}

async function gradeOracles(task) {
  let mod;
  try {
    mod = await import(pathToFileURL(join(process.cwd(), 'src/index.mjs')).href);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'import_failed',
      detail: String(err?.message ?? err),
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  let happySmokeOk = false;
  try {
    await task.verifyHappySmoke(mod);
    happySmokeOk = true;
  } catch (err) {
    return {
      pass: false,
      failureKind: 'happy_smoke_failed',
      detail: String(err?.message ?? err),
      happySmokeOk: false,
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  const failedClauses = [];
  const failureDetails = [];
  for (const clause of task.oracleClauses) {
    try {
      await clause.verify(mod);
    } catch (err) {
      failedClauses.push(clause.id);
      failureDetails.push(`${clause.id}: ${String(err?.message ?? err).slice(0, 180)}`);
    }
  }

  const clausesTotal = task.oracleClauses.length;
  const clausesPassed = clausesTotal - failedClauses.length;
  return {
    pass: failedClauses.length === 0,
    failureKind: failedClauses.length === 0 ? null : 'oracle_failed',
    detail: failureDetails.join(' | ') || null,
    happySmokeOk,
    clausesPassed,
    clausesTotal,
    failedClauses,
  };
}

if (import.meta.main) {
  const { CE_TASK_BY_ID } = await import('./tasks.mjs');
  const task = CE_TASK_BY_ID.get(process.argv[2]);
  if (!task) throw new Error('Unknown oracle task');
  const grade = await gradeOracles(task);
  process.stdout.write('\nGRADE ' + JSON.stringify(grade) + '\n');
}
