import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  executeWitnessAgainstCandidate,
  extractFencedJs,
  gradeCandidateOrRepair,
} from './grader.mjs';
import { buildRepairMessages, buildWitnessMessages } from './prompts.mjs';
import { TASKS, TASK_BY_ID } from './tasks.mjs';

function applySurgicalFixes(task) {
  const c = task.candidateCode;
  if (task.id === 'fenced-slot-lease-pool-bug') {
    return c.replace(
      's.expiresAt += extraMs;\n      count++;',
      's.expiresAt += extraMs;\n      this._pushExp(s.expiresAt, slotId, s.fence);\n      count++;',
    );
  }
  if (task.id === 'lazy-rate-token-tree-bug') {
    return c.replace(
      'g.rate = ratePerSec;\n    g.cap = cap;\n    this._syncGroup(g, nowSec);',
      'this._syncGroup(g, nowSec);\n    g.rate = ratePerSec;\n    g.cap = cap;',
    );
  }
  if (task.id === 'minfreq-jump-lfu-cache-bug') {
    return c.replace(
      'if (oldF === this.minFreq && !this.tiers.has(oldF)) {\n      this.minFreq = nextF;\n    }',
      'if (oldF === this.minFreq && !this.tiers.has(oldF)) {\n      this._advanceMinFrom(oldF + 1);\n    }',
    );
  }
  if (task.id === 'interior-split-byte-map-bug') {
    return c.replace(
      'if (s.lo < lo && s.hi > hi) {\n        this._addBytes(s.tag, -(s.hi - lo));',
      'if (s.lo < lo && s.hi > hi) {\n        this._addBytes(s.tag, -(hi - lo));',
    );
  }
  if (task.id === 'wrapped-ring-quantile-bug') {
    return c.replace(
      'const v = this.ring[this.head + i];',
      'const v = this.ring[(this.head + i) % this.ring.length];',
    );
  }
  if (task.id === 'partial-fill-auction-book-bug') {
    return c.replace(
      'node.qty -= need;\n          this._addVol(side, p, -need);',
      'node.qty -= need;\n          const rec = this.orders.get(node.orderId);\n          if (rec) rec.qty = node.qty;\n          this._addVol(side, p, -need);',
    );
  }
  if (task.id === 'dag-critical-path-memo-bug') {
    return c.replace(
      'this._invalidateFrom(beforeId);\n    return true;',
      'this._invalidateFrom(afterId);\n    return true;',
    );
  }
  if (task.id === 'fefo-credit-revoke-refund-bug') {
    return c.replace(
      'if (grant.exp > nowMs) {',
      'if (!grant.revoked && grant.exp > nowMs) {',
    );
  }
  throw new Error(`No surgical fix defined for ${task.id}`);
}

// Count calls from the workload separately so instrumentation cannot affect timing.
// Bind methods to the real instance to exclude internal calls between methods.
function checkOperationBudget(task, Candidate) {
  const match = task.spec.match(/`([\d,]+)` operations/);
  assert.ok(match, `Missing operation limit for ${task.id}`);
  const limit = Number(match[1].replaceAll(',', ''));
  let calls = 0;
  function Counted(...args) {
    return new Proxy(new Candidate(...args), {
      get(target, method) {
        return (...params) => {
          calls++;
          return target[method](...params);
        };
      },
    });
  }
  vm.runInNewContext(`(${task.benchScript})(Counted)`, { Counted }, { timeout: 1800 });
  assert.ok(calls <= limit, `${task.id} benchmark used ${calls} operations, limit ${limit}`);
}

export function runChecks() {
  const plan = JSON.parse(
    readFileSync(new URL('./trials/greybox-post-build-witness/plan.json', import.meta.url), 'utf8'),
  );
  checkPlan(plan);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.deepEqual(plan.primary, [
    'code-visible-3probe-witness',
    'greybox-targeted-oracle-witness',
  ]);

  const { planHash, jobs } = assignments(plan);
  assert.equal(planHash, digest(plan));
  assert.equal(jobs.length, 144);

  const buggyCount = TASKS.filter((t) => t.isBuggyCandidate).length;
  const okCount = TASKS.filter((t) => !t.isBuggyCandidate).length;
  assert.equal(buggyCount, 8);
  assert.equal(okCount, 4);

  // Check fenced extractor and witness sandbox basics
  assert.equal(extractFencedJs('prose\n```js\nfunction runWitness(Impl) {}\n```\n'), 'function runWitness(Impl) {}');

  for (const task of TASKS) {
    // 1. Candidate code must contain zero comments so no hints leak
    assert.ok(!/\/\/|\/\*/.test(task.candidateCode), `Comment found in ${task.id} candidateCode`);

    // 2. Prompt hygiene checks across all 3 arms + repair
    for (const arm of Object.keys(plan.arms)) {
      const msgs = buildWitnessMessages(task, arm);
      const userContent = msgs[1].content;
      assert.ok(!userContent.includes(task.id), `Prompt leaked task id ${task.id}`);
      if (arm === 'blind-random-oracle-witness') {
        assert.ok(
          !userContent.includes(task.candidateCode.slice(40, 120)),
          `Blind arm leaked candidateCode on ${task.id}`,
        );
      } else {
        assert.ok(userContent.includes(task.candidateCode));
      }
    }
    const repMsgs = buildRepairMessages(task, 'Error: sample trace divergence');
    assert.ok(repMsgs[1].content.includes('sample trace divergence'));

    // 3. Smoke test must pass on every candidate build
    const ctx = vm.createContext({ structuredClone });
    vm.runInContext(`${task.candidateCode}\n;globalThis.__C = ${task.className};`, ctx, { timeout: 600 });
    task.smokeTest(ctx.__C);
    checkOperationBudget(task, ctx.__C);

    // 4. Hidden traces must cover every declared public method in publicSignature
    const declaredMethods = [...task.publicSignature.matchAll(/^\s+([A-Za-z0-9_]+)\s*\(/gm)]
      .map((m) => m[1])
      .filter((m) => m !== 'constructor');
    const traces = task.genHiddenTraces();
    assert.equal(traces.length, 200, `Expected 200 hidden traces on ${task.id}`);
    const seenMethods = new Set();
    for (const tr of traces) {
      for (const [m] of tr.ops) seenMethods.add(m);
    }
    for (const m of declaredMethods) {
      assert.ok(seenMethods.has(m), `Hidden traces on ${task.id} never exercised method ${m}`);
    }

    // 5. Two-gate grading of candidateCode + surgical reference fix
    const candGrade = gradeCandidateOrRepair(task, task.candidateCode);
    if (task.isBuggyCandidate) {
      assert.equal(
        candGrade.functionalOk,
        false,
        `Expected buggy candidate ${task.id} to fail hidden oracle`,
      );
      const fixedCode = applySurgicalFixes(task);
      assert.notEqual(fixedCode, task.candidateCode, `Surgical fix did not match target on ${task.id}`);
      const fixedGrade = gradeCandidateOrRepair(task, fixedCode);
      assert.equal(
        fixedGrade.functionalOk,
        true,
        `Surgical fix on ${task.id} failed functional oracle: ${fixedGrade.reason}`,
      );
      assert.equal(
        fixedGrade.complexityOk,
        true,
        `Surgical fix on ${task.id} failed complexity gate (${fixedGrade.benchMs}ms): ${fixedGrade.reason}`,
      );
    } else {
      assert.equal(
        candGrade.functionalOk,
        true,
        `Valid control ${task.id} failed functional oracle: ${candGrade.reason}`,
      );
      assert.equal(
        candGrade.complexityOk,
        true,
        `Valid control ${task.id} failed complexity gate (${candGrade.benchMs}ms): ${candGrade.reason}`,
      );
      assert.ok(candGrade.benchMs <= 60, `Expected valid control ${task.id} <= 60ms, got ${candGrade.benchMs}ms`);
    }

    // 6. Verify witness executor handles both passing and throwing witnesses cleanly
    const noopRes = executeWitnessAgainstCandidate(task, 'function runWitness(Impl) { new Impl(2); }');
    assert.equal(noopRes.validWitness, true);
    assert.equal(noopRes.triggered, false);
    const throwRes = executeWitnessAgainstCandidate(
      task,
      'function runWitness(Impl) { throw new Error("boom"); }',
    );
    assert.equal(throwRes.validWitness, true);
    assert.equal(throwRes.triggered, true);
  }

  return { planHash, tasks: TASKS.length };
}

if (import.meta.main) {
  const info = runChecks();
  console.log(`check ok: ${info.tasks} tasks verified across smoke tests, 2,400 hidden traces, surgical fixes & <=160ms benchmarks (planHash=${info.planHash})`);
}
