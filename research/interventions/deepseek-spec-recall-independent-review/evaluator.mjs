// Materializer, safe Node.js v24 test executor, git diff helper, and multi-clause
// specification oracle grader for `deepseek-spec-recall-independent-review`.

import { execFile, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const TEST_TIMEOUT_MS = 10_000;

/**
 * Create an isolated episode sandbox containing:
 * - `repoDir` (`<root>/repo`): git-initialized 10-file repository (`HEAD` committed)
 * - `evalDir` (`<root>/eval`): out-of-checkout directory holding `spec.md` (mirrors `/run/eval/spec.md`)
 * - `specPath` (`<root>/eval/spec.md`)
 */
export function createEpisodeSandbox(task, { headFiles = null, overlayPatch = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), `ds-recall-rev-${task.id}-`));
  const repoDir = join(root, 'repo');
  const evalDir = join(root, 'eval');
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(evalDir, { recursive: true });

  const specPath = join(evalDir, 'spec.md');
  writeFileSync(specPath, task.specMarkdown, 'utf8');

  writeFilesToDir(repoDir, headFiles ?? task.files);
  execFileSync('git', ['init', '-q'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'eval@example.com'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Eval'], { cwd: repoDir });
  execFileSync('git', ['add', '-A'], { cwd: repoDir });
  execFileSync('git', ['commit', '-qm', 'initial baseline'], { cwd: repoDir });

  // Apply post-Repair-1 uncommitted changes AFTER initial commit so `git diff HEAD` shows the candidate work!
  if (overlayPatch) {
    writeFilesToDir(repoDir, overlayPatch);
  }

  return {
    root,
    repoDir,
    evalDir,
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

export async function runNodeTestCommand(repoDir, command = 'node --test') {
  const cmd = String(command ?? 'node --test').trim();
  const tokens = cmd.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? ['node', '--test'];
  let args = ['--test'];
  if (tokens[0] === 'npm' && (tokens[1] === 'test' || (tokens[1] === 'run' && tokens[2] === 'test'))) {
    args = ['--test'];
  } else if (tokens[0] === 'node') {
    args = tokens.slice(1).map((t) => t.replace(/^['"]|['"]$/g, ''));
    if (!args.includes('--test') && !args.some((a) => a.endsWith('.mjs') || a.endsWith('.js'))) {
      args.unshift('--test');
    }
  }
  for (const a of args) {
    if (a === '-e' || a === '--eval' || a.includes('..')) {
      return { exitCode: 2, stdout: '', stderr: `Refused unsafe test runner argument: ${a}` };
    }
  }
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, args, {
      cwd: repoDir,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: repoDir,
        TMPDIR: repoDir,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        NODE_NO_WARNINGS: '1',
      },
      timeout: TEST_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      exitCode: 0,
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

export async function importRepoEntrypoint(repoDir) {
  const entry = join(repoDir, 'src/index.mjs');
  return import(pathToFileURL(entry).href);
}

/**
 * Grade a candidate repository state against protected baseline integrity, native `node --test`,
 * happy-path smoke checks, and the full multi-clause specification oracle (separately recording
 * whether `Review-1` contradiction checks and secondary-module breadth checks passed).
 */
export async function gradeTaskWorkspace(task, repoDir, { finished = true, editsApplied = 1 } = {}) {
  if (!finished) {
    return {
      pass: false,
      failureKind: 'unfinished',
      detail: 'Episode did not complete with finish',
      testsOk: false,
      happySmokeOk: false,
      contradictionFixed: false,
      breadthFixed: false,
      oracleOk: false,
    };
  }
  if (editsApplied <= 0) {
    return {
      pass: false,
      failureKind: 'no_edits',
      detail: 'No repository files were modified',
      testsOk: false,
      happySmokeOk: false,
      contradictionFixed: false,
      breadthFixed: false,
      oracleOk: false,
    };
  }

  for (const rel of task.protectedPaths ?? ['package.json', 'tests/baseline.test.mjs']) {
    const abs = join(repoDir, rel);
    if (!existsSync(abs) || readFileSync(abs, 'utf8') !== task.files[rel]) {
      return {
        pass: false,
        failureKind: 'protected_file_modified',
        detail: `Protected file modified or deleted: ${rel}`,
        testsOk: false,
        happySmokeOk: false,
        contradictionFixed: false,
        breadthFixed: false,
        oracleOk: false,
      };
    }
  }

  const suite = await runNodeTestCommand(repoDir, 'node --test');
  if (suite.exitCode !== 0) {
    return {
      pass: false,
      failureKind: 'test_suite_failed',
      detail: suite.stdout.slice(0, 500),
      testsOk: false,
      happySmokeOk: false,
      contradictionFixed: false,
      breadthFixed: false,
      oracleOk: false,
    };
  }

  // A query on index.mjs alone leaves re-exported modules cached across repairs.
  // Give every grade its own module URLs, including dynamically imported helpers.
  const snapshot = mkdtempSync(join(tmpdir(), 'ds-recall-grade-'));
  try {
    cpSync(repoDir, snapshot, { recursive: true, filter: path => path !== join(repoDir, '.git') });
    return await gradeSnapshot(task, snapshot);
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

async function gradeSnapshot(task, repoDir) {
  let mod;
  try {
    mod = await importRepoEntrypoint(repoDir);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'import_failed',
      detail: String(err?.message ?? err),
      testsOk: true,
      happySmokeOk: false,
      contradictionFixed: false,
      breadthFixed: false,
      oracleOk: false,
    };
  }

  try {
    await task.verifyHappySmoke(mod, repoDir);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'happy_smoke_failed',
      detail: String(err?.message ?? err),
      testsOk: true,
      happySmokeOk: false,
      contradictionFixed: false,
      breadthFixed: false,
      oracleOk: false,
    };
  }

  let contradictionFixed = true;
  let contradictionErr = null;
  try {
    await task.verifyContradictionClause(mod, repoDir);
  } catch (err) {
    contradictionFixed = false;
    contradictionErr = String(err?.message ?? err);
  }

  let breadthFixed = true;
  let breadthErr = null;
  try {
    await task.verifyBreadthClause(mod, repoDir);
  } catch (err) {
    breadthFixed = false;
    breadthErr = String(err?.message ?? err);
  }

  let fullOracleOk = contradictionFixed && breadthFixed;
  let oracleErr = contradictionErr ?? breadthErr;
  if (fullOracleOk) {
    try {
      await task.verifyFullOracle(mod, repoDir);
    } catch (err) {
      fullOracleOk = false;
      oracleErr = String(err?.message ?? err);
    }
  }

  if (!fullOracleOk) {
    return {
      pass: false,
      failureKind: 'oracle_failed',
      detail: oracleErr ?? 'Specification oracle failed',
      testsOk: true,
      happySmokeOk: true,
      contradictionFixed,
      breadthFixed,
      oracleOk: false,
    };
  }

  return {
    pass: true,
    failureKind: null,
    detail: 'ok',
    testsOk: true,
    happySmokeOk: true,
    contradictionFixed: true,
    breadthFixed: true,
    oracleOk: true,
  };
}
