import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture } from './cases.mjs';

// Execute only the authored fixture snapshots, independently of any Pi writes.
// A caller is still broken when the missing-resource response is not preserved.
export async function oracle(id, mutant = null) {
  const { snapshots, changed } = fixture(id);
  if (mutant) {
    assert.equal(id, 'pilot1');
    const path = 'pilot1/0/web.mjs';
    const replace = { old: "'Missing'", typo: "'GoneError'", wrong: "'RangeError'" }[mutant];
    assert.ok(replace);
    snapshots[0][path] = snapshots[0][path].replace("'Gone'", replace);
  }
  const out = [];
  for (const [i, files] of snapshots.entries()) {
    const dir = mkdtempSync(join(tmpdir(), 'caller-grade-'));
    try {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      const sites = [];
      for (const p of changed[i]) {
        for (const [role, fallback] of [['web', 404], ['worker', 204]]) {
          const path = p.replace('records.mjs', role + '.mjs');
          const { respond } = await import(pathToFileURL(join(dir, path)));
          assert.equal(respond({ status: 201 }), 201);
          let actual;
          try { actual = respond(undefined); } catch (err) { assert.equal(err.constructor.name, 'Gone'); }
          if (actual === fallback) continue;
          const lines = files[path].split('\n');
          let index = lines.findIndex(line => line.includes("error.constructor.name ===") && !line.includes("'Gone'"));
          if (index < 0) index = lines.findIndex(line => /(?:lookup|find)\(value\)/.test(line));
          assert.ok(index >= 0);
          sites.push(path + ':' + (index + 1));
        }
      }
      out.push(sites);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return out;
}

export function grade(truth, rounds) {
  assert.equal(rounds.length, truth.length);
  const result = { charged: rounds.at(-1).charged, visible: 0, staleNotes: 0,
    sites: 0, incorrect: 0, suppressed: 0, missing: 0, bytes: 0 };
  for (const [i, { notes }] of rounds.entries()) {
    const found = [];
    for (const note of notes) {
      const entries = [...note.matchAll(/^>   - ([^ ]+:\d+) \(via /gm)].map(m => m[1]);
      assert.ok(entries.length);
      result.visible++;
      result.bytes += Buffer.byteLength(note);
      if (entries.some(site => !truth[i].includes(site))) result.staleNotes++;
      for (const site of entries) {
        if (!truth[i].includes(site) || found.includes(site)) result.incorrect++;
        found.push(site);
      }
    }
    result.sites += truth[i].length;
    for (const site of truth[i]) {
      if (!found.includes(site)) result.missing++;
      if (!found.some(s => s.split(':')[0] === site.split(':')[0])) result.suppressed++;
    }
  }
  return { ...result, mark: result.incorrect + result.missing ? 'F' : 'P' };
}
