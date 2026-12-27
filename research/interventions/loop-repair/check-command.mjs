import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { editable } from './projects.mjs';

export const command = 'node test/run.mjs';
const preload = process.env.SAMPLER ?? fileURLToPath(new URL('../loop-sample/async.mjs', import.meta.url));

for (const [path, digest] of [
  [preload, 'cc9a7815234b334f3229da37621097123a906ede6247aa6224ed13fe9a597b31'],
  [join(dirname(preload), 'sample.mjs'), 'fda1ab8cfdae9344808e258d2157e257d1328785ef4f18056c86ef8182efefd5'],
]) assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), digest);

// Only fixed source and whitelisted data reach the process.
function canonical(original, text) {
  const values = JSON.parse(text);
  const fields = Object.keys(JSON.parse(original));
  if (!values || Array.isArray(values) || typeof values !== 'object' ||
    !Object.keys(values).every(k => fields.includes(k))) throw Error('Invalid keys');
  for (const v of Object.values(values)) {
    if (fields.includes('live') ? !(Number.isInteger(v) && v >= 0 && v <= 1000)
      : ![...fields, 'west', 'east'].includes(v)) throw Error('Invalid value');
  }
  return JSON.stringify(values);
}

export function check(spec, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'check-'));
  try {
    for (const [p, text] of Object.entries(spec.files)) {
      mkdirSync(dirname(join(cwd, p)), { recursive: true });
      let safe = text;
      if (editable(p)) {
        try { safe = canonical(text, files[p]); }
        catch { return { content: 'Invalid settings in ' + p, error: true }; }
      }
      writeFileSync(join(cwd, p), safe);
    }
    const r = spawnSync(process.execPath, ['--import', preload, 'test/run.mjs'], {
      cwd, env: {}, timeout: 1000, killSignal: 'SIGKILL', encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    const timeout = r.error?.code === 'ETIMEDOUT';
    if (r.error && !timeout) throw r.error;
    if (timeout) {
      const frames = r.output[3] ? JSON.parse(r.output[3]).tail : [];
      const top = frames.filter(f => Object.hasOwn(spec.files, f.file));
      return { timeout, content: 'Killed after 1 s.', frames: top };
    }
    if (r.status !== 0 && !r.stderr.includes('AssertionError')) throw Error('Unexpected sandbox failure');
    return { timeout, passed: r.status === 0,
      content: r.status === 0 ? r.stdout + 'Exit code 0' : 'Integration assertion failed. Exit code 1' };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

export function render(result, arm) {
  const shown = arm === 'sample' && result.frames?.length > 0;
  return result.content + (shown ? '\nCPU sample near timeout (hot frame first): ' +
    result.frames.map(f => f.file + ':' + f.line).join(' ← ') : '');
}
