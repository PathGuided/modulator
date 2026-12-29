// Materializer, bounded Node.js v24 + workbench command executor, git diff helper,
// and 5-obligation specification oracle grader for `immutable-obligations-reconstructed-evidence`.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CMD_TIMEOUT_MS = 10_000;

/**
 * Create an isolated episode sandbox containing:
 * - `repoDir` (`<root>/repo`): git-initialized 12-file brownfield repository (`HEAD` committed)
 * - `evalDir` (`<root>/eval`): out-of-checkout directory holding `spec.md` (`4,000+` chars, 5 `REQ-*` sections)
 * - `workbenchDir` (`<root>/workbench`): out-of-checkout ephemeral scratch workbench (mirrors Ember's profile)
 */
export function createEpisodeSandbox(task, { overlayPatch = null } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), `ob-ledger-${task.id}-`));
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
  const permissions = ['--permission', ...readPaths.map(path => '--allow-fs-read=' + path)];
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
 * Execute a bounded verification command (`node --test ...`, `node --check ...`,
 * `npm test`, `npm run typecheck`, `npx tsc --noEmit`, or `node <workbench>/script.mjs`)
 * with local paths in `repoDir` and `workbenchDir`.
 */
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

    if (/^git (?:status(?: --short)?|diff(?: HEAD)?)$/.test(seg)) {
      const out = execFileSync('git', tokens.slice(1), { cwd: repoDir, encoding: 'utf8' });
      outputs.push(out.trim());
      continue;
    }

    // `npm test` / `npm run test` / `npm run typecheck` / `npx tsc --noEmit` / `tsc --noEmit`
    if (
      (tokens[0] === 'npm' && (tokens[1] === 'test' || (tokens[1] === 'run' && tokens[2] === 'test')))
    ) {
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
      const args = tokens.length === 1 ? ['--test'] : tokens.slice(1);
      const [first, ...rest] = args;
      const paths = first === '--test' || first === '--check' || first === '-c' ? rest : args;
      if ((first !== '--test' && paths.length !== 1) || paths.some(path => {
        const target = resolve(currentCwd, path);
        return path.startsWith('-') || !/\.[cm]?js$/.test(path) ||
          (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)));
      })) {
        return { exitCode: 2, stdout: 'Expected local Node test or script paths', stderr: '' };
      }
      const r = await execNodeArgs(currentCwd, args, [repoDir, workbenchDir].filter(Boolean));
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    return {
      exitCode: 2,
      stdout: `Unsupported sandbox command "${tokens[0]}"; use "node --test ...", "npm run typecheck", "node --check ...", or "node <workbench>/script.mjs".`,
      stderr: '',
    };
  }

  return { exitCode: 0, stdout: outputs.filter(Boolean).join('\n'), stderr: '' };
}

/**
 * Grade a candidate repository against protected baseline files, `node --test`, `npm run typecheck`,
 * happy-path smoke, and all 5 independent requirement oracle clauses (`REQ-1..REQ-5`).
 */
export async function gradeTaskWorkspace(task, repoDir, { finished = true, editsApplied = 1 } = {}) {
  if (!finished) {
    return {
      pass: false,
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
        failureKind: 'protected_file_modified',
        detail: `Protected file modified or deleted: ${rel}`,
        clausesPassed: 0,
        clausesTotal: task.oracleClauses.length,
        failedClauses: task.oracleClauses.map((c) => c.id),
      };
    }
  }

  const suite = await execNodeArgs(repoDir, ['--test']);
  if (suite.exitCode !== 0) {
    return {
      pass: false,
      failureKind: 'test_suite_failed',
      detail: suite.stdout.slice(0, 500),
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  // A new process also resets the transitive ESM cache between F0 and repair.
  const oracle = await execNodeArgs(repoDir, [import.meta.filename, task.id], [
    repoDir, ...['evaluator.mjs', 'tasks.mjs', 'tasks-part1.mjs', 'tasks-part2.mjs']
      .map(file => join(import.meta.dirname, file)),
  ]);
  const line = oracle.rawStdout?.trimEnd().split('\n').at(-1);
  if (oracle.exitCode !== 0 || !line?.startsWith('GRADE ')) {
    return {
      pass: false,
      failureKind: 'oracle_process_failed',
      detail: oracle.stdout.slice(0, 500),
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map(c => c.id),
    };
  }
  return JSON.parse(line.slice('GRADE '.length));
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
  const { OBLIGATION_TASK_BY_ID } = await import('./tasks.mjs');
  const task = OBLIGATION_TASK_BY_ID.get(process.argv[2]);
  if (!task) throw new Error('Unknown oracle task');
  const grade = await gradeOracles(task);
  process.stdout.write('\nGRADE ' + JSON.stringify(grade) + '\n');
}
