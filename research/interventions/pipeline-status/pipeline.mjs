import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runBash } from '../../../src/harness/bash.mjs';

export const plain = 'node verify.mjs';
export const filtered = plain + ' 2>&1 | tail -25';

// Keep the status separate from model-visible output and under the same
// process-group timeout as the plain and filtered checks.
const measured = '{\n' + filtered + '\nprintf "%s %s\\n" "$?" "${PIPESTATUS[*]}" >&3\n} 3>pipeline.status 2>pipeline.stderr';

export async function execute(task, files, arm, command) {
  if (command !== plain && command !== filtered) return { error: true, content: 'Only the two project checks are available.' };
  const cwd = mkdtempSync(join(tmpdir(), 'pipeline-'));
  try {
    for (const name of ['accounts.json', 'tiers.json']) writeFileSync(join(cwd, name), files[name]);
    const program = readFileSync(new URL('./verify.mjs', import.meta.url), 'utf8');
    const args = [task.field, task.tier, task.next].map(String);
    writeFileSync(join(cwd, 'verify.mjs'), 'process.argv.push(...' + JSON.stringify(args) + ');\n' + program);
    const piped = command === filtered;
    const check = !piped ? plain : arm === 'measured' ? measured : filtered;
    const run = await runBash({ cwd, command: check, timeoutS: 120 });
    assert(!run.timedOut, 'Project check timed out after 120 seconds');
    assert(!run.truncated && [0, 1].includes(run.exitCode));
    const result = { error: run.exitCode !== 0, content: run.text + (run.exitCode === 0 ? '\nExit code 0' : '') };
    if (!piped) return result;
    assert.equal(run.exitCode, 0);
    if (arm === 'label') result.content += '\nPipeline status: node unknown, tail 0.';
    if (arm === 'measured') {
      assert.equal(readFileSync(join(cwd, 'pipeline.stderr'), 'utf8'), '');
      const status = readFileSync(join(cwd, 'pipeline.status'), 'utf8');
      const [, node, tail] = /^0 ([01]) (0)\n$/.exec(status);
      result.content += '\nPipeline status: node ' + node + ', tail ' + tail + '.';
    }
    return result;
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
