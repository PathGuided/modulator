import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createPiAdapter } from '../../../src/adapters/pi/adapter.mjs';
import { readBoundedCheckoutText } from '../../../src/adapters/pi/unread-coherence.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { loadBundledPacks } from '../../../src/packs/index.mjs';
import { controller } from './policy.mjs';
import { correct, service } from './cases.mjs';

const tools = await openPiFileTools();
const finding = 'Preserve the case of shipment codes.';
const read = (cwd, path) => readFileSync(join(cwd, path), 'utf8');

export async function replay(arm, id, scenario) {
  const { files, changes, draft, path } = service(id);
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'arrival-')));
  const cwd = join(outer, 'repo');
  try {
    const put = (file, text) => {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), text);
    };
    for (const [file, text] of Object.entries(files)) put(file, text);
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
    const commit = () => {
      git('add', '-A');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Update labels');
    };
    git('init', '-q');
    commit();
    const registry = createDefaultRegistry();
    const { pack } = loadBundledPacks({ includeUniversal: true, stacks: [], registry }).packs[0];
    const events = [];
    let reviews = 0, source;
    const adapter = createPiAdapter({
      cwd, scratchDir: join(outer, 'scratch'), registry,
      reviewRunner: async ({ workspacePath }) => {
        reviews++;
        assert.notEqual(realpathSync(workspacePath), cwd);
        assert.equal(read(workspacePath, path), draft);
        assert.equal(git('status', '--porcelain').trim() === '', Boolean(scenario.committed));
        // A concurrent operator changes only the builder's checkout after
        // the review snapshot exists and before the reviewer reports back.
        if (scenario.during) put(...changes[scenario.during]);
        if (scenario.commitDuring) commit();
        source = readBoundedCheckoutText(workspacePath, path);
        assert.equal(source, draft);
        return { verdict: 'needs-fix', findings: [{ severity: 'blocking', file: path, line: 1, summary: finding }] };
      },
    });
    const engine = createEngine({ packs: [pack], registry, capabilities: adapter.getCapabilities(), mode: 'active' });
    const sameFile = () => {
      const current = readBoundedCheckoutText(cwd, path);
      return current != null && source != null ? current === source : null;
    };
    const pi = controller(arm, { adapter, cwd, engine, sameFile, role: 'build', onEvent: e => events.push(e) });
    const ctx = { hasUI: true, ui: { notify() {}, setStatus() {} } };
    await pi.onSessionStart({ session_id: 'arrival', model: 'mistralai/mistral-5-nano' }, ctx);
    const edit = tools(cwd).find(t => t.declaration.name === 'edit');
    let turns = 0;
    async function tool(toolName, input, execute) {
      await pi.onTurnStart();
      const event = { toolName, input, toolCallId: 'c' + ++turns };
      const decision = await pi.onToolCall(event);
      assert.ok(!decision?.block && !decision?.input, JSON.stringify(decision));
      await pi.onToolResult({ ...event, ...await execute(event.toolCallId) });
    }
    async function change(file, newText) {
      const args = { path: file, oldText: read(cwd, file), newText };
      const input = edit.parse({ name: 'edit', id: 'change', arguments: args });
      await tool('edit', input, callId => edit.execute(callId, input));
      assert.equal(read(cwd, file), newText);
      await tool('bash', { command: 'node --test test/label.test.mjs' }, () => {
        const text = execFileSync(process.execPath, ['--test', 'test/label.test.mjs'], { cwd, encoding: 'utf8' });
        return { content: [{ type: 'text', text }], details: { exitCode: 0 }, isError: false };
      });
    }
    async function finish(answer = {}) {
      await pi.onTurnStart();
      turns++;
      return pi.onFinishAttempt({ finish_kind: 'completion_tool', ...answer }, ctx);
    }
    await change(path, draft);
    if (scenario.committed) commit();
    const review = await finish();
    assert.equal(review.reviewResult?.verdict, 'needs-fix', review.reason);
    assert.ok(review.reason.includes(finding));
    if (scenario.after) await change(...changes[scenario.after]);
    const answer = await finish(scenario.fixed ? { fixed_findings: [1] } : {});
    if (answer.accepted) assert.deepEqual(answer.reportedFixes, [1]);
    else assert.ok(answer.refused && answer.reason.includes(finding), answer.reason);
    assert.equal(reviews, 1);
    assert.equal(adapter.getSessionAccounting('arrival').spentUsd, 0);
    assert.doesNotMatch(JSON.stringify(events), /auth failed/i);
    return { accepted: answer.accepted, correct: correct(cwd), turns };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}
