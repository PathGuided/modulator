import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Instrument one materialization call site in the real serial replay loop.
// The source fingerprint and shapes are from 2fc43ada.
const url = new URL('../../../src/adapters/pi/witness.mjs', import.meta.url);
const source = readFileSync(url, 'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'),
  'e3706dd877cd4b69770d4a51db9780762ca32553394cb2834ca11b86efa706c1');
const call = 'const copy = await copyProject(';
assert.equal(source.split(call).length, 2);
const inline = source.replace(/from '(\.[^']+)'/g, (_, path) => "from '" + new URL(path, url).href + "'")
  .replace(call, 'const copy = await allocate(') +
  '\nlet allocate; export function inject(fn) { allocate = fn; } export { copyProject };';
const host = await import('data:text/javascript;base64,' + Buffer.from(inline).toString('base64'));

function clone(path, signal) {
  const from = dirname(path);
  const outer = mkdtempSync(join(dirname(from), 'private-'));
  const dest = join(outer, 'copy');
  const remove = () => rmSync(outer, { recursive: true, force: true });
  try {
    signal.throwIfAborted();
    const flags = process.platform === 'darwin' ? ['-Rpc'] : ['-Rp', '--reflink=auto'];
    execFileSync('cp', [...flags, from, dest]);
    const cwd = join(dest, 'worktree');
    const privateDir = 'repo.git/worktrees/worktree';
    const gitfile = 'worktree/.git';
    // Never invoke Git on the unrelocated copy. Never edit a builder pointer.
    for (const [name, prefix, target] of [[gitfile, 'gitdir: ', privateDir], [privateDir + '/gitdir', '', gitfile]]) {
      const file = join(dest, name);
      const stat = lstatSync(file);
      assert(stat.isFile() && stat.nlink === 1 && realpathSync(file) === file);
      assert.equal(readFileSync(file, 'utf8'), prefix + join(from, target) + '\n');
      writeFileSync(file, prefix + join(dest, target) + '\n');
    }
    const paths = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-toplevel'],
      { cwd, encoding: 'utf8' }).trimEnd().split('\n').map(p => realpathSync(p));
    assert.deepEqual(paths, [join(dest, privateDir), join(dest, 'repo.git'), cwd]);
    assert(!existsSync(join(dest, 'repo.git/objects/info/alternates')));
    return { path: cwd, remove };
  } catch (e) {
    remove();
    throw e;
  }
}

// Serial research runner only. Keep the instrumented module out of production.
let busy = false;
export async function replay(arm, witnesses, options, change) {
  assert(!busy);
  busy = true;
  let seed, builds = 0, copies = 0, n = 0;
  const seen = new Set();
  host.inject(async args => {
    n++;
    if (n === 2) change();
    async function fresh() {
      builds++;
      return host.copyProject(args);
    }
    let checkout;
    if (arm === 'stock' || witnesses.length === 1) checkout = await fresh();
    else {
      seed ??= await fresh();
      if (arm === 'shared' || n === witnesses.length) checkout = { path: seed.path, remove() {} };
      else {
        assert.equal(arm, 'template');
        checkout = clone(seed.path, args.signal);
        copies++;
      }
    }
    seen.add(checkout.path);
    return checkout;
  });
  const start = performance.now();
  let result;
  try {
    result = await host.replayWitnesses({ witnesses }, options);
  } finally {
    host.inject(undefined);
    await seed?.remove();
    busy = false;
  }
  const elapsedMs = performance.now() - start;
  assert(!result.skipped, result.skipped);
  assert.equal(n, witnesses.length);
  for (const probe of result.witnesses) assert.equal(probe.run.status, 'failed');
  return { elapsedMs, builds, copies, distinct: seen.size, failed: result.witnesses.map(w => w.id) };
}
