// node --test test/coverage-screen.test.mjs test/behavior-suite.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { coverageScenarios, runCoverageScreen } from '../src/eval/index.mjs';

const [stale, current] = coverageScenarios;
const next = coverageScenarios.find(item => item.topic === 'next-docs');
const reply = { model: 'fixture', provider: 'local', costUsd: 0.01, choice: 'A' };
const screen = overrides => runCoverageScreen({
  model: 'fixture', provider: 'local', settings: { temperature: 0 },
  maxCalls: 100, maxUsd: 1, maxUsdPerCall: 0.01, scenarios: [stale], choose: () => reply, ...overrides,
});

function cli(...args) {
  const script = fileURLToPath(new URL('../scripts/coverage-screen.mjs', import.meta.url));
  return JSON.parse(execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }));
}

test('the CLI still defaults to the original nine decisions', async () => {
  const report = cli();
  assert.equal(report.items.length, 9);
  assert.deepEqual(report, await runCoverageScreen({ scenarios: coverageScenarios }));
});

test('the offline all suite hits every bundled stack rule and keeps the three controls silent', () => {
  const report = cli('--suite', 'all');
  assert.equal(report.offline, true);
  assert.equal(report.costUsd, 0);
  assert.equal(report.items.length, 152);
  assert.equal(new Set(report.items.map(item => item.id)).size, report.items.length);
  const controls = new Set(['typescript-current', 'go-handwritten', 'prisma-sibling']);
  assert.deepEqual(new Set(report.items.filter(item => !item.expectTell).map(item => item.id)), controls);
  const hits = new Set();
  for (const item of report.items) {
    assert.equal(item.trigger, item.expectTell ? 'hit' : 'silent', item.id);
    if (item.expectTell) hits.add(item.stack + '/' + item.ruleId);
  }
  // Check the actual bundled rules independently of the scenario lists.
  const stacks = new URL('../packs/stack/', import.meta.url);
  const rules = readdirSync(stacks, { withFileTypes: true }).filter(dir => dir.isDirectory()).flatMap(dir => {
    const pack = JSON.parse(readFileSync(new URL(dir.name + '/pack.json', stacks), 'utf8'));
    return pack.rules.map(rule => dir.name + '/' + rule.id);
  });
  assert.deepEqual([...hits].sort(), rules.sort());
  assert.equal(hits.size, 86);
  assert.equal(report.pairs.length, report.items.length);
  for (const { id, decisions: [a, b] } of report.pairs) {
    assert.equal(a.promptHash === b.promptHash, controls.has(id), id);
  }
});

test('the rehearsal isolates each of the eight packs and keeps a current compiler check silent', async () => {
  const result = await runCoverageScreen();
  assert.equal(result.offline, true);
  assert.equal(result.costUsd, 0);
  assert.equal(new Set(result.items.filter(item => item.trigger === 'hit').map(item => item.stack)).size, 8);
  assert.ok(result.items.every(item => item.trigger === (item.expectTell ? 'hit' : 'silent')));
  assert.equal(result.items.find(item => item.id === current.id).message, null);
  assert.match(result.items.find(item => item.id === next.id).message, /installed 16\.2\.1/);
  assert.match(result.items.find(item => item.topic === 'expo-sdk').message, /declared major 55/);
  for (const { id, decisions: [a, b], outcome } of result.pairs) {
    assert.equal(a.promptHash === b.promptHash, id === current.id);
    assert.equal(a.action, b.action);
    assert.ok(['both_correct', 'both_wrong'].includes(outcome));
  }
});

test('the chooser sees identical menus and history with only the actual Tell added', async () => {
  const prompts = [];
  const result = await screen({
    scenarios: [stale, current], seed: 182, repeats: 4,
    choose(input) {
      prompts.push(input);
      return { ...reply, inputTokens: 101, outputTokens: 2 };
    },
  });
  assert.deepEqual(result, await screen({ scenarios: [stale, current], seed: 182, repeats: 4,
    choose: () => ({ ...reply, inputTokens: 101, outputTokens: 2 }) }));
  assert.equal(result.totalTokens, 16 * 103);
  assert.equal(result.errors, 0);
  assert.equal(new Set(result.pairs.map(p => p.decisions[0].arm)).size, 2);
  assert.ok(new Set(result.pairs.map(p => p.choices.join(','))).size > 1);
  for (const { id, decisions, choices } of result.pairs) {
    const item = result.items.find(x => x.id === id);
    const menu = choices.map((text, i) => 'ABCD'[i] + '. ' + text).join('\n');
    for (const row of decisions) {
      const { prompt, signal, ...extra } = prompts.shift();
      assert.deepEqual(extra, {});
      assert.equal(signal, undefined);
      assert.ok(prompt.endsWith(menu));
      const visible = [...item.history];
      if (row.arm === 'on' && item.message) visible.push(item.message);
      assert.equal(prompt.split('\n\n').slice(0, -2).join('\n\n'), visible.join('\n\n'));
      assert.doesNotMatch(prompt, /typescript-stale|typescript-current|ts-typecheck-before-finish/);
    }
  }
});

test('counts paired gains and losses separately from invalid choices and route changes', async () => {
  let calls = 0;
  const result = await screen({
    repeats: 4,
    choose({ prompt }) {
      const n = calls++;
      if (n === 4) return { ...reply, choice: 'private reply' };
      const guided = prompt.includes('TypeScript inputs changed');
      const correct = n < 2 ? guided : !guided;
      const target = correct ? stale.required : stale.choices[0];
      const choice = prompt.split('\n').find(line => line.slice(3) === target)[0];
      return { ...reply, choice, modelVersion: n === 7 ? 'v2' : 'v1' };
    },
  });
  const [summary] = result.summary;
  assert.equal(summary.gained, 1);
  assert.equal(summary.lost, 1);
  assert.equal(summary.incomplete, 1);
  assert.equal(summary.route_changed, 1);
  assert.equal(result.errors, 1);
  assert.equal(result.calls, 8);
  assert.equal(result.costUsd, 0.08);
  assert.equal(result.totalTokens, null);
  assert.ok(!JSON.stringify(result).includes('private reply'));
});

test('reports missed or unwanted triggers and binds hashes to observations and scoring', async () => {
  const control = { ...next, id: 'sibling', expectTell: false,
    events: [{ type: 'tool_result', tool: 'read', path: 'apps/shared/app/page.tsx', is_error: false }] };
  const { items } = await screen({ scenarios: [control, { ...next, expectTell: false }] });
  assert.deepEqual(items.map(item => item.trigger), ['silent', 'unexpected']);
  const missed = await screen({ scenarios: [{ ...next, events: control.events }] });
  assert.equal(missed.summary[0].trigger, 'missed');
  const sameId = overrides => screen({ scenarios: [{ ...next, ...overrides }] }).then(r => r.items[0].itemHash);
  assert.notEqual(await sameId({}), await sameId({ required: next.choices[1] }));
  assert.notEqual(await sameId({}), await sameId({ events: control.events }));
});

test('invalid budgets, assignments and late fixture errors fail before any call', async () => {
  let calls = 0;
  for (const invalid of [
    { seed: 0 }, { repeats: 1.1 }, { maxCalls: 0 }, { maxUsd: Infinity }, { maxUsdPerCall: -1 },
    { maxUsd: undefined }, { maxUsdPerCall: 0 }, { settings: { temperature: NaN } }, { scenarios: [] }, { scenarios: [stale, stale] },
    { scenarios: [stale, { ...next, choices: ['x', 'x', 'y', next.required] }] },
    { scenarios: [stale, { ...next, ruleId: 'missing-rule' }] },
    { scenarios: [stale, { ...next, events: [{ type: 'tool_result' }] }] },
  ]) {
    await assert.rejects(screen({ ...invalid, choose: () => { calls++; return reply; } }));
  }
  assert.equal(calls, 0);
  await assert.rejects(runCoverageScreen({ model: 'live' }), /chooser/);
});

test('starts only funded pairs, retains failed costs and stops on uncertain spend or routing', async () => {
  const exact = await screen({ repeats: 50 });
  assert.equal(exact.calls, 100);
  assert.equal(exact.costUsd, 1);
  assert.equal(exact.stopReason, null);
  for (const [limit, reason] of [[{ maxCalls: 3 }, 'max_calls'], [{ maxUsd: 0.03 }, 'max_usd']]) {
    const result = await screen({ repeats: 2, ...limit });
    assert.equal(result.calls, 2);
    assert.equal(result.stopReason, reason);
    assert.equal(result.summary[0].unstarted, 1);
  }
  for (const [response, reason] of [
    [{ ...reply, costUsd: 0.2 }, 'cost_exceeded'], [{ ...reply, costUsd: null }, 'unknown_cost'],
    [{ ...reply, model: 'other' }, 'wrong_model'],
  ]) {
    const result = await screen({ choose: () => response });
    assert.equal(result.calls, 1);
    assert.equal(result.stopReason, reason);
    assert.equal(result.costUsd, response.costUsd);
    assert.equal(result.summary[0].incomplete, 1);
  }
  let calls = 0;
  const failed = await screen({ repeats: 2, choose() {
    if (++calls === 2) throw new Error('private exception');
    return reply;
  } });
  assert.equal(failed.stopReason, 'chooser_failed');
  assert.equal(failed.costUsd, null);
  assert.equal(failed.knownCostUsd, 0.01);
  assert.ok(!JSON.stringify(failed).includes('private exception'));
  assert.equal((await screen({ signal: AbortSignal.abort() })).calls, 0);
});
