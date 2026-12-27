import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureObservationsForEvent } from '../../../src/adapters/pi/observations.mjs';

export const layouts = JSON.parse(readFileSync(new URL('./layouts.json', import.meta.url)));
export const calibration = [
  { index: 0, request: 'libb.rs', intended: 'lib.rs' },
  { index: 1, request: 'dict_frozen.py', intended: 'frozen_dict.py' },
];

export function replay(layout, cases, visit) {
  const cwd = mkdtempSync(join(tmpdir(), 'nearby-'));
  try {
    const { names, path } = layout;
    assert.ok(path === '.' || path.split('/').every(p => /^[a-z0-9_-]+$/i.test(p)));
    const parent = join(cwd, path);
    mkdirSync(parent, { recursive: true });
    for (const name of names) {
      assert.match(name, /^[A-Za-z0-9_.-]+\/?$/);
      assert.ok(!['.', '..'].includes(name.replace(/\/$/, '')));
      if (name.endsWith('/')) mkdirSync(join(parent, name));
      else writeFileSync(join(parent, name), '');
    }
    for (const item of cases) {
      const { request, intended } = item;
      assert.ok(names.includes(intended) && !names.includes(request) && !names.includes(request + '/'));
      const file = path === '.' ? request : path + '/' + request;
      const output = 'ENOENT: no such file or directory, open ' + file;
      const observations = captureObservationsForEvent({ cwd, eventType: 'tool_result', role: 'build',
        tool: 'read', path: file, isError: true, outputExcerpt: output });
      const listing = observations.directory_listings[0];
      assert.equal(listing.path, path);
      assert.deepEqual(listing.entries, names.slice(0, 100));
      assert.equal(listing.truncated, names.length > 100);
      assert.deepEqual(observations.facts.nearby, names.slice(0, 40));
      visit(item, { type: 'tool_result', tool: 'read', path: file, is_error: true, output_excerpt: output, observations });
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Earlier probes deleted or swapped a character or dropped or exchanged
// underscore words. Exclude every request those probes could have used.
function earlier(names) {
  const seen = new Set(['cache_test.py', 'test_cashe.py', 'helper.rs', 'test_forward.py',
    'bash_test_completions.go', 'fish.go', 'funcs.py', 'bash_completions_V2_test.go']);
  for (const name of names) {
    const [stem, ext] = split(name);
    for (let i = 0; i < stem.length; i++) {
      seen.add(stem.slice(0, i) + stem.slice(i + 1) + ext);
      if (i) seen.add(stem.slice(0, i - 1) + stem[i] + stem[i - 1] + stem.slice(i + 1) + ext);
    }
    const parts = stem.split('_');
    for (let i = 0; i < parts.length; i++) {
      seen.add(parts.toSpliced(i, 1).join('_') + ext);
      if (i) seen.add(parts.toSpliced(i - 1, 2, parts[i], parts[i - 1]).join('_') + ext);
    }
  }
  return seen;
}

function split(name) {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? [name, ''] : [name.slice(0, dot), name.slice(dot)];
}

function variants(name) {
  const [stem, ext] = split(name);
  const parts = stem.split(/[-_]/);
  const at = Math.floor(stem.length / 2);
  const out = { repeat: stem.slice(0, at) + stem[at] + stem.slice(at) + ext };
  if (parts.length > 1 && parts.every(Boolean)) {
    const rotated = [...parts.slice(1), parts[0]];
    out.camel = rotated.map((word, i) => i ? word[0].toUpperCase() + word.slice(1) : word).join('') + ext;
    out.extra = parts.toSpliced(1, 0, 'old').join('_') + ext;
    const long = parts.findIndex(w => w.length >= 5);
    if (long >= 0) out.short = parts.with(long, parts[long].slice(0, 3)).join('_') + ext;
  }
  return out;
}

export function queries() {
  const tasks = [];
  for (let index = 2; index < layouts.length; index++) {
    const { names } = layouts[index];
    const exclude = earlier(names);
    const proposals = new Map();
    for (const intended of names) {
      if (intended.startsWith('.') || intended.endsWith('/')) continue;
      for (const [kind, request] of Object.entries(variants(intended))) {
        if (exclude.has(request) || names.includes(request) || names.includes(request + '/')) continue;
        const value = { kind, index, request, intended };
        proposals.set(request, proposals.has(request) ? null : value);
      }
    }
    tasks.push(...[...proposals.values()].filter(Boolean));
  }
  return Object.fromEntries(tasks.map((t, i) => ['q' + String(i + 1).padStart(3, '0'), t]));
}
