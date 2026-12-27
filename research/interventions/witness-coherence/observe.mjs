import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { captureGitObservation } from '../../../src/adapters/pi/observations.mjs';

// A conservative bound on these small, trusted fixture trees only. Never follow links.
export function files(root) {
  const hash = createHash('sha256');
  let bytes = 0, entries = 0;
  function walk(dir) {
    for (const name of readdirSync(dir).sort()) {
      if (dir === root && name === '.git') continue;
      if (++entries > 1000) throw new Error('entry cap');
      const path = join(dir, name);
      const st = lstatSync(path);
      if (st.isDirectory()) walk(path);
      else {
        if (!st.isFile() || (bytes += st.size) > 1024 * 1024) throw new Error('unsupported');
        hash.update(JSON.stringify([path.slice(root.length), st.mode & 0o111, st.size]));
        hash.update(readFileSync(path));
      }
    }
  }
  try {
    walk(root);
    return hash.digest('hex');
  } catch {
    return null;
  }
}

function gitStamp(head, diff) {
  return head && diff ? [head, diff].join('/') : null;
}

function rootStamp(root) {
  const git = captureGitObservation(root).git;
  return gitStamp(git?.head_sha, git?.diff_sha256);
}

// The hook exposes the workspace's existing observation, then schedules a
// fixture edit only after runProbe has returned and disposed its private copy.
let active;
export function before(root) {
  active.git.push(rootStamp(root));
}
export function capture(copy) {
  active.git.push(gitStamp(copy.head, copy.diff));
  active.tree.push(files(copy.path));
}
export function after(run) {
  active.status.push(run.status);
  active.change(active.status.length);
}

export function observe(change) {
  active = { change, git: [], tree: [], status: [] };
}

export function finish(root) {
  const { git, tree, status } = active;
  assert.deepEqual(status, ['passed', 'passed', 'passed']);
  git.push(rootStamp(root));
  tree.push(files(root));
  assert.equal(git.length, 5);
  assert.equal(tree.length, 4);
  // Store equality classes, never digests or paths.
  const classes = values => values.map(v => v === null ? null : values.indexOf(v));
  return { git: classes(git), tree: classes(tree) };
}

export function flags({ git, tree }) {
  const uncertain = values => values.includes(null) || new Set(values).size > 1;
  return {
    stock: false,
    endpoints: uncertain([git[0], git.at(-1)]),
    perCopy: uncertain(git),
    content: uncertain(tree),
  };
}

export async function session() {
  const target = new URL('../../../src/adapters/pi/witness.mjs', import.meta.url).href;
  const hooks = registerHooks({ load(url, context, next) {
    const result = next(url, context);
    if (url !== target) return result;
    let source = result.source.toString();
    function patch(needle, replacement) {
      assert.equal(source.split(needle).length, 2);
      source = source.replace(needle, replacement);
    }
    patch('return { path, remove };', 'return { path, remove, head: workspace.headSha, diff: workspace.diffSha256 };');
    patch('if (probe.relDest) {', 'if (!firstRun) study.capture(copy); if (probe.relDest) {');
    patch('for (const probe of found.witnesses) {', 'study.before(root); for (const probe of found.witnesses) {');
    const call = 'const run = await runProbe(probe, { root, baseSha, scratchDir, signal: limit, env, probeTimeoutMs });';
    patch(call, call + ' study.after(run);');
    return { ...result, source: 'import * as study from ' + JSON.stringify(import.meta.url) + ';\n' + source };
  } });
  try {
    return (await import('../../../src/harness/session.mjs')).runSession;
  } finally {
    hooks.deregister();
  }
}
