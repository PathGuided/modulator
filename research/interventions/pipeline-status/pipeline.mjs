import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runBash } from '../../../src/harness/bash.mjs';

export const plain = 'node verify.mjs';
export const filtered = plain + ' 2>&1 | tail -25';

export async function execute(task, files, arm, command) {
  if (command !== plain && command !== filtered) return { error: true, content: 'Only the two project checks are available.' };
  const cwd = mkdtempSync(join(tmpdir(), 'pipeline-'));
  try {
    for (const name of ['accounts.json', 'tiers.json']) writeFileSync(join(cwd, name), files[name]);
    const program = readFileSync(new URL('./verify.mjs', import.meta.url), 'utf8');
    const args = [task.field, task.tier, task.next].map(String);
    writeFileSync(join(cwd, 'verify.mjs'), 'process.argv.push(...' + JSON.stringify(args) + ');\n' + program);
    const piped = command === filtered;
    const pair = piped && arm === 'measured' ? probe(cwd) : null;
    const run = pair ?? await runBash({ cwd, command: piped ? filtered : plain });
    assert(!run.timedOut && !run.truncated && [0, 1].includes(run.exitCode));
    const result = { error: run.exitCode !== 0, content: run.text + (run.exitCode === 0 ? '\nExit code 0' : '') };
    if (!piped) return result;
    assert.equal(run.exitCode, 0);
    if (arm === 'label') result.content += '\nPipeline status: node unknown, tail 0.';
    if (arm === 'measured') {
      result.content += '\nPipeline status: node ' + pair.node + ', tail ' + pair.tail + '.';
    }
    return result;
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

function probe(cwd) {
  const command = filtered + '\nprintf "%s %s\\n" "$?" "${PIPESTATUS[*]}" >&3';
  const proc = spawnSync('bash', ['-c', command], { cwd, env: { PATH: process.env.PATH },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
  assert.equal(proc.status, 0);
  assert.equal(proc.stderr, '');
  const [, node, tail] = /^0 ([01]) (0)\n$/.exec(proc.output[3]);
  return { node, tail, exitCode: Number(tail), text: proc.stdout };
}
