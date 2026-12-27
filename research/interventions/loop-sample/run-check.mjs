import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { formatTestOutputForArm } from '../timeout-inflight-liveness-triage/triage.mjs';

const preload = fileURLToPath(new URL('preload.mjs', import.meta.url));
const background = fileURLToPath(new URL('async.mjs', import.meta.url));
export function run({ files, head }, sample, timeoutMs = 1000) {
  const cwd = mkdtempSync(join(tmpdir(), 'loop-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      assert(/^(src|test)\/[\w.-]+\.mjs$/.test(path));
      mkdirSync(join(cwd, dirname(path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
    }
    const args = [...(sample ? ['--import', sample === 'async' ? background : preload] : []), 'test/run-all.mjs'];
    const start = performance.now();
    const child = spawnSync(process.execPath, args, {
      cwd, env: {}, timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    const ms = Math.round(performance.now() - start);
    const timeout = child.error?.code === 'ETIMEDOUT';
    assert(timeout || (!child.error && child.status === 0), child.stderr || String(child.error));
    const text = child.stdout + child.stderr;
    const { suspectHunks } = formatTestOutputForArm({
      arm: 'inflight-span-liveness-hunk-triage', headFiles: head, currentFiles: files,
      runResult: { timedOut: timeout, output: text + (timeout ? '\nCommand timed out after 1 seconds' : '') },
    });
    const record = timeout && child.output[3] ? JSON.parse(child.output[3]) : {};
    const read = key => {
      const frames = record[key] ?? [];
      return frames.filter(loc => loc && Object.hasOwn(files, loc.file) && Number.isInteger(loc.line) &&
        loc.line > 0 && loc.line <= files[loc.file].split('\n').length);
    };
    return { timeout, text, ms, ...(timeout && child.signal !== 'SIGKILL' ? { completionRace: { status: child.status, signal: child.signal } } : {}), hunks: suspectHunks.map(h => h.path), captured: !!child.output[3],
      full: read('full'), tail: read('tail') };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
