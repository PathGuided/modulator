import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startModulator } from '../../../src/harness/modulator.mjs';
import { compile, projects, project } from './projects.mjs';
import { preview } from './preview.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';

for (const [name, t] of Object.entries({ ...projects.pilot, ...projects.panel })) for (const model of Object.keys(ROUTES).slice(0, 2)) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'receivers-')));
  try {
    const cwd = join(root, 'project');
    execFileSync('git', ['init', '-q', cwd]);
    const { controller } = await startModulator({
      role: 'build', mode: 'active', model, sessionId: 'diagnostics', cwd, repoPath: cwd,
      stacks: [], fileTools: true, stateDir: join(root, 'state'), scratchDir: join(root, 'scratch'),
      reviewDepth: 0, reviewRunner() { assert.fail(); }, onWarning: console.error,
    });
    const spec = project(t);
    const text = compile(spec, spec.base) + '\nExit code 2';
    const event = { toolName: 'bash', toolCallId: 'check', input: { command: 'tsc --noEmit' } };
    assert(!(await controller.onToolCall(event))?.block);
    const changed = await controller.onToolResult({ ...event, content: [{ type: 'text', text }],
      exitCode: 2, isError: true, cancelled: false, timedOut: false, details: { truncation: { truncated: false } } });
    assert(changed?.isError);
    assert.equal(changed.content[0].text, preview(text, 'stock'));
    const examples = arm => preview(text, arm).match(/^\[L\d+\] .+error TS2339:.+$/gm);
    for (const arm of ['stock', 'spread', 'even', 'typed']) {
      assert.deepEqual(examples(arm), preview(compile(spec, spec.base), arm).match(/^\[L\d+\] .+error TS2339:.+$/gm));
    }
    console.log(name, model, 'active stock and example locations verified');
  } finally { rmSync(root, { recursive: true, force: true }); }
}
