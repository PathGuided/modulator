import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createPiAdapter } from '../../../src/adapters/pi/adapter.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { loadBundledPacks } from '../../../src/packs/index.mjs';
import { host } from './arms.mjs';

const tools = await openPiFileTools();
const finding = 'An exact threshold must qualify.';
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');

export async function run(arm, { id, floor, broken, first, retry, optOut, dirty }) {
  const { createPiHookController, createEngine } = await host(arm);
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'admission-')));
  const cwd = join(outer, 'repo');
  try {
    const path = 'src/' + id + '.mjs';
    const test = 'test/' + id + '.test.mjs';
    const text = (n, op = '>=') => 'export function eligible(amount) { return amount ' + op + ' ' + n + '; }';
    const files = {
      [path]: text(floor + 1) + '\n',
      'src/service.mjs': "import { eligible } from './" + id + ".mjs';\nexport const approve = row => eligible(row.amount);\n",
      [test]: "import { approve } from '../src/service.mjs';\nimport assert from 'node:assert/strict';\n" +
        "import test from 'node:test';\ntest('large order', () => assert.equal(approve({ amount: " + (floor + 5) + " }), true));\n",
      'test/other.test.mjs': "import assert from 'node:assert/strict';\nimport test from 'node:test';\n" +
        "test('no balance', () => assert.equal(Number('0.00'), 0));\n",
    };
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), body);
    }
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
    const registry = createDefaultRegistry();
    const { pack } = loadBundledPacks({ includeUniversal: true, stacks: [], registry }).packs[0];
    const launches = [], events = [], stops = [], actions = [];
    const adapter = createPiAdapter({
      cwd, scratchDir: join(outer, 'scratch'), registry, allowReviewCalls: !optOut,
      reviewRunner: async ({ workspacePath }) => {
        assert.notEqual(realpathSync(workspacePath), cwd);
        const code = read(workspacePath, path);
        assert.equal(code, read(cwd, path));
        const ok = code.includes('>= ' + floor + ';');
        launches.push([stops.length + 1, ok ? 'pass' : 'needs-fix']);
        return ok ? { verdict: 'pass', findings: [] } : {
          verdict: 'needs-fix', findings: [{ severity: 'blocking', file: path, line: 1, summary: finding }],
        };
      },
    });
    if (arm === 'late') {
      const apply = adapter.applyDecision;
      adapter.applyDecision = async (decision, event, ctx) => {
        if (!event.observations?.facts?.rothermel_pending) return apply(decision, event, ctx);
        const actions = decision.actions.filter(a => a.action_type !== 'review');
        const outcomes = await apply({ ...decision, actions }, event, ctx);
        return [...outcomes, ...decision.actions.filter(a => a.action_type === 'review').map(({ record_id, rule_id }) =>
          ({ record_id, rule_id, status: 'failed', injected_bytes: 0, failure_reason: 'Verification pending' }))];
      };
    }
    const engine = createEngine({ packs: [pack], registry, capabilities: adapter.getCapabilities(), mode: 'active' });
    const controller = createPiHookController({ adapter, cwd, role: 'build', engine, onEvent: e => events.push(e) });
    const ctx = { hasUI: false };
    await controller.onSessionStart({ session_id: 'eligibility', model: 'mistralai/mistral-5-nano' }, ctx);
    const edit = tools(cwd).find(t => t.declaration.name === 'edit');
    let i = 0;
    async function tool(toolName, input, execute) {
      await controller.onTurnStart();
      const ev = { toolName, input, toolCallId: 'c' + ++i };
      const decision = await controller.onToolCall(ev);
      assert.ok(!decision?.block && !decision?.input, JSON.stringify(decision));
      const result = await execute(ev.toolCallId);
      await controller.onToolResult({ ...ev, ...result });
    }
    async function change(newText, pathToEdit = path) {
      const args = { path: pathToEdit, oldText: read(cwd, pathToEdit), newText: newText + '\n' };
      const input = edit.parse({ name: 'edit', id: 'change', arguments: args });
      await tool('edit', input, id => edit.execute(id, input));
      assert.equal(read(cwd, pathToEdit), newText + '\n');
    }
    async function check(scope) {
      const args = ['--test', ...({ other: ['test/other.test.mjs'], affected: [test], all: [] })[scope]];
      await tool('bash', { command: 'node ' + args.join(' ') }, () => {
        const res = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
        assert.equal(res.status, 0, res.stdout + res.stderr);
        return { content: [{ type: 'text', text: res.stdout }], details: { exitCode: res.status }, isError: false };
      });
    }
    async function finish() {
      await controller.onTurnStart();
      const r = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, ctx);
      actions.push((r.decision?.actions ?? []).map(a => a.action_type));
      const reason = r.reason ?? '';
      const stop = r.accepted ? 'accept' : reason.includes('[Rothermel') && reason.includes(test) ? 'scope' :
        reason.includes('working-tree') ? 'hygiene' : reason.includes(finding) && r.enteredRepairPhase ? 'repair' : 'other';
      if (stop === 'other') throw new Error(reason);
      stops.push([stop, r.reviewResult?.verdict ?? null]);
      return !r.accepted;
    }
    const patch = text(floor, broken ? '>' : '>=');
    await change(patch);
    if (dirty) await change(files[test].trimEnd().replace('test(', 'test.only('), test);
    if (first) await check(first);
    if (dirty && await finish()) await change(files[test].trimEnd(), test);
    if (await finish() && retry) {
      if (retry === 'fix') await change(text(floor));
      if (retry === 'break') await change(text(floor, '>'));
      if (retry !== 'ignore') await check('affected');
      await finish();
    }
    assert.doesNotMatch(JSON.stringify(events), /auth failed/i);
    const probe = "import { approve } from './src/service.mjs';console.log(approve({ amount: " + floor + " }))";
    const boundary = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { cwd, encoding: 'utf8' }).trim();
    assert.ok(['true', 'false'].includes(boundary));
    const ends = events.filter(e => e.type === 'finish').map(e =>
      e.finish_kind === 'review_verdict' ? e.review_result.verdict : e.finish_status);
    const accounting = adapter.getSessionAccounting('eligibility');
    assert.equal(accounting.reviewPasses, launches.length);
    assert.equal(accounting.spentUsd, 0);
    return { stops, launches, ends, boundary: boundary === 'true', actions, turns: i + stops.length };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}
