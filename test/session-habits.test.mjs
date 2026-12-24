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
  assert.deepEqual(kinds(shellActions("python3 - <<'PY'\nPath('a').write_text('x')\nPY")), ['script_edit']);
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
  const call = (name, args) => JSON.stringify({ type: 'message', message: { role: 'assistant', model: '/secret-file/\u001b', content: [{ type: 'toolCall', id: 'x', name, arguments: args }] } });
  writeFileSync(good, [call('bash', { command: 'cat secret-file' }), call('edit', { path: 'secret-file' }), call('bash', { command: 'npm test' })].join('\n').replaceAll('"type":', '"type": '));
  writeFileSync(bad, '{"hello":1}\n');
  let stdout = '';
  const code = await runCli(['distill', 'habits', good, bad, dir, '--min-turns', '1', '--json'], { stdout: s => { stdout += s; }, stderr: () => {} });
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.deepEqual([report.compared, report.unrecognized, report.left_out], [1, 2, 0]);
  assert.equal(report.groups[0].check_after_last_edit, 1);
  assert.ok(!stdout.includes('secret-file'));
  assert.equal(report.groups[0].group, 'unknown (pi)');
});

// node --test --test-name-pattern='ordered operations' test/session-habits.test.mjs
test('ordered operations separate executed commands from quoted data and patch text', () => {
  assert.deepEqual(kinds(shellActions("rg 'cat > a'; cat a > b; npm test; git diff")),
    ['lookup', 'script_edit', 'check', 'diff']);
  assert.deepEqual(kinds(shellActions("cat > 'src/a b' <<EOF\ncat > x\nEOF\nnpm test")), ['script_edit', 'check']);
  const script = 'await tools.exec_command({cmd:"cat a"}); await tools.apply_patch("*** Begin Patch\\n*** Update File: a\\n+{cmd:\'npm test\'}\\n*** End Patch"); await tools.exec_command({cmd:"git diff"})';
  assert.deepEqual(kinds(codexScriptActions(script)), ['lookup', 'edit', 'diff']);
});

// node --test --test-name-pattern='shell classification' test/session-habits.test.mjs
test('shell classification uses the command in a branch or loop and ignores tool names in arguments', () => {
  assert.deepEqual(kinds(shellActions('cat vitest.config.ts; grep plugin eslint.config.js; git add vitest.config.ts; npm install -D eslint')),
    ['lookup', 'lookup', 'shell', 'shell']);
  assert.deepEqual(kinds(shellActions('echo hi > a; printf x >> b; if npm test; then git diff; fi; for f in a b; do cat $f; done')),
    ['script_edit', 'script_edit', 'check', 'diff', 'lookup']);
});

// node --test --test-name-pattern='rejected edits' test/session-habits.test.mjs
test('rejected edits and process polling cannot establish or move the last edit', () => {
  const rejected = { actions: [...toolActions('edit', { path: 'a' }, false), ...toolActions('write_stdin', { session_id: 1 })] };
  assert.equal(sessionHabits({ turns: [rejected] }, { minTurns: 1 }), null);
  const turns = [{ actions: shellActions('cat a > b; npm test') }, rejected];
  assert.equal(sessionHabits({ turns }, { minTurns: 1 }).checked_last_edit, true);
});

// node --test --test-name-pattern='quoted arguments' test/session-habits.test.mjs
test('retries distinguish quoted arguments and stop after success, and lookup batches break a streak', () => {
  const run = (cmd, ok) => ({ actions: shellActions(cmd, ok) });
  const turns = [run('echo hi > a'), run("rg 'x'", false), run("rg 'y'", true),
    run('cat a; cat b'), run('cat c; cat d'), run("rg 'x'", true), run("rg 'x'", true)];
  const stats = sessionHabits({ turns }, { minTurns: 1 });
  assert.equal(stats.blind_retries, 1);
  assert.equal(stats.serial_lookups, 2);
});

// node --test --test-name-pattern='text-only response' test/session-habits.test.mjs
test('a text-only response counts toward the threshold and preserves mixed model attribution', t => {
  const session = load(t, [
    null, { type: 'turn_context', payload: { model: 'one' } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Update File: a' } },
    { type: 'event_msg', payload: { type: 'token_count' } },
    { type: 'turn_context', payload: { model: 'two' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [] } },
  ]);
  const [group] = compareHabits([session], { minTurns: 2 });
  assert.equal(group.group, 'mixed (codex)');
  assert.equal(group.actions_per_turn, 0.5);
});

// node --test --test-name-pattern='recorded exit' test/session-habits.test.mjs
test('recorded exit status wins over printed text and cannot invalidate a separate patch', t => {
  const item = payload => ({ type: 'response_item', payload });
  const session = load(t, [
    item({ type: 'custom_tool_call', call_id: 'a', name: 'exec',
      input: 'await tools.apply_patch("*** Begin Patch\\n*** Update File: a\\n*** End Patch"); await tools.exec_command({cmd:"npm test"})' }),
    item({ type: 'custom_tool_call_output', call_id: 'a', output: 'Process exited with code 1' }),
    item({ type: 'function_call', call_id: 'b', name: 'exec_command', arguments: { cmd: 'npm test' } }),
    item({ type: 'function_call_output', call_id: 'b', output: '{"output":"exit code 0","metadata":{"exit_code":1}}' }),
  ]);
  assert.deepEqual(session.turns.map(t => t.actions.map(a => a.ok)), [[null, null], [false]]);
  assert.equal(sessionHabits(session, { minTurns: 1 }).edits, 1);
});

// node --test --test-name-pattern='patch review' test/session-habits.test.mjs
test('a read-only search preserves the last edit and a patch review excludes summaries and failures', () => {
  const actions = [...toolActions('edit'), ...shellActions("npm test; sed -n '/writeFile(/p' a; git status; git diff --stat; git show HEAD:a"),
    ...shellActions('git diff', false)];
  const stats = () => sessionHabits({ turns: [{ actions }] }, { minTurns: 1 });
  assert.equal(stats().edits, 1);
  assert.equal(stats().checked_last_edit, true);
  assert.equal(stats().read_own_diff, false);
  actions.push(...shellActions('git diff -- a', true));
  assert.equal(stats().read_own_diff, true);
});

// node --test --test-name-pattern='Pi model' test/session-habits.test.mjs
test('Pi model switches retain provider identity and nonzero exits fail without an error flag', t => {
  const edit = { type: 'message', message: { role: 'assistant', model: 'deepseek/deepseek-v3.2',
    content: [{ type: 'toolCall', id: 'x', name: 'edit', arguments: { path: 'a' } }] } };
  const failed = { type: 'message', message: { role: 'toolResult', toolCallId: 'x', details: { exitCode: 1 } } };
  const session = load(t, [edit, failed]);
  assert.equal(session.model, 'deepseek/deepseek-v3.2');
  assert.equal(sessionHabits(session, { minTurns: 1 }), null);
  const reply = { type: 'message', message: { role: 'assistant', model: 'deepseek/deepseek-flash', content: [] } };
  assert.equal(load(t, [edit, reply]).model, 'mixed');
});

// node --test --test-name-pattern='output routing' test/session-habits.test.mjs
test('output routing distinguishes discarded patches, diagnostics and retried file writes', () => {
  const turns = [{ actions: toolActions('write', { path: '.claude/commands/review.md' }, true) }];
  const run = (cmd, ok = true) => turns.push({ actions: shellActions(cmd, ok) });
  run('echo diagnostic >&2');
  run('echo diagnostic >/dev/stderr; tee /dev/stdout; printf x >/dev/fd/2');
  run('echo a \\> b');
  run('printf x >/dev/null');
  run('cat template > generated', false);
  run('cat template > generated', false);
  run('cat template > generated');
  run('# git diff\ngit diff | wc -l');
  run('git diff >/dev/null; git diff --output=patch.txt; git diff | wc -l; git diff 2>&1 >/dev/null');
  const stats = () => sessionHabits({ turns }, { minTurns: 1 });
  assert.equal(stats().edits, 2);
  assert.equal(stats().blind_retries, 2);
  assert.equal(stats().read_own_diff, false);
  run('# git diff 2>/dev/null | wc -l\ngit diff 2>/dev/null');
  assert.equal(stats().read_own_diff, true);
  assert.deepEqual(kinds(shellActions("sed 's/a/b/' input > output")), ['script_edit']);
  assert.deepEqual(kinds(shellActions('cat template 2>/dev/null > generated')), ['script_edit']);
  assert.deepEqual(kinds(codexScriptActions('*** Update File: /tmp/project/.codex/config.toml')), ['edit']);
});

// node --test --test-name-pattern='interrupted Pi' test/session-habits.test.mjs
test('interrupted Pi replies count as responses without executing their proposed edits or checks', t => {
  const rows = ['error', 'aborted', 'length'].map(stopReason => ({
    type: 'message_end', message: { role: 'assistant', stopReason, content: [
      { type: 'toolCall', name: 'edit', arguments: { path: 'a' } },
      { type: 'toolCall', name: 'bash', arguments: { command: 'npm test' } },
    ] },
  }));
  const session = load(t, rows);
  assert.deepEqual(session.turns.map(t => t.actions), [[], [], []]);
  assert.equal(sessionHabits(session, { minTurns: 1 }), null);
});

// node --test --test-name-pattern='patch header search' test/session-habits.test.mjs
test('a patch header search is read-only and a quoted command key still identifies a check', () => {
  const script = 'await tools.exec_command({cmd:"rg -F \'*** Update File: a\' src"}); await tools.exec_command({"cmd":"npm test"})';
  assert.deepEqual(kinds(codexScriptActions(script)), ['lookup', 'check']);
  assert.deepEqual(kinds(codexScriptActions("// don't skip this\nawait tools.exec_command({cmd:'npm test'})")), ['check']);
  assert.deepEqual(kinds(codexScriptActions("/* don't */ tools.apply_patch('*** Update File: a')")), ['edit']);
});

// node --test --test-name-pattern='in-place edit' test/session-habits.test.mjs
test('one in-place edit counts once and keeps its retry identity', () => {
  const turns = [false, true].map(ok => ({ actions: shellActions("sed -i 's/old/new/' a", ok) }));
  const stats = sessionHabits({ turns }, { minTurns: 1 });
  assert.equal(stats.actions, 2);
  assert.equal(stats.bundled, 0);
  assert.equal(stats.blind_retries, 1);
  assert.equal(stats.script_edits, 1);
});

// node --test --test-name-pattern='dynamic command' test/session-habits.test.mjs
test('a dynamic command shares no failure status with a literal patch', () => {
  const script = 'await tools.apply_patch("*** Begin Patch\\n*** Update File: a\\n*** End Patch"); await tools.exec_command({cmd: testCommand})';
  const poll = script.replace('tools.exec_command({cmd: testCommand})', 'tools.write_stdin({session_id: 1})');
  assert.deepEqual(codexScriptActions(poll, false).map(a => [a.kind, a.ok]), [['edit', null], ['other', null]]);
  const actions = codexScriptActions(script, false);
  assert.deepEqual(actions.map(a => [a.kind, a.ok]), [['edit', null], ['other', null]]);
});

// node --test --test-name-pattern='partial Pi batch' test/session-habits.test.mjs
test('a partial Pi batch counts only the calls completed before cancellation', t => {
  const message = { role: 'assistant', stopReason: 'toolUse', content: [
    { type: 'toolCall', id: 'a', name: 'read', arguments: { path: 'a' } },
    { type: 'toolCall', id: 'b', name: 'edit', arguments: { path: 'a' } },
    { type: 'toolCall', id: 'c', name: 'bash', arguments: { command: 'npm test' } },
  ] };
  const session = load(t, [
    { type: 'message_end', message },
    { type: 'turn_end', message, toolResults: [{ role: 'toolResult', toolCallId: 'a', isError: false }] },
    { type: 'agent_settled', aborted: true },
  ]);
  assert.deepEqual(kinds(session.turns[0].actions), ['lookup']);
});

// node --test --test-name-pattern='Pi results' test/session-habits.test.mjs
test('Pi results without IDs stay in their turn and blocked Bash calls differ from failed checks', t => {
  const call = name => ({ type: 'message_end', message: { role: 'assistant',
    content: [{ type: 'toolCall', name, arguments: name === 'edit' ? { path: 'a' } : { command: 'npm test' } }] } });
  const result = (toolName, isError, details) => ({ type: 'message_end', message: { role: 'toolResult', toolName, isError, details } });
  const stats = rows => sessionHabits(load(t, [{ type: 'harness_start' }, ...rows]), { minTurns: 1 });
  assert.equal(stats([call('edit'), result('edit', true), call('bash'), result('bash', false, { exitCode: 0 })]), null);
  const edit = [call('edit'), result('edit', false), call('bash')];
  assert.equal(stats([...edit, result('bash', true)]).checked_last_edit, false);
  assert.equal(stats([...edit, result('bash', true, { exitCode: 1 })]).checked_last_edit, true);
});

// node --test --test-name-pattern='usage telemetry' test/session-habits.test.mjs
test('tool results separate responses without usage telemetry and preserve parallel calls', t => {
  const item = payload => ({ type: 'response_item', payload });
  const call = id => item({ type: 'function_call', call_id: id, name: 'read' });
  const result = id => item({ type: 'function_call_output', call_id: id });
  const session = load(t, [call('a'), call('b'), result('a'), result('b'), call('c'), result('c'),
    item({ type: 'message', role: 'assistant' })]);
  assert.deepEqual(session.turns.map(t => kinds(t.actions)), [['lookup', 'lookup'], ['lookup'], []]);
});

// node --test --test-name-pattern='printed examples' test/session-habits.test.mjs
test('comments and printed examples of writes leave a session read-only', () => {
  const actions = shellActions("cat a # previous > backup\npython3 -c \"print('write_text(')\"\nnode -e \"console.log('writeFileSync(')\"");
  assert.deepEqual(kinds(actions), ['lookup', 'shell', 'shell']);
  assert.deepEqual(kinds(shellActions("python3 -c \"open('a', 'w').close()\"")), ['script_edit']);
});

// node --test --test-name-pattern='explicit Pi IDs' test/session-habits.test.mjs
test('explicit Pi IDs resolve before an earlier unnamed result of the same tool', t => {
  const session = load(t, [
    { type: 'message', message: { role: 'assistant', content: ['a', 'b'].map(id => ({ type: 'toolCall', id, name: 'edit' })) } },
    { type: 'message', message: { role: 'toolResult', toolName: 'edit', isError: true } },
    { type: 'message', message: { role: 'toolResult', toolName: 'edit', toolCallId: 'b', isError: true } },
  ]);
  assert.equal(sessionHabits(session, { minTurns: 1 }), null);
});

// node --test --test-name-pattern='polled failure' test/session-habits.test.mjs
test('a polled failure belongs to the original command even after an intermediate poll', t => {
  const call = (call_id, name, args, output) => [
    { type: 'response_item', payload: { type: 'function_call', call_id, name, arguments: JSON.stringify(args) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id, output } },
  ];
  const session = load(t, [
    ...call('a', 'exec_command', { cmd: 'cat a > b' }, { session_id: 3 }),
    ...call('b', 'write_stdin', { session_id: 3 }, 'Process running with session ID 3'),
    ...call('c', 'write_stdin', { session_id: 3 }, 'Process exited with code 1'),
    ...call('d', 'exec_command', { cmd: 'cat a > b' }, { exit_code: 0 }),
  ]);
  const stats = sessionHabits(session, { minTurns: 1 });
  assert.equal(stats.edits, 1);
  assert.equal(stats.blind_retries, 1);
});

// node --test --test-name-pattern='Git differences' test/session-habits.test.mjs
test('Git differences count as patch reads while genuine errors do not', t => {
  const run = (command, exitCode) => [
    { type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command } }] } },
    { type: 'message', message: { role: 'toolResult', toolName: 'bash', isError: exitCode !== 0, details: { exitCode } } },
  ];
  const review = (cmd, code) => sessionHabits(load(t, [...run('cat a > b', 0), ...run(cmd, code)]), { minTurns: 1 }).read_own_diff;
  assert.equal(review('git diff --no-index /dev/null b', 1), true);
  assert.equal(review('git diff --exit-code', 1), true);
  assert.equal(review('git diff "--exit-code"', 1), true);
  assert.equal(review('git diff --exit-code', 128), false);
  assert.equal(review('git diff --quiet', 1), false);
});

// node --test --test-name-pattern='harness dispatch' test/session-habits.test.mjs
test('harness dispatch excludes unsupported shell calls and a reply cancelled before execution', t => {
  const call = (name, args) => ({ type: 'message_end', message: { role: 'assistant', stopReason: 'toolUse',
    content: [{ type: 'toolCall', id: name, name, arguments: args }] } });
  const session = load(t, [
    { type: 'harness_start' },
    call('shell', { command: 'npm test' }),
    { type: 'turn_end', toolResults: [{ role: 'toolResult', toolCallId: 'shell', isError: true }] },
    call('edit', { path: 'a' }),
    { type: 'agent_settled', aborted: true },
    { type: 'harness_end', result: { outcome: 'cancelled' } },
  ]);
  assert.deepEqual(session.turns.map(t => t.actions), [[], []]);
  assert.deepEqual(kinds(toolActions('inspect', { command: 'npm test' })), ['other']);
});

// node --test --test-name-pattern='tee file' test/session-habits.test.mjs
test('tee file arguments count as writes while discarded output stays read-only', () => {
  assert.deepEqual(kinds(shellActions('cat template | tee generated')), ['lookup', 'script_edit']);
  assert.deepEqual(kinds(shellActions("tee -a 'new file' <<EOF\ntext\nEOF")), ['script_edit']);
  assert.deepEqual(kinds(shellActions('tee /dev/null')), ['shell']);
  assert.deepEqual(kinds(shellActions('cat <<EOF | tee /dev/null\nhello\nEOF')), ['lookup', 'shell']);
  assert.deepEqual(kinds(shellActions('cat <<EOF | tee generated\nhello\nEOF')), ['lookup', 'script_edit']);
});

// node --test --test-name-pattern='unnamed Pi results' test/session-habits.test.mjs
test('unnamed Pi results preserve harness order and unanimous failures without a harness', t => {
  const calls = { type: 'message_end', message: { role: 'assistant', content: [
    { type: 'toolCall', name: 'edit', id: 'a' }, { type: 'toolCall', name: 'edit', id: 'b' },
  ] } };
  const result = isError => ({ role: 'toolResult', toolName: 'edit', isError });
  const ordered = load(t, [
    { type: 'harness_start', run: { model: 'mock/reviewer' } }, calls,
    { type: 'turn_end', toolResults: [result(true), result(false)] },
  ]);
  const partial = load(t, [
    { type: 'harness_start' }, calls,
    { type: 'turn_end', toolResults: [result(true), { role: 'toolResult', isError: true }] },
  ]);
  assert.equal(sessionHabits(partial, { minTurns: 1 }), null);
  assert.equal(ordered.model, 'mock/reviewer');
  assert.deepEqual(ordered.turns[0].actions.map(a => a.ok), [false, true]);
  const failed = { type: 'message_end', message: result(true) };
  assert.equal(sessionHabits(load(t, [calls, failed, failed]), { minTurns: 1 }), null);
});

// node --test --test-name-pattern='comment lines' test/session-habits.test.mjs
test('comment lines cannot turn a known failed edit into a possible success', () => {
  const actions = shellActions("# regenerate\nsed -i 's/x/y/' missing\n# done", false);
  assert.equal(sessionHabits({ turns: [{ actions }] }, { minTurns: 1 }), null);
});

// node --test --test-name-pattern='working directory' test/session-habits.test.mjs
test('retry identity includes the working directory across direct and scripted shell calls', () => {
  const turns = [
    { actions: toolActions('edit') },
    { actions: toolActions('exec_command', { cmd: 'npm test', workdir: 'web' }, false) },
    { actions: codexScriptActions('tools.exec_command({"workdir":"api",cmd:"npm test"})', true) },
  ];
  assert.equal(sessionHabits({ turns }, { minTurns: 1 }).blind_retries, 0);
  turns.push({ actions: codexScriptActions('tools.exec_command({cmd:"npm test",workdir:"web"})', true) });
  assert.equal(sessionHabits({ turns }, { minTurns: 1 }).blind_retries, 1);
});

// node --test --test-name-pattern='visible failure' test/session-habits.test.mjs
test('a retry requires a visible failure before the next response', t => {
  const run = id => ({ type: 'function_call', name: 'exec_command', call_id: id, arguments: { cmd: 'npm test' } });
  const result = (id, output) => ({ type: 'function_call_output', call_id: id, output });
  const retries = items => {
    const rows = [{ type: 'custom_tool_call', name: 'apply_patch', input: '*** Update File: a' }, ...items];
    return sessionHabits(load(t, rows.map(payload => ({ type: 'response_item', payload }))), { minTurns: 1 }).blind_retries;
  };
  assert.equal(retries([run('a'), run('b'), result('a', { exit_code: 1 }), result('b', { exit_code: 0 })]), 0);
  const overlapping = [
    run('a'), result('a', { session_id: 1 }), run('b'), result('b', { exit_code: 0 }),
    { type: 'function_call', name: 'write_stdin', call_id: 'c', arguments: { session_id: 1 } },
    result('c', { exit_code: 1 }),
  ];
  assert.equal(retries(overlapping), 0);
  assert.equal(retries([...overlapping, run('d')]), 1);
});

// node --test --test-name-pattern='logical shell' test/session-habits.test.mjs
test('logical shell lines retain continued arguments and hide multiline printed data', () => {
  assert.deepEqual(kinds(toolActions('bash', { command: '"/bin/echo" "example; cat a > b; npm test; end"' })), ['shell']);
  assert.deepEqual(shellActions("echo 'x > backup\nsecond line'"), []);
  assert.deepEqual(kinds(shellActions('cat template \\\n  > generated')), ['script_edit']);
  const actions = [...toolActions('edit'), ...shellActions('git diff \\\n  --stat; git diff \\\n  >/dev/null')];
  actions.push(...shellActions('git diff "--output=patch.txt"; git diff \\\n  | wc -l'));
  assert.equal(sessionHabits({ turns: [{ actions }] }, { minTurns: 1 }).read_own_diff, false);
});

// node --test --test-name-pattern='Pi provider' test/session-habits.test.mjs
test('Pi provider fields and equivalent harness labels identify the same model', t => {
  const reply = provider => ({ type: 'message', message: { role: 'assistant', provider, model: 'm', content: [] } });
  const header = { type: 'harness_start', run: { model: 'deepseek/m' } };
  assert.equal(load(t, [header, reply()]).model, 'deepseek/m');
  assert.equal(load(t, [reply('deepseek')]).model, 'deepseek/m');
  assert.equal(load(t, [reply('local')]).model, 'local:m');
  assert.equal(load(t, [reply('deepseek'), reply('google')]).model, 'mixed');
});

// node --test --test-name-pattern='unordered exit' test/session-habits.test.mjs
test('unordered exit codes can agree on failed writes without proving a Git outcome', t => {
  const batch = commands => load(t, [
    { type: 'message', message: { role: 'assistant', content: commands.map(command => ({
      type: 'toolCall', name: 'bash', arguments: { command },
    })) } },
    ...[1, 2].map(exitCode => ({ type: 'message', message: {
      role: 'toolResult', toolName: 'bash', isError: true, details: { exitCode },
    } })),
  ]);
  assert.equal(sessionHabits(batch(['cat a > b', 'cat a > c']), { minTurns: 1 }), null);
  assert.deepEqual(batch(['cat a > b', 'git diff --exit-code']).turns[0].actions.map(a => a.ok), [false, null]);
});
