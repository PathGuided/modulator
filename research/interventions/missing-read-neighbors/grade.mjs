import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listing } from './fixtures.mjs';

export function capture(arm, mode) {
  const home = mkdtempSync(join(tmpdir(), 'lookup-worker-'));
  try {
    const stdout = execFileSync(process.execPath, ['worker.mjs', arm, mode], {
      cwd: new URL('./', import.meta.url), encoding: 'utf8',
      env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, npm_config_offline: 'true', GIT_CONFIG_NOSYSTEM: '1' },
    });
    return JSON.parse(stdout);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export function grade([parent, , expected], row, arm) {
  const prefix = '[Modulator] That path does not exist. Nearby entries: ';
  const authorized = listing(parent);
  assert(authorized.includes(expected));
  assert.deepEqual(row.entries, arm === 'stock' ? [] : authorized.slice(0, 100));
  assert(row.message.startsWith(prefix));
  const suffix = row.message.slice(prefix.length);
  const names = suffix === '[unavailable]' ? [] : suffix.split(', ');
  assert(names.length <= 20 && names.every(name => row.entries.includes(name)));
  assert.equal(names.length, new Set(names).size);
  return { rank: names.indexOf(expected) + 1, bytes: Buffer.byteLength(row.message), count: names.length };
}
