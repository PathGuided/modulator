import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyzeAbResults, collectResults, computeArmRuleInventory, exportBlindBundle, readReviewSubmission,
} from '../scripts/ab.mjs';
import { readSelfReview, reviewActivityRows, summarizeReviewActivity, summarizeReviewVerdicts } from '../scripts/ab-reviews.mjs';

const AB_SCRIPT = fileURLToPath(new URL('../scripts/ab.mjs', import.meta.url));
const REVIEWED_MODEL = 'deepseek/deepseek-flash';
const EXCLUDED_MODEL = 'openai/gpt-5.4-mini';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ab-reviews-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// node --test --test-name-pattern='review eligibility' test/ab-reviews.test.mjs
test('review eligibility names the setting that prevents a review', t => {
  const workDir = tempDir(t);
  const review = options => computeArmRuleInventory({ arm: 'p2-default-pack', model: REVIEWED_MODEL, workDir, ...options }).review;

  assert.deepEqual(review(), { eligible: true, reason: null });
  for (const [options, cause] of [
    [{ model: EXCLUDED_MODEL }, /excludes the model openai\/gpt-5\.4-mini/],
    [{ noReview: true }, /--no-review/],
    [{ role: 'review' }, /review task/],
    [{ disableRules: ['fresh-self-review'] }, /--disable-rule/],
    [{ silentRules: ['fresh-self-review'] }, /--silent-rule/],
    [{ arm: 'p1-rules-only' }, /without reviews/],
    [{ arm: 'p0-stock' }, /stock/],
  ]) {
    const result = review(options);
    assert.equal(result.eligible, false, String(cause));
    assert.match(result.reason, cause);
  }

  mkdirSync(join(workDir, '.modulator'));
  const configure = config => writeFileSync(join(workDir, '.modulator/config.json'),
    JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', ...config }));
  configure({ budgets: { retries: { max_review_passes_per_session: 0 } } });
  assert.match(review().reason, /max_review_passes_per_session to 0/);
  configure({ disabled_rules: ['fresh-self-review'] });
  assert.match(review().reason, /configuration/);
});

// node --test --test-name-pattern='without a review contrast' test/ab-reviews.test.mjs
test('a run without a review contrast stops before Pi starts, or warns when the arms still differ', t => {
  const root = tempDir(t);
  mkdirSync(join(root, 'repo'));
  writeFileSync(join(root, 'repo/a.txt'), 'a\n');
  writeFileSync(join(root, 'tasks.json'), JSON.stringify({
    tasks: [{ name: 't1', repo: './repo', prompt: 'Do work', check: 'node -e ""' }],
  }));
  const called = join(root, 'called');
  const pi = join(root, 'pi.mjs');
  writeFileSync(pi, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(called)}, 'x');
if (process.env.PI_MODULATOR_STATE_DIR) appendFileSync(process.env.PI_MODULATOR_STATE_DIR + '/ab-build.jsonl', '{"type":"activated"}\\n');
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [], usage: { cost: { total: 0 } } } }));
`, { mode: 0o755 });
  const run = (...args) => spawnSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', join(root, 'tasks.json'), '--pi', pi, '--out', join(root, 'out'), ...args,
  ], { encoding: 'utf8' });

  for (const [args, cause] of [
    [['--model', EXCLUDED_MODEL, '--arms', 'p1-rules-only,p2-default-pack'], /would repeat p1-rules-only: .*excludes the model/],
    [['--model', REVIEWED_MODEL, '--arms', 'p1-rules-only,p2-default-pack', '--no-review'], /would repeat p1-rules-only: --no-review/],
    [['--model', REVIEWED_MODEL, '--disable-rule', 'fresh-self-review', '--no-review'], /cannot run a review: fresh-self-review/],
  ]) {
    const stopped = run(...args);
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, cause);
    assert.equal(existsSync(called), false);
  }

  const warned = run('--model', EXCLUDED_MODEL, '--arms', 'p0-stock,p2-default-pack');
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stderr, /WARNING: p2-default-pack runs without a review on 1 of 1/);
  assert.equal(readFileSync(called, 'utf8'), 'xx');
  const { selfReview } = JSON.parse(readFileSync(join(root, 'out/t1/p2-default-pack-1/result.json'), 'utf8'));
  assert.equal(selfReview.eligible, false);
  assert.match(selfReview.ineligibleReason, /excludes the model/);
});

// node --test --test-name-pattern='build log' test/ab-reviews.test.mjs
test('the build log tells a review, a failed review, a skip and a missing record apart', () => {
  const at = '2026-01-01T00:00:10.000Z';
  const reply = (seconds, total) => JSON.stringify({
    type: 'message_end',
    message: { role: 'assistant', content: [], timestamp: Date.parse('2026-01-01T00:00:00Z') + seconds * 1000, usage: { cost: { total } } },
  });
  const jsonl = [reply(1, 0.01), reply(11, 0.02), reply(12, 0.03)].join('\n');
  const read = (rows, options) => readSelfReview({ rows: [{ type: 'activated' }, ...rows], records: [], jsonl, cutOff: false, ...options });
  const review = { type: 'review', reviewer_session_id: 'r1', usage: { spend_usd: 0.1 }, verdict: 'needs-fix', findings: 2, at };
  const finish = { type: 'finish', accepted: true, skip_reason: null, blocked_reason: null };
  const limit = { ...finish, skip_reason: 'the limit was reached' };

  assert.deepEqual(read([review, review, { ...finish, accepted: false }, limit]), {
    outcome: 'reviewed', reason: null, findingsReturned: true, findings: 2, enteredRepair: true, reviewCostUsd: 0.1, repairCostUsd: 0.05,
  });
  const passed = read([{ ...review, verdict: 'pass', findings: 0 }, finish]);
  assert.equal(passed.outcome, 'reviewed');
  assert.deepEqual([passed.findingsReturned, passed.enteredRepair, passed.repairCostUsd], [false, false, 0]);

  // A repository can allow a second review. The first one's findings still count.
  const second = read([review, { ...review, reviewer_session_id: 'r2', verdict: 'pass', findings: 0, at: '2026-01-01T00:00:13.000Z' }, finish]);
  assert.deepEqual([second.findingsReturned, second.findings, second.reviewCostUsd, second.repairCostUsd], [true, 2, 0.2, 0.05]);

  // A run stopped during the repair has an unfinished, unpriced message.
  assert.equal(read([review], { cutOff: true }).repairCostUsd, null);
  assert.equal(read([review], { cutOff: true, jsonl: reply(1, 0.01) }).enteredRepair, null);

  const failed = { ...review, verdict: 'failed', findings: 0 };
  const resumed = [failed, { ...finish, accepted: false, repair_after: 'r1' }, limit];
  const repaired = read(resumed);
  assert.deepEqual([repaired.outcome, repaired.enteredRepair, repaired.repairCostUsd], ['failed', true, 0.05]);
  assert.equal(read(resumed, { cutOff: true }).repairCostUsd, null);
  assert.equal(read([failed, finish]).enteredRepair, false);

  const timedOut = read([{ ...review, verdict: 'timeout', usage: { elapsed_ms: 5 } }]);
  assert.deepEqual([timedOut.outcome, timedOut.reason, timedOut.reviewCostUsd], ['failed', 'review ended as timeout', null]);
  assert.equal(read([{ ...finish, accepted: false, blocked_reason: 'no runner' }]).reason, 'no runner');
  const started = { mode: 'active', opportunity: { action_type: 'review' }, decision: { status: 'selected' } };
  const stopped = read([], { records: [started], cutOff: true });
  assert.deepEqual([stopped.outcome, stopped.reviewCostUsd], ['failed', null]);

  assert.deepEqual([read([limit]).outcome, read([limit]).reason, read([limit]).reviewCostUsd], ['skipped', 'the limit was reached', 0]);
  assert.equal(read([]).reason, 'the build ended without trying to finish');
  const missing = readSelfReview({ rows: [], records: [], jsonl, cutOff: false });
  assert.ok(Object.values(missing).every(value => value === null));
});

function writeStudy(dir, runFor, tasks = 12) {
  for (let i = 1; i <= tasks; i += 1) {
    for (const arm of ['p0-stock', 'p1-rules-only', 'p2-default-pack']) {
      const runDir = join(dir, `task-${i}`, `${arm}-1`);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, 'result.json'), JSON.stringify({
        task: `task-${i}`, arm, role: 'build', engine: 'v2', repeat: 1, model: REVIEWED_MODEL,
        noReview: arm !== 'p2-default-pack', gradedBy: 'blind', blindGraded: true, exitReason: 'completed',
        pass: false, costUsd: 0.05, turns: 5, ...runFor(arm, i),
      }));
    }
  }
}
const ran = { eligible: true, ineligibleReason: null, outcome: 'reviewed', reason: null, findingsReturned: true, findings: 1, enteredRepair: true, reviewCostUsd: 0.01, repairCostUsd: 0.02 };
const reviewComparison = analysis => analysis.secondary_comparisons.find(c => c.arm_b === 'p1-rules-only');

// node --test --test-name-pattern='every assigned build' test/ab-reviews.test.mjs
test('the comparison keeps every assigned build, including failed and skipped reviews', t => {
  const dir = tempDir(t);
  // Rules only passes tasks 1-8. With review, 2-23 pass: task 1 regresses and task 24's review fails.
  writeStudy(dir, (arm, i) => arm === 'p1-rules-only' ? { pass: i <= 8 } : arm === 'p0-stock' ? {} : {
    pass: i >= 2 && i <= 23,
    selfReview: i === 1 ? { ...ran, outcome: 'skipped', reason: 'finish checks are still unresolved (a, b)', findingsReturned: false, findings: 0, enteredRepair: false, reviewCostUsd: 0, repairCostUsd: 0 }
      : i === 24 ? { ...ran, outcome: 'failed', reason: 'review ended as timeout', findingsReturned: false, findings: 0, enteredRepair: false, reviewCostUsd: null, repairCostUsd: 0 }
        : ran,
    ...(i === 24 ? { exitReason: 'review_failed', costIncomplete: false } : {}),
  }, 24);
  const analysis = analyzeAbResults(dir, { resamples: 500, maxCppRatio: 1.2 });
  const { primary } = reviewComparison(analysis);
  assert.equal(primary.arms['p2-default-pack'].total_runs, 24);
  assert.equal(primary.arms['p2-default-pack'].total_passes, 22);
  assert.deepEqual([primary.pass_difference.tasks_gained, primary.pass_difference.tasks_lost], [15, 1]);

  const counts = analysis.review_activity['p2-default-pack'];
  assert.deepEqual([counts.assigned, counts.eligible, counts.reviewed, counts.failed, counts.skipped], [24, 24, 22, 1, 1]);
  assert.deepEqual(counts.skipped_reasons, { 'finish checks are still unresolved': 1 });
  assert.deepEqual([counts.received_findings, counts.entered_repair], [22, 22]);
  assert.deepEqual([counts.review_cost_usd, counts.unknown.review_cost_usd, counts.repair_cost_usd], [0.22, 1, 0.44]);
  assert.equal(analysis.review_activity['p1-rules-only'].reviewed, 0);
  assert.equal(analysis.review_effect.status, 'available');

  // The protocol recommends reviews by default only with a cost ceiling fixed in advance.
  assert.equal(analysis.review_effect.supports_default_on, true, analysis.review_effect.default_on_reasons.join('; '));
  const noCeiling = analyzeAbResults(dir, { resamples: 500 }).review_effect;
  assert.equal(noCeiling.supports_default_on, false);
  assert.match(noCeiling.default_on_reasons.join(), /max-cpp-ratio/);
});

// node --test --test-name-pattern='explicit review pair' test/ab-reviews.test.mjs
test('an explicit review pair keeps grading and sample safeguards and separates the cost ceiling', t => {
  const root = tempDir(t);
  const compare = (name, tasks, blindGraded, maxCppRatio) => {
    const dir = join(root, name);
    writeStudy(dir, (arm, i) => ({
      pass: arm === 'p2-default-pack' || i === 1, blindGraded,
      ...(arm === 'p2-default-pack' ? { selfReview: ran } : {}),
    }), tasks);
    return analyzeAbResults(dir, { baseline: 'p1-rules-only', treatment: 'p2-default-pack',
      minTasks: 2, resamples: 500, maxCppRatio });
  };
  for (const result of [compare('unblinded', 12, false, 2), compare('small', 8, true, 2)]) {
    assert.equal(result.primary_comparison.verdict, 'not_enough_runs');
    assert.equal(result.review_effect.supports_default_on, false);
  }
  const expensive = compare('expensive', 12, true, 0.01);
  assert.equal(expensive.primary_comparison.verdict, 'benefit');
  assert.equal(expensive.review_effect.supports_default_on, false);
});

// node --test --test-name-pattern='withholds the review effect' test/ab-reviews.test.mjs
test('analysis withholds the review effect when no build was or could be reviewed', t => {
  const root = tempDir(t);
  const analyze = (name, p2) => {
    // A large gain that a review cannot have caused.
    writeStudy(join(root, name), (arm, i) => arm === 'p2-default-pack' ? { pass: i <= 11, ...p2 } : arm === 'p1-rules-only' ? { activeRuleIds: ['edit-mismatch'] } : {});
    return analyzeAbResults(join(root, name), { resamples: 500 });
  };

  // Results saved before reviews were counted still list the rules that were active.
  const excluded = analyze('excluded', { model: EXCLUDED_MODEL, activeRuleIds: ['edit-mismatch'] });
  assert.equal(excluded.review_effect.status, 'absent');
  assert.match(excluded.review_effect.reason, /fresh-self-review was not active for the model openai\/gpt-5\.4-mini \(12\)/);
  assert.equal(reviewComparison(excluded).verdict, 'not_enough_runs');
  assert.doesNotMatch(reviewComparison(excluded).label, /Review Lift/);
  assert.equal(reviewComparison(excluded).primary.pass_difference.tasks_gained, 11);
  assert.equal(excluded.primary_comparison.verdict, 'benefit', 'the comparison with stock does not depend on reviews');

  const skipped = analyze('skipped', { selfReview: { ...ran, outcome: 'skipped', reason: 'the limit was reached', findingsReturned: false } });
  assert.equal(skipped.review_effect.status, 'absent');
  assert.match(skipped.review_effect.reason, /the limit was reached \(12\)/);

  const unrecorded = analyze('unrecorded', {});
  assert.equal(unrecorded.review_effect.status, 'unknown');
  assert.equal(unrecorded.review_activity['p2-default-pack'].reviewed, null);

  const older = analyze('older', { activeRuleIds: ['edit-mismatch', 'fresh-self-review'] });
  assert.equal(older.review_effect.status, 'available');
  assert.equal(older.review_activity['p2-default-pack'].eligible, 12);
  const [, rulesOnly, withReview] = reviewActivityRows(older.review_activity);
  assert.deepEqual([rulesOnly.Reviewed, withReview.Reviewed, withReview['Review cost']], ['0', 'unknown', 'unknown']);
  assert.equal(summarizeReviewActivity([{ arm: 'vanilla', engine: 'v1' }]), null);
});

const FINDING = { severity: 'HIGH', file: 'src/a.mjs', summary: 'Returns undefined', actionable: true };
const answer = (verdict, findings = []) => JSON.stringify({ verdict, summary: 'Reviewed.', findings });
const reply = text => ({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] } });
const toolResult = (details, isError = false) =>
  ({ type: 'message_end', message: { role: 'toolResult', toolName: 'modulator_complete_review', isError, details } });
const toJsonl = events => events.map(event => JSON.stringify(event)).join('\n') + '\n';

// node --test --test-name-pattern='review submission' test/ab-reviews.test.mjs
test('a review submission is read from the channel each arm has, and never from under a refusal', () => {
  const read = (arm, ...events) => {
    const { payload, problem } = readReviewSubmission(toJsonl(events), { arm });
    return payload?.verdict ?? problem;
  };
  const json = reply(answer('needs-fix', [FINDING]));
  const refused = toolResult({ ok: false, refused: true }, true);
  assert.equal(read('p1-rules-only', json), 'needs-fix');
  assert.equal(read('p1-rules-only', refused, json), 'invalid_verdict');
  assert.equal(read('p1-rules-only', refused, toolResult({ ok: true, verdict: 'pass', findings: [] }), json), 'pass');
  assert.equal(read('p1-rules-only', toolResult({}, true), reply('Done.')), 'invalid_verdict');
  // Stock Pi was asked for a block at the end of its report. Modulator does not read a verdict from one.
  const report = reply('Report.\n```json\n' + answer('pass') + '\n```');
  assert.equal(read('p0-stock', report), 'pass');
  assert.equal(read('p1-rules-only', report), 'invalid_verdict');
  for (const arm of ['p0-stock', 'p1-rules-only']) {
    assert.equal(read(arm, reply('{"verdict":"needs-fix","findings":[')), 'invalid_verdict');
    assert.equal(read(arm, reply('The change looks correct.')), 'missing_verdict');
  }
});

// node --test --test-name-pattern='blocking finding in a guided reply' test/ab-reviews.test.mjs
test('a blocking finding in a guided reply requires repair and retains its original details', () => {
  const log = toJsonl([reply(answer('pass', [FINDING]))]);
  const { payload } = readReviewSubmission(log, { arm: 'profiled' });
  assert.equal(payload.verdict, 'needs-fix');
  assert.deepEqual(payload.findings, [FINDING]);
  assert.equal(readReviewSubmission(log, { arm: 'vanilla' }).payload.verdict, 'pass');
});

// node --test --test-name-pattern='custom review check' test/ab-reviews.test.mjs
test('a custom review check takes precedence over expected_verdict for a prose answer', t => {
  const root = tempDir(t);
  mkdirSync(join(root, 'starter'));
  writeFileSync(join(root, 'starter', 'readme'), 'starter');
  const task = {
    name: 'prose', role: 'review', repo: 'starter', prompt: 'Describe the change.',
    check: 'node -e "process.exit(0)"', expected_verdict: 'pass',
  };
  writeFileSync(join(root, 'tasks.json'), JSON.stringify({ tasks: [task] }));
  const pi = join(root, 'pi.mjs');
  const promptFile = join(root, 'prompt.txt');
  writeFileSync(pi, `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(promptFile)}, process.argv.at(-1));
console.log(${JSON.stringify(toJsonl([reply('The change adds a check.')]))});
`, { mode: 0o755 });
  const out = join(root, 'out');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', join(root, 'tasks.json'), '--model', 'test', '--arms', 'profiled', '--pi', pi, '--out', out,
  ]);
  const [result] = collectResults(out);
  assert.deepEqual([result.gradedBy, result.exitReason, result.pass], ['check', 'completed', true]);
  assert.doesNotMatch(readFileSync(promptFile, 'utf8'), /modulator_complete_review/);
});

// node --test --test-name-pattern='counts unusable verdicts' test/ab-reviews.test.mjs
test('a review comparison asks both arms for the same verdict and counts unusable verdicts apart from wrong ones', t => {
  const root = tempDir(t);
  mkdirSync(join(root, 'starter'));
  writeFileSync(join(root, 'starter', 'readme'), 'starter');
  const outcomes = { correct: 'needs-fix', wrong: 'pass', invalid: 'maybe', missing: null };
  writeFileSync(join(root, 'tasks.json'), JSON.stringify({
    tasks: Object.keys(outcomes).map(name => ({ name, role: 'review', repo: 'starter', prompt: `Task ${name}.`, expected_verdict: 'needs-fix' })),
  }));
  const pi = join(root, 'pi.mjs');
  writeFileSync(pi, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const prompt = process.argv.at(-1);
const guided = process.argv.includes('--modulator-role');
appendFileSync(${JSON.stringify(join(root, 'prompts.jsonl'))}, JSON.stringify({ guided, prompt }) + '\\n');
const verdict = ${JSON.stringify(outcomes)}[/Task (\\w+)/.exec(prompt)[1]];
const message = (role, rest) => console.log(JSON.stringify({ type: 'message_end', message: { role, ...rest } }));
if (guided && verdict) message('toolResult', { toolName: 'modulator_complete_review', isError: verdict === 'maybe',
  details: verdict === 'maybe' ? {} : { ok: true, verdict, findings: [] } });
message('assistant', { stopReason: 'stop', content: guided || !verdict ? 'Done.' : JSON.stringify({ verdict, findings: [] }) });
`, { mode: 0o755 });
  const out = join(root, 'out');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', join(root, 'tasks.json'), '--model', 'test', '--arms', 'vanilla,profiled', '--pi', pi, '--out', out,
  ]);

  const prompts = readFileSync(join(root, 'prompts.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const shape = /\{"verdict".*\}`/;
  for (const { guided, prompt } of prompts) {
    assert.equal(shape.exec(prompt)[0], shape.exec(prompts[0].prompt)[0]);
    assert.equal(prompt.includes('modulator_complete_review'), guided);
  }
  const counts = { assigned: 4, correct: 1, wrong: 1, invalid: 1, missing: 1, unfinished: 0 };
  assert.deepEqual(summarizeReviewVerdicts(collectResults(out)), { vanilla: counts, profiled: counts });
  const analysis = analyzeAbResults(out, { resamples: 100 });
  assert.deepEqual(analysis.review_verdicts, { vanilla: counts, profiled: counts });
  for (const arm of ['vanilla', 'profiled']) {
    assert.equal(analysis.primary_comparison.primary.arms[arm].total_runs, 4);
    assert.equal(analysis.primary_comparison.primary.arms[arm].total_passes, 1);
  }
});

// node --test --test-name-pattern='older review results' test/ab-reviews.test.mjs
test('older review results keep their verdict and their blind submission', t => {
  const root = tempDir(t);
  const older = { task: 'audit', role: 'review', engine: 'v2', repeat: 1, model: REVIEWED_MODEL, gradedBy: 'expected_verdict' };
  const write = (name, arm, result) => {
    const dir = join(root, name, 'audit', `${arm}-1`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'events.jsonl'), toJsonl([reply(answer('pass'))]));
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ ...older, arm, ...result }));
  };
  write('out', 'p0-stock', { pass: true, reviewVerdict: 'pass' });
  write('out', 'p1-rules-only', { pass: false, reviewVerdict: null }); // Saved without an exit reason.
  assert.deepEqual(Object.values(summarizeReviewVerdicts(collectResults(join(root, 'out')))).map(c => [c.correct, c.missing]), [[1, 0], [0, 1]]);
  assert.equal(summarizeReviewVerdicts([{ ...older, arm: 'vanilla', gradedBy: 'check' }]), null);

  // This run was saved when a verdict in the reply did not count, so its submission had none.
  write('blind', 'p1-rules-only', { pass: false, reviewVerdict: null, exitReason: 'missing_verdict' });
  const { blindMap } = exportBlindBundle(join(root, 'blind'), join(root, 'bundle'), { mapPath: join(root, 'map.json') });
  assert.deepEqual(blindMap.submissions.map(s => s.valid_submission), [false]);
});
