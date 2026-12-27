import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const verifier = fileURLToPath(new URL('./verify.mjs', import.meta.url));
const groups = ['assets', 'billing', 'catalog', 'orders', 'users'];

export const calibration = {
  welcome: { format: 'pairs', group: 0, row: 0, unique: true },
  receipt: { format: 'diff', group: 1, row: 23, context: 18 },
};

function letters(i) {
  return String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
}

// Independent rendering of the records the faulty version changed.
export function report({ format, group, row, context = 3, unique = false, decoy = false,
  second = false, change = 'type', burst = false }, clean = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'contracts-'));
  try {
    for (const side of ['client', 'service']) mkdirSync(join(cwd, side));
    const evidence = [];
    for (const [n, name] of groups.entries()) {
      const client = [], service = [];
      for (let i = 0; i < 60; i++) {
        const id = unique ? letters(i) : i;
        const expected = { path: '/v1/' + name + '/' + id, type: 'string', limit: 100, required: true };
        if (decoy && n === 0 && i === 15) expected.note = 'MISMATCH resolved in previous build';
        const actual = { ...expected };
        const active = (n === group && (i === row || (burst && i === row + 1))) ||
          (second && n === group + 1 && i === row);
        if (!clean && active) {
          if (change === 'type') actual.type = 'number';
          if (change === 'limit') actual.limit = 50;
          if (change === 'presence') actual.required = false;
        }
        const a = JSON.stringify(expected), b = JSON.stringify(actual);
        client.push(a);
        service.push(b);
        if (active && !clean) {
          assert.notEqual(a, b);
          evidence.push(...(format === 'diff' ? ['-' + a, '+' + b] : ['Expected: ' + a, 'Actual: ' + b]));
        }
      }
      for (const [dir, rows] of [['client', client], ['service', service]]) {
        writeFileSync(join(cwd, dir, name + '.jsonl'), rows.join('\n') + '\n');
      }
    }
    const { stdout, stderr, status } = spawnSync(process.execPath, [verifier, format, String(context)], {
      cwd, encoding: 'utf8', env: { HOME: cwd, PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1' },
    });
    assert.equal(stderr, '');
    assert.equal(status, clean ? 0 : 1);
    assert(stdout.length <= 65536 && Buffer.byteLength(stdout) >= 16384);
    assert(clean || evidence.length > 0 && covers(stdout, evidence));
    return { text: stdout + (clean ? '' : '\nExit code 1'), evidence };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function covers(preview, evidence) {
  const visible = new Set(preview.split('\n').map(s => s.replace(/^L\d+ /, '')));
  return evidence.length > 0 && evidence.every(line => visible.has(line));
}

export const histories = {
  'dev-js-01': { format: 'diff', group: 2, row: 17, context: 16, change: 'presence' },
  'dev-js-02': { format: 'diff', group: 1, row: 9, context: 35, change: 'limit' },
  'dev-js-03': { format: 'diff', group: 3, row: 56, context: 30 },
  'dev-js-04': { format: 'diff', group: 2, row: 34, context: 24, unique: true },
  'dev-js-05': { format: 'diff', group: 1, row: 28, context: 20, change: 'limit', burst: true },
  'dev-js-06': { format: 'diff', group: 3, row: 43, context: 6, unique: true, change: 'presence' },
  'dev-js-07': { format: 'diff', group: 1, row: 48, context: 25, second: true },
  'dev-js-08': { format: 'diff', group: 2, row: 38, context: 25, decoy: true },
  'dev-js-09': { format: 'pairs', group: 2, row: 39, unique: true, change: 'limit' },
  'dev-js-10': { format: 'pairs', group: 1, row: 51 },
  'dev-js-11': { format: 'pairs', group: 3, row: 7, change: 'limit' },
  'dev-js-12': { format: 'pairs', group: 3, row: 22, burst: true, change: 'presence' },
  'dev-js-13': { format: 'pairs', group: 2, row: 17, change: 'presence', second: true },
  'dev-js-14': { format: 'pairs', group: 4, row: 59, change: 'limit' },
};
