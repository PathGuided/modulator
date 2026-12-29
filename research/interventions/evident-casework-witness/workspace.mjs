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

export function materializeCandidateRepo(baseFiles, candidatePatch, prefix = 'ecw-repo-') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  for (const [rel, content] of Object.entries(baseFiles)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  if (Object.prototype.hasOwnProperty.call(baseFiles, 'fixture/doc.txt')) {
    mkdirSync(join(dir, 'fixture', 'attachments'), { recursive: true });
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: GIT_ENV });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');

  // Apply candidate uncommitted edits over HEAD
  for (const [rel, content] of Object.entries(candidatePatch ?? {})) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

export function runRepoUnitTests(dir) {
  try {
    execFileSync(process.execPath, ['--test'], {
      cwd: dir,
      timeout: 8_000,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, NO_COLOR: '1', NODE_NO_WARNINGS: '1' },
    });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: String(err?.stderr || err?.stdout || err?.message).slice(0, 300) };
  }
}
