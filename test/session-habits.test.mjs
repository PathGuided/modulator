import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareHabits, sessionHabits } from '../src/distill/habits.mjs';
import { codexScriptActions, importSession, shellActions, toolActions } from '../src/distill/session-import.mjs';
import { runCli } from '../src/cli/modulator.mjs';

const kinds = a => a.map(x => x.kind);
function load(t, rows) {
  const dir = mkdtempSync(join(tmpdir(), 'habits-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 's.jsonl'); writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n')); return importSession(file);
}

test('counts each operation in a shell command, not text inside quotes or heredocs', () => {
  assert.deepEqual(kinds(shellActions("cd app && rg -n 'a; b && c' src; sed -n 1,9p x.ts 2>/dev/null; git diff --stat; npm test")), ['lookup', 'lookup', 'diff', 'check']);
  assert.deepEqual(kinds(shellActions("cat > src/a.ts <<'EOF'\nnpm test; ls\nEOF")), ['script_edit']);
  assert.deepEqual(kinds(shellActions("python3 - <<'PY'\nPath('a').write_text('x')\nPY")), ['shell', 'script_edit']);
});

test('reads commands and patches out of a Codex script', () => {
  assert.deepEqual(kinds(codexScriptActions('await eval(load("w"))(`ls src; rg foo`)')), ['lookup', 'lookup']);
  assert.deepEqual(kinds(codexScriptActions('await eval(load("w"))("rg \\"a\\" src\\nnpm test")')), ['lookup', 'check']);
  assert.deepEqual(kinds(codexScriptActions("await eval(load('w'))(load('p')+`cat a`)")), ['lookup']);
  assert.deepEqual(kinds(codexScriptActions('text(await tools.exec_command({cmd:"ls && git diff"}))')), ['lookup', 'diff']);
  assert.deepEqual(codexScriptActions('text(await tools.apply_patch("*** Begin Patch\\n*** Update File: src/a.ts\\n@@\\n+x\\n*** End Patch"))').map(x => [x.kind, x.path]), [['edit', 'src/a.ts']]);
  assert.deepEqual(codexScriptActions('text(await tools.apply_patch(`*** Begin Patch\n*** Update File: src/a.ts\n@@\n+x\n*** End Patch`))').map(a => [a.kind, a.path]), [['edit', 'src/a.ts']]);
});

test('imports each agent format into the same turns', t => {
  const claude = load(t, [
    { type: 'assistant', sessionId: 's', message: { id: 'm1', model: 'm', content: [{ type: 'tool_use', id: 'a', name: 'Read', input: { file_path: 'a' } }] } },
    { type: 'assistant', sessionId: 's', message: { id: 'm1', model: 'm', content: [{ type: 'tool_use', id: 'b', name: 'Edit', input: { file_path: 'a' } }] } },
    { type: 'user', sessionId: 's', message: { content: [{ type: 'tool_result', tool_use_id: 'b', is_error: true }] } }]);
  const codex = load(t, [
    { type: 'turn_context', payload: { model: 'm' } },
    { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'a', arguments: '{"cmd":"cat a"}' } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'b', input: '*** Update File: a' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'b', output: '{"exit_code":1}' } }]);
  const pi = load(t, [{ type: 'message', message: { role: 'assistant', model: 'm', content: [{ type: 'toolCall', id: 'a', name: 'read', arguments: { path: 'a' } }, { type: 'toolCall', id: 'b', name: 'edit', arguments: { path: 'a' } }] } },
    { type: 'message', message: { role: 'toolResult', toolCallId: 'b', isError: true } }]);
  const agy = load(t, [{ step_index: 1, type: 'PLANNER_RESPONSE', model: 'm', tool_calls: [{ name: 'read_file', args: {} }, { name: 'edit_file', args: {} }] }]);
  for (const s of [claude, codex, pi, agy]) { assert.equal(s.model, 'm'); assert.deepEqual(s.turns.map(x => kinds(x.actions)), [['lookup', 'edit']], s.source); }
  for (const s of [claude, codex, pi]) assert.equal(s.turns[0].actions[1].ok, false, s.source);
});

test('reports what happened after the last edit and retries without a change', () => {
  const turn = (...a) => ({ actions: a.map(([kind, command, ok]) => ({ kind, command, ok })) });
  const s = { model: 'm', source: 'pi', turns: [turn(['lookup']), turn(['lookup']), turn(['check', 'npm test', false]), turn(['check', 'npm test', false]), turn(['edit']), turn(['check', 'npm test', true])] };
  const h = sessionHabits(s, { minTurns: 1 });
  assert.equal(h.blind_retries, 1); assert.equal(h.serial_lookups, 1); assert.equal(h.checked_last_edit, true); assert.equal(h.read_own_diff, false);
  assert.equal(compareHabits([s, null], { minTurns: 1 })[0].sessions, 1);
});

test('reads an Antigravity command saved as a JSON string', () => {
  assert.deepEqual(kinds(toolActions('run_command', { CommandLine: '"rg \\"a b\\" src && npm test"' })), ['lookup', 'check']);
});

test('distill habits prints counts without session content and reports files it cannot read', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'habits-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const good = join(dir, 'good.jsonl'), bad = join(dir, 'bad.jsonl');
  const call = (name, args) => JSON.stringify({ type: 'message', message: { role: 'assistant', model: 'm', content: [{ type: 'toolCall', id: 'x', name, arguments: args }] } });
  writeFileSync(good, [call('bash', { command: 'cat secret-file' }), call('edit', { path: 'secret-file' }), call('bash', { command: 'npm test' })].join('\n'));
  writeFileSync(bad, '{"hello":1}\n');
  let stdout = '';
  const code = await runCli(['distill', 'habits', good, bad, '--min-turns', '1', '--json'], { stdout: s => { stdout += s; }, stderr: () => {} });
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.deepEqual([report.compared, report.unrecognized, report.left_out], [1, 1, 0]);
  assert.equal(report.groups[0].check_after_last_edit, 1);
  assert.ok(!stdout.includes('secret-file'));
});
