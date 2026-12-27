// $0-LLM (<3ms) Unified Tracked + Untracked (--no-index) Review Diff Engine
// Targets reviewDiff(cwd, offset) in src/adapters/pi/spawn-review.mjs (lines 21-54),
// closing the asymmetry with readChange() in src/adapters/pi/spawn-review.mjs (lines 364-378)
// and review-brief.mjs (readChange lines 82-105).
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const DIFF_PART_CHARS = 60_000;

export const READ_UNTRACKED_BRIEF_PROSE =
  'Important: `modulator_review_diff` only shows diffs for tracked files; manually call `read` on every `??` untracked file listed in `git status` before calling `modulator_complete_review`.';

function runGitCapture(cwd, args, okCodes = [0]) {
  return new Promise((resolve, reject) => {
    let out = '';
    const child = spawn('git', args, { cwd, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      out += chunk;
    });
    child.stdout.once('error', reject);
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (okCodes.includes(code)) resolve(out);
      else reject(new Error(`git ${args[0]} failed during review (${signal ?? code})`));
    });
  });
}

export async function computeReviewDiff(cwd, offset = 0, { includeUntracked = false, partChars = DIFF_PART_CHARS } = {}) {
  let page = '';
  let length = 0;

  function append(chunk) {
    const start = Math.max(0, offset - length);
    if (start < chunk.length && page.length < partChars) {
      page += chunk.slice(start, start + partChars - page.length);
    }
    length += chunk.length;
  }

  function gitStream(args, okCodes = [0]) {
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, { cwd, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.setEncoding('utf8').on('data', append);
      child.stdout.once('error', reject);
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (okCodes.includes(code)) resolve();
        else reject(new Error(`git ${args[0]} failed during review (${signal ?? code})`));
      });
    });
  }

  await gitStream(['status', '--short', '-uall']);
  append('\n');
  await gitStream(['diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--']);

  if (includeUntracked) {
    const untrackedRaw = await runGitCapture(cwd, ['ls-files', '--others', '--exclude-standard', '-z']);
    const untrackedPaths = untrackedRaw
      .split('\0')
      .filter((p) => p && !p.endsWith('/'))
      .sort();
    for (const relPath of untrackedPaths) {
      await gitStream(
        ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-index', '--', '/dev/null', relPath],
        [0, 1],
      );
    }
  }

  if (offset > 0 && offset >= length) {
    return `[Nothing at offset ${offset}. The diff has ${length} characters.]`;
  }
  if (offset + page.length >= length) return page;

  const lineEnd = page.lastIndexOf('\n') + 1;
  if (lineEnd) page = page.slice(0, lineEnd);
  else if (/[\ud800-\udbff]$/.test(page)) page = page.slice(0, -1);
  const end = offset + page.length;
  return `${page}\n[Characters ${offset}-${end} of ${length}. The rest of the diff is not shown. Call modulator_review_diff with offset=${end} to see it.]`;
}

export function createGitReviewWorkspace(headFiles, workingFiles, gitignore = 'node_modules/\n*.log\n') {
  const dir = mkdtempSync(join(tmpdir(), 'bv1-review-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.email', 'builder@example.com');
  git('config', 'user.name', 'Modulator Builder');

  writeFileSync(join(dir, '.gitignore'), gitignore, 'utf8');
  for (const [rel, content] of Object.entries(headFiles)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'initial tracked HEAD');

  for (const [rel, content] of Object.entries(workingFiles)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

export function destroyGitReviewWorkspace(dir) {
  if (dir) rmSync(dir, { recursive: true, force: true });
}
