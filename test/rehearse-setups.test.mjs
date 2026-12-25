import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SETUPS, findDelivered, rehearse } from '../scripts/rehearse-setups.mjs';

const setup = (id) => SETUPS.find((candidate) => candidate.id === id);
const at = (report, step) => report.messages.filter((message) => message.step === step);

test('a rule counts as delivered only when the model read more than it did without Modulator', () => {
  const read = (text) => ({ reads: [{ kind: 'tool', step: 'tests', callId: 'call-1', text }] });
  const records = [{
    opportunity: { rule_id: 'green-checkpoint', event_type: 'tool_result', call_id: 'call-1', action_type: 'tell' },
    decision: { suppression_reason: null }, delivery: { status: 'delivered' },
  }];
  const compare = (active) => findDelivered({ active: read(active), off: read('1 failed (12.5ms)'), records, repos: [] });

  const missing = compare('1 failed (3ms)');
  assert.deepEqual(missing.delivered, []);
  assert.deepEqual(missing.unseen.map(({ rule }) => rule), ['green-checkpoint']);

  const [message] = compare('1 failed (3ms)\nIt passed earlier.').delivered;
  assert.equal(message.text, 'It passed earlier.');
  assert.deepEqual(message.rules, ['green-checkpoint']);
});

// Takes about 6 seconds: two Pi sessions that run the project's checks. The skill covers build as well.
test('Pi with the build skill: the report shows the role, the held finish, the self-review and a rule that cannot trigger', async () => {
  const report = await rehearse(setup('pi-skill'));
  assert.deepEqual(report.roles, ['build']);
  assert.match(at(report, 'edit misses its text')[0].text, /1: export function total/);
  assert.deepEqual(at(report, 'first finish')[0].rules, ['ts-typecheck-before-finish', 'green-checkpoint']);
  assert.deepEqual(report.review, { possible: true, started: 1 });
  assert.deepEqual(report.rules.unreachable.map(({ id }) => id), ['block-root-traversal']);
  // The skill reaches the model through Pi, also without Modulator's rules.
  assert.ok(report.skill.bytes > 5000);
  assert.ok(report.messages.every(({ text }) => !text.includes('Phase 1')));
});

test('OpenCode: reports unsupported rules as off and leaves the caller’s Git index untouched', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rehearsal-index-'));
  const index = join(dir, 'index');
  const previous = process.env.GIT_INDEX_FILE;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.GIT_INDEX_FILE = index;

  const report = await rehearse(setup('opencode'));
  assert.equal(existsSync(index), false);
  assert.equal(process.env.GIT_INDEX_FILE, index);
  assert.match(report.rules.off.find(({ id }) => id === 'green-checkpoint').reason, /refuse_finish/);
  assert.equal(report.review.possible, false);
  assert.deepEqual([...at(report, 'tests fail again'), ...at(report, 'first finish')], []);
});
