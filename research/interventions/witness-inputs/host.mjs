import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { project } from './project.mjs';

// Keep the stock loop and its materialization steps at the same revision.
const root = new URL('../../../', import.meta.url);
const asModule = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
function source(name, hash) {
  const path = 'src/adapters/pi/' + name + '.mjs';
  const raw = execFileSync('git', ['show', '67942d193a330d674293496c3248f1fb803a82aa:' + path],
    { cwd: fileURLToPath(root), encoding: 'utf8' });
  assert.equal(createHash('sha256').update(raw).digest('hex'), hash);
  return raw.replace(/from '(\.[^']+)'/g, (_, relative) => "from '" + new URL(relative, new URL(path, root)).href + "'");
}
// Count just the commands for observation and root lookup. The identical
// patch application, dependency listing and check are outside that counter.
const obs = source('observations', '458be727ab7190a11cd80b11395bf05a5bb4c16cc4c3a7fd6c6ba5722ea5b123');
const observed = asModule(obs.replace('return execFileSync(\'git\', args, {', 'count++; return execFileSync(\'git\', args, {') +
  '\nlet count=0; export function reset(){ const n=count; count=0; return n; }');
const { runGit, reset } = await import(observed);
const original = source('isolated-review', 'b67689884b3a10cd83121b0c9c9e710119106fd5b37645a3cdfc0d01df51b6ce');
const isolated = original.replace(new URL('src/adapters/pi/observations.mjs', root).href, observed)
  .replace('const observation = captureGitObservation(absCwd,',
    'const fast = query(absCwd, Math.min(timeoutMs, STATUS_TIMEOUT_MS)); const observation = fast ?? captureGitObservation(absCwd,')
  .replace('const root = git\n', 'const root = fast ? fast.root : git\n');
assert(isolated.includes('const root = fast ? fast.root : git'));
const start = isolated.indexOf("run(containerPath, ['init', '--bare'");
const end = isolated.indexOf("run(repo, ['worktree', 'add'");
assert(start > 0 && end > start);
const hooked = asModule(isolated.slice(0, start) +
  'materialize(root, base, repo, () => {\n' + isolated.slice(start, end) + '\n});\n' +
  isolated.slice(end) + '\nlet materialize, query; export function install(fn, get) { materialize = fn; query = get; }');
const { install } = await import(hooked);
const witness = source('witness', 'e3706dd877cd4b69770d4a51db9780762ca32553394cb2834ca11b86efa706c1');
const location = new URL('src/adapters/pi/isolated-review.mjs', root).href;
const seam = 'const copy = await copyProject(';
assert.equal(witness.split(seam).length, 2);
const host = await import(asModule(witness.replace(location, hooked)
  .replace(seam, 'step();\n  ' + seam) + '\nlet step; export function advance(fn) { step = fn; }'));

function copy(from, to) {
  assert(!existsSync(to) && !existsSync(join(from, 'worktrees')));
  execFileSync('cp', [...(process.platform === 'darwin' ? ['-Rpc'] : ['-Rp', '--reflink=auto']), from, to]);
  assert(!existsSync(join(to, 'objects/info/alternates')));
}

// Only serial trusted batches. One disposable cache for this call, no global disk state.
let active = false;
export async function run(arm, probes, options, dir, update) {
  assert(!active && ['stock', 'base', 'project', 'both', 'tracked'].includes(arm));
  active = true;
  let cache, count = 0, hits = 0, fetched = 0, updateMs = 0;
  const seen = new Set();
  let roots = 0;
  reset();
  host.advance(() => {
    const start = performance.now();
    if (++count === 2) update();
    updateMs += performance.now() - start;
  });
  install((root, base, repo, fresh) => {
    assert.match(base, /^[0-9a-f]{40}$/);
    seen.add(repo);
    if (cache?.root === root && cache.base === base) {
      copy(cache.path, repo);
      hits++;
      return;
    }
    fresh();
    fetched++;
    if ((arm === 'base' || arm === 'both') && count < probes.length) {
      if (cache) rmSync(cache.outer, { recursive: true });
      const outer = mkdtempSync(join(dir, 'base-'));
      cache = { root, base, outer, path: join(outer, 'bare') };
      copy(repo, cache.path);
    }
  }, (cwd, limit) => {
    const narrow = ['stock','base'].includes(arm) ? null : project(cwd, limit, runGit);
    if (!narrow) roots++;
    if (arm === 'tracked') narrow.git.untracked_files = [];
    return narrow;
  });
  const start = performance.now();
  let result;
  try {
    result = await host.replayWitnesses({ witnesses: probes }, options);
  } finally {
    if (cache) rmSync(cache.outer, { recursive: true });
    active = false;
    host.advance(undefined);
    install(undefined);
  }
  const elapsedMs = performance.now() - start - updateMs;
  assert(!result.skipped, result.skipped);
  assert.equal(count, probes.length);
  assert.equal(seen.size, count);
  for (const probe of result.witnesses) assert.equal(probe.run.status, 'failed');
  return { elapsedMs, updateMs, hits, fetched, queries: roots + reset(), failed: result.witnesses.map(w => w.id) };
}
