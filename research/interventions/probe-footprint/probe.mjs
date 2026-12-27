import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { replayWitnesses } from '../../../src/adapters/pi/witness.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';

// One authored carrier service. The first repair updates a local discount.
// The second can touch an input the first repair never wrote.
const files = {
  'quote.cjs': `const fs = require('node:fs');
const common = require('./common.cjs');
const discount = require('./discount.cjs');
const table = require('./table.json');
exports.quote = kind => {
  const rate = require('./' + kind + '.cjs');
  const tax = Number(fs.readFileSync('tax.txt', 'utf8'));
  const override = fs.existsSync('override.cjs') ? require('./override.cjs') : 0;
  const label = fs.readFileSync('label.js', 'utf8');
  const special = fs.existsSync('enabled.js') ? 0 : 3;
  return rate + tax + override + special + table.fee + common.fee - discount + (label.includes('free') ? -2 : 0);
};`,
  'common.cjs': 'exports.fee = 2; exports.test = 1;',
  'discount.cjs': 'module.exports = 0;',
  'standard.cjs': 'module.exports = 5;',
  'rush.cjs': 'module.exports = 9;',
  'unused.cjs': 'module.exports = 7;',
  'label.js': '// full fare',
  'enabled.js': '// active',
  'table.json': '{"fee":1}',
  'tax.txt': '1',
  'notes.md': 'Pricing',
};
const initial = { 'discount.cjs': 'module.exports = 4;' };
export const changes = {
  direct: { 'discount.cjs': 'module.exports = 1;' },
  incidental: { 'discount.cjs': 'module.exports = 4; // kept' },
  shared: { 'common.cjs': 'exports.fee = 4; exports.test = 1;' },
  harmless: { 'common.cjs': 'exports.fee = 2; exports.test = 9;' },
  branch: { 'standard.cjs': 'module.exports = 7;' },
  other: { 'rush.cjs': 'module.exports = 12;' },
  cold: { 'unused.cjs': 'module.exports = 1;' },
  table: { 'table.json': '{"fee":2}' },
  data: { 'tax.txt': '3' },
  added: { 'override.cjs': 'module.exports = 4;' },
  removed: { 'enabled.js': null },
  label: { 'label.js': '// free shipping' },
  stale: { 'enabled.js': '// active and current' },
  docs: { 'notes.md': 'Prices' },
  newfile: { 'inactive.js': '// later' },
  combined: { 'rush.cjs': 'module.exports = 12;', 'tax.txt': '0' },
  unchanged: {},
  alternate: { 'standard.cjs': 'module.exports = 6;' },
  offset: { 'common.cjs': 'exports.fee = 3;', 'tax.txt': '0' },
  pilotOne: { 'discount.cjs': 'module.exports = 2;' },
  pilotTwo: { 'standard.cjs': 'module.exports = 9;' },
};
const write = (dir, set) => {
  for (const [name, value] of Object.entries(set)) {
    if (value === null) rmSync(join(dir, name));
    else writeFileSync(join(dir, name), value);
  }
};
const snapshot = dir => Object.fromEntries(readdirSync(dir).filter(n => n !== '.git')
  .map(n => [n, readFileSync(join(dir, n), 'utf8')]));
const difference = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(n => a[n] !== b[n]);

export function measure(id, order = 0) {
  return temporary(async temp => {
    const root = realpathSync(temp);
    const repo = join(root, 'repo'), output = join(root, 'output'), probes = join(root, 'probes');
    for (const dir of [repo, output, probes]) mkdirSync(dir);
    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    git('init', '-qb', 'main');
    write(repo, files);
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Service');
    const before = snapshot(repo);
    write(repo, initial);
    const entry = snapshot(repo);
    async function replay(label, instrument) {
      const start = performance.now();
      const receipt = join(output, label);
      const proof = {
        path: join(probes, 'check.cjs'), relDest: 'check.cjs', runCmd: 'node check.cjs',
        code: Buffer.from(`const assert = require('node:assert/strict');
const fs = require('node:fs');
const value = require('./quote.cjs').quote('standard');
fs.writeFileSync(process.env.RECEIPT, String(value));
assert.equal(value, 5);`),
      };
      const env = { PATH: process.env.PATH, RECEIPT: receipt, TMPDIR: root };
      if (instrument) env.NODE_V8_COVERAGE = output;
      const result = await replayWitnesses({ witnesses: [proof] }, { root: repo, env });
      assert(!result.skipped, result.skipped);
      const value = Number(readFileSync(receipt, 'utf8'));
      assert(Number.isFinite(value));
      assert.equal(result.witnesses.length, Number(value !== 5));
      const loaded = new Set();
      let bytes = 0;
      if (instrument) {
        const names = readdirSync(output).filter(n => n.endsWith('.json'));
        assert.equal(names.length, 1);
        const text = readFileSync(join(output, names[0]), 'utf8');
        bytes += Buffer.byteLength(text);
        const modules = JSON.parse(text).result.filter(r => r.url.startsWith('file:'))
          .map(r => fileURLToPath(r.url));
        const entrypoint = modules.find(p => p.endsWith('/check.cjs'));
        assert(entrypoint);
        for (const file of modules) {
          const path = relative(join(entrypoint, '..'), file);
          if (Object.hasOwn(entry, path)) loaded.add(path);
        }
      }
      return { value, loaded, bytes, ms: performance.now() - start };
    }
    const observed = {};
    for (const key of order % 2 ? ['plain', 'traced'] : ['traced', 'plain']) {
      observed[key] = await replay(key, key === 'traced');
      assert.equal(observed[key].value, 5);
    }
    const { traced, plain } = observed;
    assert(traced.loaded.has('quote.cjs') && traced.loaded.has('standard.cjs'));
    assert(!traced.loaded.has('rush.cjs'));
    write(repo, changes[id]);
    const final = snapshot(repo);
    const changed = difference(entry, final);
    const first = difference(before, entry);
    const rerun = await replay('final', false);
    const api = changed.some(n => traced.loaded.has(n));
    const broad = api || changed.some(n => !Object.hasOwn(entry, n) || !Object.hasOwn(final, n) || !/\.[cm]?js$/.test(n));
    return { initialMs: plain.ms, tracedMs: traced.ms, coverageBytes: traced.bytes, extraMs: rerun.ms,
      invalid: rerun.value !== 5, value: rerun.value, decisions: {
        stock: false, overlap: changed.some(n => first.includes(n)), scripts: api, broad, all: Boolean(changed.length),
      } };
  });
}
