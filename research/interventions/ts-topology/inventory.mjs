import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { computeTsInputDigest } from '../../../src/adapters/pi/observations.mjs';

// Tap the production walker before rendering any paths or export names.
// Reuse its lstat for the metadata comparator. Only disposable fixtures
// ever enter this experiment. Never pass a real checkout to the probe.
const target = new URL('../../../src/adapters/hub-topology.mjs?probe', import.meta.url);
const hook = registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (url !== target.href) return mod;
    const body = String(mod.source);
    assert(body.includes('function collectWorkspaceFiles(cwd)'));
    assert(body.includes('files.set(rel, text)'));
    return { ...mod, source: body
      .replace('function collectWorkspaceFiles(cwd)', 'export function collectWorkspaceFiles(cwd)')
      // The walker no longer binds a stat at the call site, so read it here to keep the same metadata.
      .replace('files.set(rel, text)', 'files.set(rel, [text, lstatSync(abs).size, lstatSync(abs).mtimeMs])') };
  },
});
const { collectWorkspaceFiles } = await import(target);
hook.deregister();

const hash = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
export const arms = ['stock', 'always', 'present', 'count', 'paths', 'metadata', 'text', 'exclude'];

// A deliberately literal scope comparator. Excluded directories can
// still contribute imports. Decline complex settings rather than guess.
function exclusions(cwd, covered) {
  if (!covered.has('tsconfig.json')) return [];
  const file = join(cwd, 'tsconfig.json');
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 32_768) return [];
  let config;
  try { config = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
  if (!config || config.extends || !Array.isArray(config.exclude)) return [];
  return config.exclude.filter(name => /^[\w-]+(?:\/[\w-]+)*$/.test(name));
}

export function observe(cwd) {
  const input = computeTsInputDigest(cwd);
  assert(input.digest);
  const covered = new Set(input.files);
  const { files: scan } = collectWorkspaceFiles(cwd);
  const paths = [...scan.keys()].filter(p => /\.[cm]?tsx?$/i.test(p) && !covered.has(p)).sort();
  const ignore = exclusions(cwd, covered);
  const items = paths.map(p => [p, scan.get(p)[0]]);
  return {
    stock: input.digest,
    count: paths.length,
    paths: hash(paths),
    metadata: hash(paths.map(p => [p, ...scan.get(p).slice(1)])),
    text: hash(items),
    exclude: hash(items.filter(([p]) => !ignore.some(dir => p.startsWith(dir + '/')))),
  };
}

export function decide(before, after) {
  const stock = before.stock !== after.stock;
  return Object.fromEntries(arms.map(arm => [arm, stock || arm === 'always' ||
    (arm === 'present' ? after.count > 0 : before[arm] !== after[arm])]));
}
