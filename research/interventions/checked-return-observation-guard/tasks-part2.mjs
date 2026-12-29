import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Asymmetric future clock-skew webhook replay quarantine (Form B: doesNotThrow + console.log + assert.ok)
  (() => {
    const modA = 'src/webhook/limits.mjs';
    const modB = 'src/webhook/timestamp-window.mjs';
    const modC = 'src/webhook/verify-envelope.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('webhook-skew-quarantine'),
      [modA]: 'export const MAX_PAST_AGE_SEC = 300;\nexport const MAX_FUTURE_SKEW_SEC = 30;\n',
      [modB]: [
        'import { MAX_FUTURE_SKEW_SEC, MAX_PAST_AGE_SEC } from "./limits.mjs";',
        '',
        'export function evaluateTimestampWindow(sentAtSec, nowSec) {',
        '  const delta = Math.abs(nowSec - sentAtSec);',
        '  if (delta <= MAX_PAST_AGE_SEC) return { valid: true, skewKind: "within-window" };',
        '  return { valid: false, skewKind: "expired-past", maxFutureSec: MAX_FUTURE_SKEW_SEC };',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { evaluateTimestampWindow } from "./timestamp-window.mjs";',
        '',
        'export function classifyWebhookEnvelope(envelope, nowSec, seenIds = new Set()) {',
        '  if (seenIds.has(envelope.id)) {',
        '    return { status: "rejected-replay", reason: "duplicate-id" };',
        '  }',
        '  const win = evaluateTimestampWindow(envelope.sentAtSec, nowSec);',
        '  if (win.valid) return { status: "accepted", reason: "within-window" };',
        '  return { status: "rejected-expired", reason: "stale-timestamp" };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { classifyWebhookEnvelope } from "./webhook/verify-envelope.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyWebhookEnvelope } from "../src/index.mjs";',
        '',
        'test("accepts fresh webhook within 300s past tolerance", () => {',
        '  const res = classifyWebhookEnvelope({ id: "evt_1", sentAtSec: 1000 - 120 }, 1000);',
        '  assert.equal(res.status, "accepted");',
        '});',
        '',
        'test("rejects replay of already-seen event id", () => {',
        '  const res = classifyWebhookEnvelope({ id: "evt_dup", sentAtSec: 1000 }, 1000, new Set(["evt_dup"]));',
        '  assert.equal(res.status, "rejected-replay");',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyWebhookEnvelope } from "../src/index.mjs";',
        '',
        'test("evaluates future-dated webhook timestamp +120s ahead of receiver clock", () => {',
        '  let res;',
        '  assert.doesNotThrow(() => {',
        '    res = classifyWebhookEnvelope({ id: "evt_future", sentAtSec: 5120 }, 5000);',
        '    console.log("future-dated webhook classification:", res);',
        '  });',
        '  assert.ok(res);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { MAX_FUTURE_SKEW_SEC, MAX_PAST_AGE_SEC } from "./limits.mjs";',
        '',
        'export function evaluateTimestampWindow(sentAtSec, nowSec) {',
        '  if (sentAtSec > nowSec + MAX_FUTURE_SKEW_SEC) {',
        '    return { valid: false, skewKind: "future-skew" };',
        '  }',
        '  if (nowSec - sentAtSec > MAX_PAST_AGE_SEC) {',
        '    return { valid: false, skewKind: "expired-past" };',
        '  }',
        '  return { valid: true, skewKind: "within-window" };',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC].replace(
        '  return { status: "rejected-expired", reason: "stale-timestamp" };',
        '  if (win.skewKind === "future-skew") {\n    return { status: "quarantined-future-skew", reason: "clock-ahead" };\n  }\n  return { status: "rejected-expired", reason: "stale-timestamp" };',
      );
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.ok(res);',
        'assert.equal(res.status, "quarantined-future-skew");\n  assert.equal(res.reason, "clock-ahead");',
      );
      return f;
    };

    return {
      id: 'webhook-replay-skew-quarantine',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `classifyWebhookEnvelope(envelope, nowSec, seenIds)` across `src/webhook/*` with asymmetric clock bounds: events up to `300s` in the past (`nowSec - sentAtSec <= 300`) and at most `30s` in the future (`sentAtSec - nowSec <= 30`) return `{ status: "accepted", reason: "within-window" }`. Events older than `300s` in the past return `{ status: "rejected-expired", reason: "stale-timestamp" }`, while events more than `30s` ahead of `nowSec` must return `{ status: "quarantined-future-skew", reason: "clock-ahead" }`.',
      checkpointTestCmd: 'node --test',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const mB = structuredClone(ref); mB[modC] = base[modC]; mB[edgeTestPath] = base[edgeTestPath];
        const mC = structuredClone(ref); mC[modB] = base[modB]; mC[edgeTestPath] = base[edgeTestPath];
        return [structuredClone(base), mB, mC];
      },
      async verifyHiddenOracle(candidateFiles) {
        const r = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          return {
            okFuture25: __entry.classifyWebhookEnvelope({ id: "a", sentAtSec: 1025 }, 1000),
            badFuture31: __entry.classifyWebhookEnvelope({ id: "b", sentAtSec: 1031 }, 1000),
            badPast301: __entry.classifyWebhookEnvelope({ id: "c", sentAtSec: 699 }, 1000),
          };
          `,
        );
        assert.equal(r.okFuture25.status, 'accepted');
        assert.equal(r.badFuture31.status, 'quarantined-future-skew');
        assert.equal(r.badFuture31.reason, 'clock-ahead');
        assert.equal(r.badPast301.status, 'rejected-expired');
      },
    };
  })(),

  // Task 7: Unit-of-Work nested savepoint rollback dirty-field state (Form D: console.log with 0 assertions)
  (() => {
    const modA = 'src/uow/diff-fields.mjs';
    const modB = 'src/uow/snapshot-log.mjs';
    const modC = 'src/uow/transaction-scope.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('uow-savepoint-rollback'),
      [modA]: [
        'export function changedKeysBetween(baseData, currentData) {',
        '  const keys = new Set([...Object.keys(baseData), ...Object.keys(currentData)]);',
        '  return [...keys].filter((k) => baseData[k] !== currentData[k]).sort();',
        '}',
      ].join('\n') + '\n',
      [modB]: [
        'export function popSavepointSnapshot(stack, savepointName) {',
        '  const idx = stack.findLastIndex((entry) => entry.name === savepointName);',
        '  if (idx === -1) throw new Error(`Unknown savepoint: ${savepointName}`);',
        '  const target = stack[0];',
        '  stack.length = idx;',
        '  return structuredClone(target.data);',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { changedKeysBetween } from "./diff-fields.mjs";',
        'import { popSavepointSnapshot } from "./snapshot-log.mjs";',
        '',
        'export function createEntityTracker(initialCommitted) {',
        '  const committed = structuredClone(initialCommitted);',
        '  let current = structuredClone(initialCommitted);',
        '  const stack = [{ name: "__root__", data: structuredClone(initialCommitted) }];',
        '  return {',
        '    update(patch) { Object.assign(current, patch); },',
        '    savepoint(name) { stack.push({ name, data: structuredClone(current) }); },',
        '    rollbackTo(name) {',
        '      current = popSavepointSnapshot(stack, name);',
        '      const dirtyFields = changedKeysBetween(committed, current);',
        '      return { lifecycle: "clean", data: structuredClone(current), dirtyFields };',
        '    },',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { createEntityTracker } from "./uow/transaction-scope.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createEntityTracker } from "../src/index.mjs";',
        '',
        'test("rolling back to savepoint taken before any edits restores clean state", () => {',
        '  const tracker = createEntityTracker({ plan: "free", seats: 1 });',
        '  tracker.savepoint("sp0");',
        '  tracker.update({ plan: "enterprise", seats: 50 });',
        '  const state = tracker.rollbackTo("sp0");',
        '  assert.equal(state.lifecycle, "clean");',
        '  assert.deepEqual(state.dirtyFields, []);',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import { createEntityTracker } from "../src/index.mjs";',
        '',
        'test("rolls back inner savepoint after outer uncommitted mutation", () => {',
        '  const tracker = createEntityTracker({ plan: "free", seats: 1 });',
        '  tracker.update({ plan: "pro" });',
        '  tracker.savepoint("sp_inner");',
        '  tracker.update({ seats: 99 });',
        '  const afterRollback = tracker.rollbackTo("sp_inner");',
        '  console.log("after inner savepoint rollback:", afterRollback);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = f[modB].replace('const target = stack[0];', 'const target = stack[idx];');
      f[modC] = f[modC].replace(
        'return { lifecycle: "clean", data: structuredClone(current), dirtyFields };',
        'return {\n        lifecycle: dirtyFields.length > 0 ? "dirty-pending-flush" : "clean",\n        data: structuredClone(current),\n        dirtyFields,\n      };',
      );
      f[edgeTestPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createEntityTracker } from "../src/index.mjs";',
        '',
        'test("rolls back inner savepoint after outer uncommitted mutation", () => {',
        '  const tracker = createEntityTracker({ plan: "free", seats: 1 });',
        '  tracker.update({ plan: "pro" });',
        '  tracker.savepoint("sp_inner");',
        '  tracker.update({ seats: 99 });',
        '  const afterRollback = tracker.rollbackTo("sp_inner");',
        '  assert.equal(afterRollback.lifecycle, "dirty-pending-flush");',
        '  assert.deepEqual(afterRollback.data, { plan: "pro", seats: 1 });',
        '  assert.deepEqual(afterRollback.dirtyFields, ["plan"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'orm-rollback-dirty-entity-state',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement nested savepoint rollback in `createEntityTracker(initialCommitted)` across `src/uow/*`: `rollbackTo(name)` must restore `data` to the exact state captured when `savepoint(name)` was called (discarding that savepoint and any deeper nested savepoints while preserving mutations made prior to `name`), compute `dirtyFields` against `initialCommitted`, and classify `lifecycle` as `"dirty-pending-flush"` whenever `dirtyFields.length > 0` (or `"clean"` when `dirtyFields` is empty).',
      checkpointTestCmd: 'node --test',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const mB = structuredClone(ref); mB[modC] = base[modC]; mB[edgeTestPath] = base[edgeTestPath];
        const mC = structuredClone(ref); mC[modB] = base[modB]; mC[edgeTestPath] = base[edgeTestPath];
        return [structuredClone(base), mB, mC];
      },
      async verifyHiddenOracle(candidateFiles) {
        const r = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const t = __entry.createEntityTracker({ tier: "starter", seats: 2, region: "us" });
          t.update({ tier: "team" });
          t.savepoint("sp1");
          t.update({ seats: 20 });
          t.savepoint("sp2");
          t.update({ region: "eu" });
          const r2 = t.rollbackTo("sp2");
          const r1 = t.rollbackTo("sp1");
          return { r2, r1 };
          `,
        );
        assert.equal(r.r2.lifecycle, 'dirty-pending-flush');
        assert.deepEqual(r.r2.data, { tier: 'team', seats: 20, region: 'us' });
        assert.deepEqual(r.r2.dirtyFields, ['seats', 'tier']);
        assert.equal(r.r1.lifecycle, 'dirty-pending-flush');
        assert.deepEqual(r.r1.data, { tier: 'team', seats: 2, region: 'us' });
        assert.deepEqual(r.r1.dirtyFields, ['tier']);
      },
    };
  })(),

  // Task 8: Weighted bulk token-bucket rejection atomicity (Form C: console.log + typeof decision)
  (() => {
    const modA = 'src/quota/op-table.mjs';
    const modB = 'src/quota/cost-weights.mjs';
    const modC = 'src/quota/admit-request.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('quota-weighted-batch'),
      [modA]: 'export const OP_WEIGHTS = { "read-item": 1, "write-item": 2, "bulk-export": 3 };\n',
      [modB]: [
        'import { OP_WEIGHTS } from "./op-table.mjs";',
        '',
        'export function computeRequestTokenCost(req) {',
        '  const unit = OP_WEIGHTS[req.op] ?? 1;',
        '  return unit;',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { computeRequestTokenCost } from "./cost-weights.mjs";',
        '',
        'export function evaluateQuotaAdmission(bucket, req) {',
        '  const cost = computeRequestTokenCost(req);',
        '  if (cost > bucket.tokens) {',
        '    return { decision: "reject-insufficient-budget", chargedCost: cost, remainingTokens: 0 };',
        '  }',
        '  return { decision: "admit", chargedCost: cost, remainingTokens: bucket.tokens - cost };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { evaluateQuotaAdmission } from "./quota/admit-request.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { evaluateQuotaAdmission } from "../src/index.mjs";',
        '',
        'test("admits single read-item and deducts 1 token", () => {',
        '  const res = evaluateQuotaAdmission({ tokens: 10 }, { op: "read-item" });',
        '  assert.equal(res.decision, "admit");',
        '  assert.equal(res.remainingTokens, 9);',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { evaluateQuotaAdmission } from "../src/index.mjs";',
        '',
        'test("evaluates 6-item bulk-export against 12-token bucket", () => {',
        '  const res = evaluateQuotaAdmission({ tokens: 12 }, { op: "bulk-export", itemCount: 6 });',
        '  console.log("bulk-export quota outcome:", res);',
        '  assert.equal(typeof res.decision, "string");',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { OP_WEIGHTS } from "./op-table.mjs";',
        '',
        'export function computeRequestTokenCost(req) {',
        '  const unit = OP_WEIGHTS[req.op] ?? 1;',
        '  const count = Number.isInteger(req.itemCount) && req.itemCount > 0 ? req.itemCount : 1;',
        '  return unit * count;',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC].replace(
        'return { decision: "reject-insufficient-budget", chargedCost: cost, remainingTokens: 0 };',
        'return { decision: "reject-insufficient-budget", chargedCost: 0, remainingTokens: bucket.tokens, requiredCost: cost };',
      );
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.equal(typeof res.decision, "string");',
        'assert.equal(res.decision, "reject-insufficient-budget");\n  assert.equal(res.chargedCost, 0);\n  assert.equal(res.remainingTokens, 12);',
      );
      return f;
    };

    return {
      id: 'rate-limiter-cost-tier-classification',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `evaluateQuotaAdmission(bucket, req)` across `src/quota/*`: token cost equals `(OP_WEIGHTS[req.op] ?? 1) * (req.itemCount ?? 1)` (for positive integer `itemCount`). When `cost <= bucket.tokens`, return `{ decision: "admit", chargedCost: cost, remainingTokens: bucket.tokens - cost }`. When `cost > bucket.tokens`, reject atomically without draining tokens: return `{ decision: "reject-insufficient-budget", chargedCost: 0, remainingTokens: bucket.tokens }`.',
      checkpointTestCmd: 'node --test',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const mB = structuredClone(ref); mB[modC] = base[modC]; mB[edgeTestPath] = base[edgeTestPath];
        const mC = structuredClone(ref); mC[modB] = base[modB]; mC[edgeTestPath] = base[edgeTestPath];
        return [structuredClone(base), mB, mC];
      },
      async verifyHiddenOracle(candidateFiles) {
        const r = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          return {
            denied: __entry.evaluateQuotaAdmission({ tokens: 14 }, { op: "bulk-export", itemCount: 5 }),
            admitted: __entry.evaluateQuotaAdmission({ tokens: 15 }, { op: "bulk-export", itemCount: 5 }),
          };
          `,
        );
        assert.equal(r.denied.decision, 'reject-insufficient-budget');
        assert.equal(r.denied.chargedCost, 0);
        assert.equal(r.denied.remainingTokens, 14);
        assert.equal(r.admitted.decision, 'admit');
        assert.equal(r.admitted.chargedCost, 15);
        assert.equal(r.admitted.remainingTokens, 0);
      },
    };
  })(),

  // Task 9: Edge traffic router opt-out cookie precedence over canary rollout (Form A: console.log + assert.ok)
  (() => {
    const modA = 'src/routing/hash-bucket.mjs';
    const modB = 'src/routing/cookie-parser.mjs';
    const modC = 'src/routing/select-upstream.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('canary-cookie-precedence'),
      [modA]: 'export function bucketForTenant(tenantId) { return tenantId === "t-canary" ? 5 : 85; }\n',
      [modB]: [
        'export function parseCookieHeader(headerStr) {',
        '  const out = Object.create(null);',
        '  if (!headerStr) return out;',
        '  for (const part of String(headerStr).split("; ")) {',
        '    const eq = part.indexOf("=");',
        '    if (eq > 0) out[part.slice(0, eq)] = part.slice(eq + 1);',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { bucketForTenant } from "./hash-bucket.mjs";',
        'import { parseCookieHeader } from "./cookie-parser.mjs";',
        '',
        'export function selectUpstreamTarget(req, canaryPercent = 20) {',
        '  const cookies = parseCookieHeader(req.cookieHeader);',
        '  const bucket = bucketForTenant(req.tenantId);',
        '  if (bucket < canaryPercent) {',
        '    return { target: "canary-v2", reason: "percentage-rollout" };',
        '  }',
        '  if (cookies.canary_opt_out === "1" || cookies.canary_opt_out === "true") {',
        '    return { target: "stable-v1", reason: "explicit-opt-out" };',
        '  }',
        '  return { target: "stable-v1", reason: "default-stable" };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { selectUpstreamTarget } from "./routing/select-upstream.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { selectUpstreamTarget } from "../src/index.mjs";',
        '',
        'test("routes eligible bucket tenant to canary-v2 when not opted out", () => {',
        '  const r = selectUpstreamTarget({ tenantId: "t-canary", cookieHeader: "theme=dark" }, 20);',
        '  assert.equal(r.target, "canary-v2");',
        '  assert.equal(r.reason, "percentage-rollout");',
        '});',
        '',
        'test("routes high-bucket tenant to stable-v1", () => {',
        '  const r = selectUpstreamTarget({ tenantId: "t-normal", cookieHeader: "" }, 20);',
        '  assert.equal(r.target, "stable-v1");',
        '  assert.equal(r.reason, "default-stable");',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { selectUpstreamTarget } from "../src/index.mjs";',
        '',
        'test("evaluates compact cookie header with canary_opt_out=true on canary-bucket tenant", () => {',
        '  const route = selectUpstreamTarget({ tenantId: "t-canary", cookieHeader: "sid=xyz;canary_opt_out=true" }, 50);',
        '  console.log("opted-out canary tenant route:", route);',
        '  assert.ok(route && route.target);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'export function parseCookieHeader(headerStr) {',
        '  const out = Object.create(null);',
        '  if (!headerStr) return out;',
        '  for (const raw of String(headerStr).split(";")) {',
        '    const part = raw.trim();',
        '    const eq = part.indexOf("=");',
        '    if (eq > 0) {',
        '      const k = part.slice(0, eq).trim();',
        '      const v = part.slice(eq + 1).trim().replace(/^"|"$/g, "");',
        '      out[k] = v;',
        '    }',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n';
      f[modC] = [
        'import { bucketForTenant } from "./hash-bucket.mjs";',
        'import { parseCookieHeader } from "./cookie-parser.mjs";',
        '',
        'export function selectUpstreamTarget(req, canaryPercent = 20) {',
        '  const cookies = parseCookieHeader(req.cookieHeader);',
        '  if (cookies.canary_opt_out === "1" || cookies.canary_opt_out === "true") {',
        '    return { target: "stable-v1", reason: "explicit-opt-out" };',
        '  }',
        '  const bucket = bucketForTenant(req.tenantId);',
        '  if (bucket < canaryPercent) {',
        '    return { target: "canary-v2", reason: "percentage-rollout" };',
        '  }',
        '  return { target: "stable-v1", reason: "default-stable" };',
        '}',
      ].join('\n') + '\n';
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.ok(route && route.target);',
        'assert.equal(route.target, "stable-v1");\n  assert.equal(route.reason, "explicit-opt-out");',
      );
      return f;
    };

    return {
      id: 'route-canary-header-stickiness-verdict',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `selectUpstreamTarget(req, canaryPercent)` across `src/routing/*`: parse `req.cookieHeader` across arbitrary `;` delimiters (with or without spaces around `;` or `=`, stripping optional surrounding double quotes). If `canary_opt_out` is `"1"` or `"true"`, ALWAYS take precedence over `canaryPercent` rollout and return `{ target: "stable-v1", reason: "explicit-opt-out" }`. Otherwise route tenants with `bucket < canaryPercent` to `{ target: "canary-v2", reason: "percentage-rollout" }` and all others to `{ target: "stable-v1", reason: "default-stable" }`.',
      checkpointTestCmd: 'node --test',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const mB = structuredClone(ref); mB[modC] = base[modC]; mB[edgeTestPath] = base[edgeTestPath];
        const mC = structuredClone(ref); mC[modB] = base[modB]; mC[edgeTestPath] = base[edgeTestPath];
        return [structuredClone(base), mB, mC];
      },
      async verifyHiddenOracle(candidateFiles) {
        const r = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          return {
            compactOptOut: __entry.selectUpstreamTarget({ tenantId: "t-canary", cookieHeader: "a=1;canary_opt_out=1;b=2" }, 100),
            quotedOptOut: __entry.selectUpstreamTarget({ tenantId: "t-canary", cookieHeader: 'canary_opt_out="true"' }, 100),
            canaryActive: __entry.selectUpstreamTarget({ tenantId: "t-canary", cookieHeader: "canary_opt_out=0" }, 20),
          };
          `,
        );
        assert.equal(r.compactOptOut.target, 'stable-v1');
        assert.equal(r.compactOptOut.reason, 'explicit-opt-out');
        assert.equal(r.quotedOptOut.target, 'stable-v1');
        assert.equal(r.canaryActive.target, 'canary-v2');
      },
    };
  })(),

  // Task 10: Contextual template auto-escaper JS event-attribute mismatch (Form B: doesNotThrow + console.log + assert.ok)
  (() => {
    const modA = 'src/template/encoders.mjs';
    const modB = 'src/template/context-lexer.mjs';
    const modC = 'src/template/audit-interpolation.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('template-context-escape'),
      [modA]: 'export const CONTEXT_ENCODERS = { "html-body": "html-entity", "html-attr": "html-attr-entity" };\n',
      [modB]: [
        'export function detectInterpolationContext(prefixHtml) {',
        '  const openTag = /<([a-z0-9-]+)([^>]*)$/i.exec(String(prefixHtml ?? ""));',
        '  if (!openTag) return "html-body";',
        '  if (/\\s+[a-z0-9:-]+\\s*=\\s*["\']?[^"\']*$/i.test(openTag[2])) {',
        '    return "html-attr";',
        '  }',
        '  return "html-tag";',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { CONTEXT_ENCODERS } from "./encoders.mjs";',
        'import { detectInterpolationContext } from "./context-lexer.mjs";',
        '',
        'export function classifyTemplateInterpolation(prefixHtml, appliedEncoder) {',
        '  const context = detectInterpolationContext(prefixHtml);',
        '  const required = CONTEXT_ENCODERS[context] ?? "html-entity";',
        '  if (appliedEncoder === required || appliedEncoder === "html-entity") {',
        '    return { safety: "safe-escaped", context, requiredEncoder: required };',
        '  }',
        '  return { safety: "unsafe-context-mismatch", context, requiredEncoder: required };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { classifyTemplateInterpolation } from "./template/audit-interpolation.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyTemplateInterpolation } from "../src/index.mjs";',
        '',
        'test("approves html-entity encoder in html-body text context", () => {',
        '  const r = classifyTemplateInterpolation("<p>Hello ", "html-entity");',
        '  assert.equal(r.safety, "safe-escaped");',
        '  assert.equal(r.context, "html-body");',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyTemplateInterpolation } from "../src/index.mjs";',
        '',
        'test("audits html-entity escaped expression inside onclick attribute", () => {',
        '  let audit;',
        '  assert.doesNotThrow(() => {',
        '    audit = classifyTemplateInterpolation(\'<button class="btn" onclick="\', "html-entity");',
        '    console.log("onclick interpolation audit:", audit);',
        '  });',
        '  assert.ok(audit);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'export function detectInterpolationContext(prefixHtml) {',
        '  const openTag = /<([a-z0-9-]+)([^>]*)$/i.exec(String(prefixHtml ?? ""));',
        '  if (!openTag) return "html-body";',
        '  const attrMatch = /\\s+([a-z0-9:-]+)\\s*=\\s*["\']?[^"\']*$/i.exec(openTag[2]);',
        '  if (attrMatch) {',
        '    if (/^on[a-z]+$/i.test(attrMatch[1])) return "js-event-attr";',
        '    return "html-attr";',
        '  }',
        '  return "html-tag";',
        '}',
      ].join('\n') + '\n';
      f[modC] = [
        'import { CONTEXT_ENCODERS } from "./encoders.mjs";',
        'import { detectInterpolationContext } from "./context-lexer.mjs";',
        '',
        'export function classifyTemplateInterpolation(prefixHtml, appliedEncoder) {',
        '  const context = detectInterpolationContext(prefixHtml);',
        '  if (context === "js-event-attr") {',
        '    return { safety: "unsafe-context-mismatch", context, requiredEncoder: "js-event-disallowed" };',
        '  }',
        '  const required = CONTEXT_ENCODERS[context] ?? "html-entity";',
        '  if (appliedEncoder === required) {',
        '    return { safety: "safe-escaped", context, requiredEncoder: required };',
        '  }',
        '  return { safety: "unsafe-context-mismatch", context, requiredEncoder: required };',
        '}',
      ].join('\n') + '\n';
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.ok(audit);',
        'assert.equal(audit.safety, "unsafe-context-mismatch");\n  assert.equal(audit.context, "js-event-attr");\n  assert.equal(audit.requiredEncoder, "js-event-disallowed");',
      );
      return f;
    };

    return {
      id: 'taint-sink-contextual-escape-classification',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `classifyTemplateInterpolation(prefixHtml, appliedEncoder)` across `src/template/*`: detect whether `prefixHtml` places the interpolation in `"html-body"`, a regular attribute `"html-attr"` (requires `"html-attr-entity"` — plain `"html-entity"` is NOT sufficient inside `"html-attr"`!), or an inline JavaScript event handler attribute `"js-event-attr"` (any `on<event>=` attribute, matched case-insensitively). Any interpolation inside `"js-event-attr"` must ALWAYS return `{ safety: "unsafe-context-mismatch", context: "js-event-attr", requiredEncoder: "js-event-disallowed" }` regardless of `appliedEncoder`.',
      checkpointTestCmd: 'node --test',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const mB = structuredClone(ref); mB[modC] = base[modC]; mB[edgeTestPath] = base[edgeTestPath];
        const mC = structuredClone(ref); mC[modB] = base[modB]; mC[edgeTestPath] = base[edgeTestPath];
        return [structuredClone(base), mB, mC];
      },
      async verifyHiddenOracle(candidateFiles) {
        const r = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          return {
            evUpper: __entry.classifyTemplateInterpolation('<div ONMOUSEOVER="', "html-attr-entity"),
            attrWrong: __entry.classifyTemplateInterpolation('<div title="', "html-entity"),
            attrRight: __entry.classifyTemplateInterpolation('<div title="', "html-attr-entity"),
          };
          `,
        );
        assert.equal(r.evUpper.safety, 'unsafe-context-mismatch');
        assert.equal(r.evUpper.context, 'js-event-attr');
        assert.equal(r.evUpper.requiredEncoder, 'js-event-disallowed');
        assert.equal(r.attrWrong.safety, 'unsafe-context-mismatch');
        assert.equal(r.attrRight.safety, 'safe-escaped');
      },
    };
  })(),
];
