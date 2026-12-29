import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const GIT_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
};

export function materializeGitWorkspace(files, prefix = 'btf-ws-') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: GIT_ENV });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  return dir;
}

export function applyPatchToDir(dir, patch) {
  for (const [rel, content] of Object.entries(patch ?? {})) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
}

export function gradeTaskDir(task, dir) {
  // Always restore immutable task test files before grading to prevent test tampering.
  const gradeCopy = realpathSync.native(mkdtempSync(join(tmpdir(), 'btf-grade-')));
  try {
    // Copy current source files from candidate dir, overlay immutable task tests.
    for (const rel of Object.keys(task.files)) {
      if (rel.startsWith('test/')) {
        const dest = join(gradeCopy, rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, task.files[rel], 'utf8');
      }
    }
    // Copy all non-test files from candidate dir
    execFileSync('cp', ['-R', join(dir, 'src'), join(gradeCopy, 'src')], { env: GIT_ENV });

    const runNode = (args) => {
      try {
        execFileSync(process.execPath, args, {
          cwd: gradeCopy,
          timeout: 8_000,
          encoding: 'utf8',
          env: { PATH: process.env.PATH, NO_COLOR: '1', NODE_NO_WARNINGS: '1' },
        });
        return { ok: true, error: null };
      } catch (err) {
        return { ok: false, error: String(err?.stderr || err?.stdout || err?.message).slice(0, 400) };
      }
    };

    const unitRes = runNode(['--test', task.unitTestFile]);
    if (!unitRes.ok) return { ok: false, unitOk: false, stage: 'unit_failed', error: unitRes.error };
    const allRes = runNode(['--test', ...task.hiddenTestFiles]);
    if (!allRes.ok) {
      return { ok: false, unitOk: unitRes.ok, stage: 'downstream_regression', error: allRes.error };
    }
    if (task.hiddenCheck) {
      const checkFile = join(gradeCopy, '__hidden_check.mjs');
      writeFileSync(checkFile, task.hiddenCheck, 'utf8');
      const hcRes = runNode([checkFile]);
      if (!hcRes.ok) {
        return { ok: false, unitOk: unitRes.ok, stage: 'hidden_boundary', error: hcRes.error };
      }
    }
    return { ok: true, unitOk: unitRes.ok, stage: 'pass', error: null };
  } finally {
    rmSync(gradeCopy, { recursive: true, force: true });
  }
}

export function gradeTaskInMemory(task, patch) {
  const dir = materializeGitWorkspace(task.files);
  try {
    applyPatchToDir(dir, patch);
    return gradeTaskDir(task, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
