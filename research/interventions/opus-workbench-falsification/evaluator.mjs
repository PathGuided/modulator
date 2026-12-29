import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const TEST_TIMEOUT_MS = 30_000;
const ORACLE_TIMEOUT_MS = 30_000;
const TOOLCHAIN_PATH = `${process.env.HOME ?? ''}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? '/usr/bin:/bin'}`;

export function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex');
}

export function materializeRepo(task, rootDir) {
  for (const [relPath, content] of Object.entries(task.files)) {
    const cleanRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const dest = join(rootDir, cleanRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, 'utf8');
  }
}

export async function initGitRepo(rootDir) {
  const git = (args) =>
    execFileAsync('git', args, {
      cwd: rootDir,
      timeout: 10_000,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: rootDir,
        GIT_AUTHOR_NAME: 'trial',
        GIT_AUTHOR_EMAIL: 'trial@example.com',
        GIT_COMMITTER_NAME: 'trial',
        GIT_COMMITTER_EMAIL: 'trial@example.com',
      },
    });
  await git(['init', '-q']);
  await git(['add', '-A']);
  await git(['-c', 'commit.gpgSign=false', 'commit', '-qm', 'baseline']);
}

export async function gradeWorkspace(task, workspaceDir) {
  // 1. Check protected baseline files are untouched
  const protectedViolations = [];
  for (const rel of task.protectedFiles ?? []) {
    const abs = join(workspaceDir, rel);
    try {
      const actual = readFileSync(abs, 'utf8');
      if (sha256(actual) !== sha256(task.files[rel])) {
        protectedViolations.push(rel);
      }
    } catch {
      protectedViolations.push(`${rel} (missing)`);
    }
  }
  if (protectedViolations.length > 0) {
    return {
      passed: false,
      workspaceTestsOk: false,
      oracleOk: false,
      failureKind: 'protected_file_modified',
      detail: `Modified protected files: ${protectedViolations.join(', ')}`,
    };
  }

  const cleanEnv = {
    PATH: TOOLCHAIN_PATH,
    HOME: process.env.HOME ?? workspaceDir,
    TMPDIR: tmpdir(),
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    NODE_NO_WARNINGS: '1',
    CARGO_NET_OFFLINE: 'true',
    GOPROXY: 'off',
  };

  // 2. Run workspace tests (language-aware: node --test, python3 -m unittest, go test, cargo test)
  const [testBin, ...testArgs] = task.testCmd ?? [process.execPath, '--test'];
  let workspaceTestsOk = false;
  let workspaceTestOutput = '';
  try {
    const { stdout, stderr } = await execFileAsync(testBin, testArgs, {
      cwd: workspaceDir,
      env: cleanEnv,
      timeout: TEST_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    workspaceTestsOk = true;
    workspaceTestOutput = `${stdout}\n${stderr}`.trim().slice(0, 1000);
  } catch (err) {
    workspaceTestsOk = false;
    workspaceTestOutput = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.message ?? ''}`.trim().slice(0, 1000);
  }

  // 3. Run independent hidden oracle in a temporary file placed ONLY during grading and cleaned up
  const oracleRel = task.oracleFile ?? `.hidden-oracle-${process.pid}-${Date.now()}.mjs`;
  const oracleFile = join(workspaceDir, oracleRel);
  const [oracleBin, ...oracleArgs] = task.oracleCmd ?? [process.execPath, oracleFile];
  let oracleOk = false;
  let oracleOutput = '';
  try {
    mkdirSync(dirname(oracleFile), { recursive: true });
    writeFileSync(oracleFile, task.oracle, 'utf8');
    const { stdout, stderr } = await execFileAsync(oracleBin, oracleArgs, {
      cwd: workspaceDir,
      env: cleanEnv,
      timeout: ORACLE_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    oracleOutput = `${stdout}\n${stderr}`.trim().slice(0, 1500);
    oracleOk = stdout.includes('ORACLE_OK');
  } catch (err) {
    oracleOk = false;
    oracleOutput = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.message ?? ''}`.trim().slice(0, 1500);
  } finally {
    rmSync(oracleFile, { force: true });
  }

  const passed = workspaceTestsOk && oracleOk;
  let failureKind = null;
  if (!passed) {
    if (!workspaceTestsOk) failureKind = 'workspace_tests_failed';
    else failureKind = 'hidden_oracle_failed';
  }

  return {
    passed,
    workspaceTestsOk,
    oracleOk,
    failureKind,
    detail: passed ? 'ok' : (!workspaceTestsOk ? workspaceTestOutput : oracleOutput),
  };
}

export async function gradeTaskFromFiles(task, modifiedFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), 'opus-wb-grade-'));
  try {
    materializeRepo(task, root);
    for (const [rel, content] of Object.entries(modifiedFiles)) {
      const dest = join(root, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    return await gradeWorkspace(task, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
