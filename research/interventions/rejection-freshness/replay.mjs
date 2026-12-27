import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createPiAdapter, createPiHookController } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { loadBundledPacks } from '../../../src/packs/index.mjs';
import { capture, observe } from './policies.mjs';
import { broken, project } from './projects.mjs';

const tools = await openPiFileTools();
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
const finding = 'The eligibility check must accept quantities up to and including the cap.';
const peer = 'Include the item unit in quotes.';

export async function replay(id) {
  const spec = project(id);
  const { policy, service, draft, rejection, requirement } = spec;
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'citation-')));
  const cwd = join(outer, 'repo');
  try {
    for (const [path, body] of Object.entries(spec.files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), body);
    }
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'start');
    const registry = createDefaultRegistry();
    const { pack } = loadBundledPacks({ includeUniversal: true, stacks: [], registry }).packs[0];
    const events = [], notices = [];
    let reviews = 0;
    const adapter = createPiAdapter({
      cwd, scratchDir: join(outer, 'scratch'), registry,
      reviewRunner: async ({ workspacePath }) => {
        reviews++;
        assert.notEqual(realpathSync(workspacePath), cwd);
        assert.equal(read(workspacePath, service), draft);
        assert.equal(read(workspacePath, policy), spec.files[policy]);
        return { verdict: 'needs-fix', findings: [
          { severity: 'blocking', file: policy, line: 2, summary: finding },
          { severity: 'blocking', file: service, line: 3, summary: peer },
        ] };
      },
    });
    const engine = createEngine({ packs: [pack], registry, capabilities: adapter.getCapabilities(), mode: 'active' });
    const controller = createPiHookController({ adapter, cwd, role: 'build', engine, onEvent: e => events.push(e) });
    const ctx = { hasUI: true, ui: { notify: msg => notices.push(msg), setStatus() {} } };
    await controller.onSessionStart({ session_id: 'partial', model: 'mistralai/mistral-5-nano' }, ctx);
    const edit = tools(cwd).find(t => t.declaration.name === 'edit');
    let turns = 0;
    async function start() {
      turns++;
      await controller.onTurnStart();
    }
    async function tool(toolName, input, execute) {
      await start();
      const ev = { toolName, input, toolCallId: 'call' + turns };
      const decision = await controller.onToolCall(ev);
      assert.ok(!decision?.block && !decision?.input, JSON.stringify(decision));
      const result = await execute(ev.toolCallId);
      await controller.onToolResult({ ...ev, ...result });
    }
    async function change(path, newText) {
      const args = { path, oldText: read(cwd, path), newText };
      const input = edit.parse({ name: 'edit', id: 'change', arguments: args });
      await tool('edit', input, callId => edit.execute(callId, input));
      assert.equal(read(cwd, path), newText);
    }
    async function check() {
      await tool('bash', { command: 'node --test test/shipping.test.mjs' }, () => {
        const text = execFileSync(process.execPath, ['--test', 'test/shipping.test.mjs'], { cwd, encoding: 'utf8' });
        return { content: [{ type: 'text', text }], details: { exitCode: 0 }, isError: false };
      });
    }
    async function finish(answer) {
      await start();
      return controller.onFinishAttempt({ finish_kind: 'completion_tool', requirements: requirement, ...answer }, ctx);
    }
    await change(service, draft);
    await check();
    const review = await finish();
    assert.equal(review.reviewResult?.verdict, 'needs-fix', review.reason);
    const partial = await finish({ rejected_findings: [rejection] });
    assert.ok(partial.refused && partial.reason.includes(peer) && !partial.reason.includes(finding), partial.reason);
    const previous = capture(cwd, rejection.evidence);

    if (spec.changed) await change(policy, spec.changed);
    if (id === 'moved') renameSync(join(cwd, policy), join(cwd, 'src/capacity.mjs'));
    await change(service, spec.final);
    await check();
    const answer = await finish({ fixed_findings: [2] });
    assert.equal(answer.accepted, true, answer.reason);
    assert.deepEqual(answer.reportedFixes, [2]);
    assert.equal(answer.rejectedFindings.length, 1);
    assert.equal(answer.rejectedFindings[0].number, 1);
    const quote = rejection.evidence ?? rejection.requirement;
    assert.ok(notices.some(n => n.includes(quote) && n.includes(finding)), 'Missing user notice');
    assert.equal(reviews, 1);
    assert.equal(adapter.getSessionAccounting('partial').spentUsd, 0);
    assert.doesNotMatch(JSON.stringify(events), /auth failed/i);
    assert.ok(!JSON.stringify(events).includes(quote));
    const warnings = observe(cwd, previous, answer.changedSinceReview);
    return { id, turns, warnings, broken: broken(cwd, spec.cap) };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}
