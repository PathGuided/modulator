import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';

const revision = '95a06297484646877d7dc09375ae389e5ede57de';
const hosts = {
  dsh: ['dsh/plugin.mjs', 'DSH', (mod, env) => mod.resolveDshPluginConfig({}, env)],
  open: ['opencode/adapter.mjs', 'OPENCODE', (mod, env) => mod.resolveOpenCodePluginConfig({}, {}, env)],
  hook: ['claude-code/hook.mjs', 'CLAUDE', (mod, env) => mod.resolveHookConfig(env)],
};

export const panels = {
  singles: ['host', 'shared'],
  mixed: ['conflict', 'mask'],
  swap: ['conflict', 'reverse'],
  fallback: ['conflict', 'shared'],
  grid: ['host', 'shared', 'conflict', 'reverse', 'mask', 'empty', 'agreement', 'absent'],
};

function probe(mod, { host, field: [key, observable, a, b] }) {
  const [, prefix, invoke] = hosts[host];
  const local = prefix + '_MODULATOR_' + key, shared = 'MODULATOR_' + key;
  function read(x, y) {
    const env = {};
    if (x !== undefined) env[local] = x;
    if (y !== undefined) env[shared] = y;
    try { return invoke(mod, env)[observable]; }
    catch (err) {
      if (x === '' && new RegExp('^Invalid ' + prefix + '_MODULATOR_' + key).test(err.message)) return 'invalid';
      throw err;
    }
  }
  return {
    host: read(a), shared: read(undefined, b), conflict: read(a, b), reverse: read(b, a),
    mask: read('', b), empty: read(''), agreement: read(a, a), absent: read(),
  };
}

async function evaluate(cases, controls) {
  const root = mkdtempSync(join(tmpdir(), 'api-probe-'));
  try {
    const input = execFileSync('git', ['archive', revision, 'src', 'packs', 'schema', 'package.json'],
      { cwd: new URL('../../../', import.meta.url), maxBuffer: 24 << 20 });
    execFileSync('tar', ['-xf', '-'], { cwd: root, input });
    if (controls) {
      const load = host => import(pathToFileURL(join(root, 'src/adapters', hosts[host][0])).href);
      const { resolveOpenCodePluginConfig: open } = await load('open');
      const { resolveDshPluginConfig: dsh } = await load('dsh');
      const options = { stacks: ['rust'], disabledRules: ['missing-path'] };
      const combined = open({}, options, { OPENCODE_MODULATOR_STACK: 'go',
        OPENCODE_MODULATOR_DISABLE_RULES: 'edit-mismatch' });
      assert.deepEqual(open({}, options, {}).stacks, ['rust']);
      assert.deepEqual(open({}, options, {}).disabledRules, ['missing-path']);
      assert.deepEqual(combined.stacks, ['rust', 'go']);
      assert.deepEqual(combined.disabledRules, ['missing-path', 'edit-mismatch']);
      const review = { DSH_MODULATOR_REVIEW_DEPTH: '1' };
      assert.equal(dsh({ mode: 'silent' }, review).explicitMode, 'silent');
      assert.equal(dsh({ mode: 'silent' }, { ...review, DSH_MODULATOR_MODE: 'active' }).explicitMode, 'active');
    }
    const results = {};
    for (const [id, spec] of Object.entries(cases)) {
      const [relative] = hosts[spec.host];
      const path = join(root, 'src/adapters', relative);
      const source = readFileSync(path, 'utf8');
      assert.equal(source.split(spec.from).length, 2, id);
      const url = pathToFileURL(path).href;
      const good = probe(await import(url), spec);
      assert.deepEqual(good.conflict, good.host);
      assert.deepEqual(good.mask, good.empty);
      writeFileSync(path, source.replace(spec.from, () => '(' + spec.to + ')'));
      const candidate = probe(await import(url + '?' + id), spec);
      writeFileSync(path, source);
      const changes = panels.grid.filter(key => !equal(candidate[key], good[key]));
      results[id] = changes;
    }
    return results;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Restrict the archive worker to fixture HOME and the trusted public sources.
// Neither the program nor any environment values come from a model.
export function measure(phase) {
  const home = mkdtempSync(join(tmpdir(), 'probe-home-'));
  try {
    return JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), phase], {
      cwd: home, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, GIT_CONFIG_NOSYSTEM: '1' },
    }));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { candidates, calibration } = await import('./cases.mjs');
  const phase = process.argv[2];
  assert(['study', 'check'].includes(phase));
  console.log(JSON.stringify(await evaluate(phase === 'check' ? calibration : candidates, phase === 'check')));
}
