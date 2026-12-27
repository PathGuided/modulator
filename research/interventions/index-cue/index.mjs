import { execFileSync } from 'node:child_process';
import { randomBytes, createHmac } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const arms = ['direct', 'index', 'file', 'line', 'adjacent', 'prefix'];
const limit = 8192;
const token = (key, lines) => createHmac('sha256', key).update(JSON.stringify(lines)).digest('hex');
const git = (cwd, ...args) => execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
  cwd, stdio: 'pipe', maxBuffer: limit, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
});
const head = cwd => git(cwd, 'rev-parse', '--verify', 'HEAD^{commit}').toString().trim();
function lines(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!text.endsWith('\n') || /[\r\0]/.test(text)) throw new Error('Not LF text');
  return text.slice(0, -1).split('\n');
}
function working(cwd, file) {
  const path = join(cwd, file);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Unsupported path');
  return lines(readFileSync(path));
}
function blob(cwd, file, revision) {
  const data = revision ? git(cwd, 'ls-tree', '-z', revision, '--', file)
    : git(cwd, 'ls-files', '--stage', '-z', '--', file);
  const row = /^100644 (?:blob )?([0-9a-f]{40}(?:[0-9a-f]{24})?)( 0)?\t([^\0]+)\0$/.exec(data.toString());
  if (!row || row[3] !== file || !!row[2] === !!revision) throw new Error('Missing regular blob');
  return lines(git(cwd, 'cat-file', 'blob', row[1]));
}
function scope(key, text, i) {
  return {
    adjacent: token(key, [text[i - 1], text[i + 1]]),
    prefix: token(key, text.slice(0, i)),
  };
}

// Host-owned state only. Do not persist, print or attach fingerprints to messages.
export function enter(cwd, file) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(file)) return null;
  try {
    const revision = head(cwd);
    const base = blob(cwd, file, revision);
    const entry = working(cwd, file);
    if (entry.length !== base.length) return null;
    const key = randomBytes(32);
    const dirty = new Map();
    for (let i = 0; i < entry.length && dirty.size < 8; i++) {
      if (base[i] === entry[i] || !base[i].trim() || !entry[i].trim()) continue;
      dirty.set(i, { line: token(key, [entry[i]]), ...scope(key, entry, i) });
    }
    return { cwd, file, revision, key, dirty, whole: token(key, entry) };
  } catch { return null; }
}

// One authorized checkout, quiescent for each synchronous probe. The result
// describes the index at probe time only. A later read needs a fresh check.
export function cues(state, finding) {
  const out = Object.fromEntries(arms.map(a => [a, null]));
  if (!state || finding?.severity !== 'blocking' || finding.file !== state.file) return out;
  const { cwd, revision, key, file, dirty, whole } = state;
  const i = finding.line - 1;
  const prior = dirty.get(i);
  if (!prior || !Number.isSafeInteger(finding.line)) return out;
  try {
    if (head(cwd) !== revision) return out;
    const staged = blob(cwd, file);
    const base = blob(cwd, file, revision);
    const current = working(cwd, file);
    if (current[i] !== base[i]) return out;
    const at = j => ({ path: ':0:' + file, line: j + 1 });
    if (staged[i]?.trim() && staged[i] !== current[i]) out.direct = at(i);
    if (token(key, staged) === whole) {
      out.index = at(i);
      if (token(key, current.with(i, staged[i])) === whole) out.file = at(i);
    }
    const matches = staged.flatMap((s, j) => token(key, [s]) === prior.line ? [j] : []);
    if (matches.length !== 1) return out;
    const [j] = matches;
    out.line = at(j);
    const now = scope(key, current, i);
    const witness = scope(key, staged, j);
    for (const arm of ['adjacent', 'prefix']) {
      if (prior[arm] === witness[arm] && prior[arm] === now[arm]) out[arm] = at(j);
    }
  } catch { /* No cue without readable Git and worktree evidence. */ }
  return out;
}
