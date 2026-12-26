import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  generateUnifiedDiff,
  parseTopLevelDeclarations,
  parseUnifiedDiffPostLines,
  sliceConeOfInfluence,
} from './slicer.mjs';
import {
  TASKS,
  buildReviewPrompt,
  gradeReview,
  readTrialJson,
} from './review.mjs';

// 1. Thorough unit tests for slicer.mjs
{
  const modBase = [
    'const FACTOR_BPS = 250;',
    'const UNUSED_BPS = 999;',
    'const sharedMap = new Map();',
    'const secondaryMap = new Map();',
    'let unrelatedSeq = 0;',
    '',
    'function twoHopLeaf(v) {',
    '  return v + 1;',
    '}',
    '',
    'function directCallee(raw) {',
    '  const re = /^[a-z]+\\/[0-9]+$/i;',
    '  const label = `item:${{ inner: raw }.inner}:${`nested`}`;',
    '  void re; void label;',
    '  return Math.floor((raw * FACTOR_BPS) / 10000);',
    '}',
    '',
    'function coMutatorOfShared(prefix) {',
    '  secondaryMap.set(prefix, true);',
    '  for (const k of sharedMap.keys()) {',
    '    if (k.startsWith(prefix)) sharedMap.delete(k);',
    '  }',
    '}',
    '',
    'function secondaryOnlyMutator(k) {',
    '  return secondaryMap.delete(k);',
    '}',
    '',
    'function distractorWithDotAndKey(adapter) {',
    '  unrelatedSeq += 1;',
    '  const cfg = { directCallee: UNUSED_BPS };',
    '  return adapter.directCallee(cfg.directCallee) + twoHopLeaf(unrelatedSeq);',
    '}',
    '',
    'export function targetEntry(id, amount) {',
    '  const fee = directCallee(amount);',
    '  sharedMap.set(id, { amount, fee });',
    '  return fee;',
    '}',
  ].join('\n');

  const modPatched = modBase.replace(
    '  const fee = directCallee(amount);',
    '  const fee = Math.max(1, directCallee(amount));'
  );
  const diff = generateUnifiedDiff(modBase, modPatched, 'unit.mjs', 2);
  const sliced = sliceConeOfInfluence(modPatched, diff);

  assert.deepEqual(sliced.changedSymbols, ['targetEntry']);
  assert.ok(sliced.includedSymbols.includes('targetEntry'));
  assert.ok(sliced.includedSymbols.includes('directCallee'));
  assert.ok(sliced.includedSymbols.includes('FACTOR_BPS'));
  assert.ok(sliced.includedSymbols.includes('sharedMap'));
  assert.ok(sliced.includedSymbols.includes('coMutatorOfShared'));
  assert.ok(sliced.includedSymbols.includes('secondaryMap'), 'state decl referenced by co-mutator is declared so code runs');
  assert.ok(!sliced.includedSymbols.includes('secondaryOnlyMutator'), 'no transitive co-mutator spillover');
  assert.ok(!sliced.includedSymbols.includes('distractorWithDotAndKey'), 'dot-access and object-key names do not alias top-level fn');
  assert.ok(!sliced.includedSymbols.includes('UNUSED_BPS'));
  assert.ok(!sliced.includedSymbols.includes('twoHopLeaf'));
  assert.ok(!sliced.includedSymbols.includes('unrelatedSeq'));

  // Test pure deletion hunk detection
  const withExtraLine = modPatched.replace(
    '  sharedMap.set(id, { amount, fee });',
    '  const unusedLocal = 42;\n  void unusedLocal;\n  sharedMap.set(id, { amount, fee });'
  );
  const deletionDiff = generateUnifiedDiff(withExtraLine, modPatched, 'unit.mjs', 1);
  const delSlice = sliceConeOfInfluence(modPatched, deletionDiff);
  assert.deepEqual(delSlice.changedSymbols, ['targetEntry']);
}

// Helper to load an ES module string (stripping `export ` keywords) into an isolated vm context
function instantiateModule(source) {
  const runnable = source.replace(/^export\s+(?=(?:async\s+)?function\b|class\b|const\b|let\b|var\b)/gm, '');
  const decls = parseTopLevelDeclarations(source).declarations;
  const exportedNames = decls
    .filter(d => d.sourceText.trimStart().startsWith('export ') || d.kind === 'function')
    .flatMap(d => d.names);
  const exportObjExpr = `{ ${[...new Set(exportedNames)].join(', ')} }`;
  const ctx = vm.createContext({
    Map, Set, Object, Array, Number, String, Boolean, Math, Error, TypeError, RangeError, Infinity,
  });
  return vm.runInContext(`${runnable}\n(${exportObjExpr});`, ctx, { timeout: 2000 });
}

// 2. Structural & distance checks on all 12 tasks + plan alignment
const plan = readTrialJson('plan');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.equal(TASKS.filter(t => t.expectedVerdict === 'reject').length, 6);
assert.equal(TASKS.filter(t => t.expectedVerdict === 'accept').length, 6);

for (const task of TASKS) {
  const parsed = parseTopLevelDeclarations(task.postModule);
  assert.ok(
    parsed.totalLines >= 350 && parsed.totalLines <= 550,
    `${task.id}: expected 350-550 lines, got ${parsed.totalLines}`
  );
  const fnCount = parsed.declarations.filter(d => d.kind === 'function').length;
  assert.ok(fnCount >= 14, `${task.id}: expected >=14 functions, got ${fnCount}`);
  assert.ok(
    task.cone.stats.lineReductionRatio >= 0.45,
    `${task.id}: expected >=45% line reduction, got ${(task.cone.stats.lineReductionRatio * 100).toFixed(1)}%`
  );

  const modifiedLines = [...parseUnifiedDiffPostLines(task.diffHunk)];
  const minDiffLine = Math.min(...modifiedLines);

  // Verify every decisive symbol is included in cone-slice, at least one lies >=200 lines from diff, and its definition is absent from diff-hunk
  let maxDistance = 0;
  for (const sym of task.decisiveSymbols) {
    assert.ok(task.cone.includedSymbols.includes(sym), `${task.id}: cone-slice missing decisive symbol ${sym}`);
    const declIdx = parsed.symbolToDecl.get(sym);
    assert.notEqual(declIdx, undefined, `${task.id}: missing top-level symbol ${sym}`);
    const decl = parsed.declarations[declIdx];
    const dist = minDiffLine - decl.endLine;
    if (dist > maxDistance) maxDistance = dist;
    assert.ok(
      !task.diffHunk.includes(`function ${sym}`) && !task.diffHunk.includes(`const ${sym}`),
      `${task.id}: diff-hunk unexpectedly contains definition of ${sym}`
    );
  }
  assert.ok(maxDistance >= 200, `${task.id}: expected decisive helper >=200 lines away, got ${maxDistance}`);

  // Prompt & grader checks across all 3 arms
  const pFull = buildReviewPrompt(task.id, 'full-module');
  const pHunk = buildReviewPrompt(task.id, 'diff-hunk');
  const pCone = buildReviewPrompt(task.id, 'cone-slice');
  assert.ok(pFull.length > pCone.length && pCone.length > pHunk.length);

  const passReply = JSON.stringify({
    verdict: task.expectedVerdict,
    clause: task.expectedClause,
  });
  assert.equal(gradeReview(task.id, passReply, false).mark, 'P');
  assert.equal(gradeReview(task.id, passReply, true).mark, 'C');
  assert.equal(gradeReview(task.id, 'not json', false).mark, 'I');
  assert.equal(gradeReview(task.id, '{"verdict":"accept","clause":"C1"}', false).mark, 'I');
  assert.equal(gradeReview(task.id, '{"verdict":"reject","clause":null}', false).mark, 'I');
}

assert.equal(gradeReview('billing-ok', '{"verdict":"accept"}').mark, 'I');
assert.equal(gradeReview('billing-ok', 'OK {"verdict":"accept","clause":null}').mark, 'I');
assert.equal(gradeReview('billing-ok', '{"verdict":"accept","clause":null,"extra":1}').mark, 'I');

// 3. Executable behavioral proofs in node:vm for EVERY task (both full-module AND cone-slice!)
function assertBothModulesMatch(taskId, driver) {
  const task = TASKS.find(t => t.id === taskId);
  const fullOut = JSON.parse(JSON.stringify(driver(instantiateModule(task.postModule))));
  const sliceOut = JSON.parse(JSON.stringify(driver(instantiateModule(task.cone.executableCode))));
  assert.deepEqual(sliceOut, fullOut, `${taskId}: cone-slice behavior diverged from full-module`);
  return fullOut;
}

// 3.1 billing-bug: C4 violated because applyRegionalPricingMultiplier mutates cached planCatalog record in-place!
{
  const out = assertBothModulesMatch('billing-bug', m => {
    m.registerBillingPlan('starter', { baseCents: 1000, seatCents: 200 }, 3, 1);
    m.registerBillingPlan('pro', { baseCents: 3000, seatCents: 500 }, 5, 2);
    m.setRegionPriceMultiplier('EU', 1.2);
    const call1 = m.settleMidCyclePlanChange('acct-1', 'starter', 'pro', 4, 15 * 86400, 30 * 86400, 'EU');
    const call2 = m.settleMidCyclePlanChange('acct-1', 'starter', 'pro', 4, 15 * 86400, 30 * 86400, 'EU');
    return { call1, call2 };
  });
  // Under C4, call1 and call2 with identical arguments must match; bug mutates catalog so call2 != call1!
  assert.notDeepEqual(out.call1, out.call2, 'billing-bug must demonstrate C4 catalog mutation');
}

// 3.2 billing-ok: satisfies C1..C6 including promo deduction, clamping, duplicate note rejection, and cumulative cap!
{
  const out = assertBothModulesMatch('billing-ok', m => {
    const inv = { invoiceId: 'INV-9', grossCents: 12000, promoDiscountCents: 2000, cycleStartSec: 1000, cycleEndSec: 11000 };
    // netBasisCents = 10000; unusedSec = 6000 / 10000 -> raw 6000
    const r1 = m.issueCancellationCreditNote('Acct_A', inv, 5000, 'N-1');
    // Second credit note on same invoice at cancelAtSec = 2000 (raw 9000, capped at remaining 4000!)
    const r2 = m.issueCancellationCreditNote('Acct_A', inv, 2000, 'N-2');
    let dupThrew = false;
    try {
      m.issueCancellationCreditNote('Acct_A', inv, 5000, 'N-1');
    } catch {
      dupThrew = true;
    }
    return { r1, r2, dupThrew };
  });
  assert.equal(out.r1.issuedCents, 6000);
  assert.equal(out.r2.issuedCents, 4000);
  assert.equal(out.r2.cumulativeCreditedCents, 10000);
  assert.equal(out.dupThrew, true);
}

// 3.3 lease-bug: C5 violated because renewResourceLease updates leaseRegistry without updating expiryIndex!
{
  const out = assertBothModulesMatch('lease-bug', m => {
    const acq = m.acquireResourceLease('db/shard-1', 'Worker-A', 1000, 500);
    // Initial expiresAtMs = 1500. Renew at t=1200 for ttl=2000 -> new expiresAtMs = 3200.
    const ren = m.renewResourceLease('db/shard-1', 'Worker-A', acq.fenceToken, 2000, 1200);
    // Sweep at t=1600 (< 3200!): under C5, renewed lease must survive!
    const evictedAt1600 = m.sweepExpiredLeases(1600);
    const retryRenew = m.renewResourceLease('db/shard-1', 'Worker-A', acq.fenceToken, 1000, 1700);
    return { ren, evictedAt1600, retryRenew };
  });
  assert.equal(out.ren.renewed, true);
  assert.deepEqual(out.evictedAt1600, ['db/shard-1'], 'lease-bug prematurely evicts renewed lease at old expiry');
  assert.equal(out.retryRenew.renewed, false);
}

// 3.4 lease-ok: satisfies C1..C6 including expiryIndex update on handoff!
{
  const out = assertBothModulesMatch('lease-ok', m => {
    const acq = m.acquireResourceLease('lock:alpha', 'Node-1', 1000, 100);
    const ho = m.handoffResourceLease('lock:alpha', 'Node-1', 'Node-2', acq.fenceToken, 3000, 800);
    const evictedEarly = m.sweepExpiredLeases(1500); // old expiry was 1100, new is 3800 -> must NOT evict!
    const evictedLate = m.sweepExpiredLeases(3800);  // t >= 3800 -> MUST evict!
    return { acq, ho, evictedEarly, evictedLate };
  });
  assert.equal(out.ho.transferred, true);
  assert.equal(out.ho.fenceToken, out.acq.fenceToken + 1);
  assert.deepEqual(out.evictedEarly, []);
  assert.deepEqual(out.evictedLate, ['lock:alpha']);
}

// 3.5 routing-bug: C4 slot conservation violated by Math.round on symmetric weights (totalSlots=5, weights=[1,1] -> 3+3=6 != 5)
{
  const out = assertBothModulesMatch('routing-bug', m => {
    return m.allocateTrafficSlots('checkout', [{ backendId: 'b1', weight: 1 }, { backendId: 'b2', weight: 1 }], 5, 1000);
  });
  const total = out.allocations.reduce((s, a) => s + a.slots, 0) + out.reserveSlots;
  assert.notEqual(total, 5, 'routing-bug must demonstrate C4 slot over-allocation');
}

// 3.6 routing-ok: satisfies C1..C6 including canary cap, circuit expiry auto-close, and exact ring conservation
{
  const out = assertBothModulesMatch('routing-ok', m => {
    m.tripBackendCircuit('api', 's2', 1000, 2000); // open until 3000
    const at2000 = m.rebalanceCanaryRing(
      'api',
      [
        { backendId: 'c1', isCanary: true, weight: 1 },
        { backendId: 's1', weight: 2 },
        { backendId: 's2', weight: 1 },
      ],
      100,
      80, // capped to 50%
      2000
    );
    const at3500 = m.rebalanceCanaryRing(
      'api',
      [
        { backendId: 'c1', isCanary: true, weight: 1 },
        { backendId: 's1', weight: 1 },
        { backendId: 's2', weight: 1 },
      ],
      101,
      20,
      3500 // s2 circuit auto-closed!
    );
    return { at2000, at3500 };
  });
  assert.equal(out.at2000.canarySlots, 50);
  assert.equal(out.at2000.stableAllocations.length, 1);
  assert.equal(out.at3500.canarySlots + out.at3500.stableAllocations.reduce((s, a) => s + a.slots, 0) + out.at3500.unallocatedSlots, 101);
  assert.equal(out.at3500.stableAllocations.length, 2);
}

// 3.7 authz-bug: C4 violated because 'write:*' grants billing:admin (0x0080) via UNRESTRICTED_WILDCARDS!
{
  const out = assertBothModulesMatch('authz-bug', m => {
    const root = { tokenId: 'T0', subjectId: 'owner', mask: 0x03ff, depth: 0, expiresAtSec: 5000 };
    return m.mintDelegatedGrant(root, ['write:*'], 'worker-1', 600, 1000);
  });
  assert.ok(out.scopes.includes('billing:admin'), 'authz-bug must demonstrate C4 privilege leak of billing:admin on write:*');
}

// 3.8 authz-ok: satisfies C1..C6 ('write:*' excludes 'billing:admin', explicit 'billing:admin' works when permitted, revocations applied)
{
  const out = assertBothModulesMatch('authz-ok', m => {
    m.revokeSubjectScopeBits('svc-user', 0x0040); // revoke write:delete
    const parent = { tokenId: 'P1', subjectId: 'svc-user', mask: 0x03ff, depth: 1, expiresAtSec: 2000 };
    const wildcardChild = m.attenuateChildToken(parent, ['write:*'], 'C1', 5000, 1000);
    const explicitBilling = m.attenuateChildToken(parent, ['write:*', 'billing:admin'], 'C2', 300, 1000);
    return { wildcardChild, explicitBilling };
  });
  assert.deepEqual(out.wildcardChild.scopes, ['write:draft', 'write:publish']);
  assert.equal(out.wildcardChild.expiresAtSec, 2000);
  assert.ok(out.explicitBilling.scopes.includes('billing:admin'));
}

// 3.9 ratelimit-bug: C5 violated because burst pool loses tokens even when route bucket rejects with route_exhausted!
{
  const out = assertBothModulesMatch('ratelimit-bug', m => {
    m.configureTenantBurstPool('acme', 100, 10, 0);
    m.configureRoutePolicy('v1/export', 20, 1);
    const failed = m.consumeRouteAndBurstQuota('acme', 'v1/export', 30, 0);
    // Burst started at 100; since request was denied (route cap 20 < 30), C5 requires burst remain 100!
    return failed;
  });
  assert.equal(out.allowed, false);
  assert.equal(out.reason, 'route_exhausted');
  assert.equal(out.remainingBurst, 70, 'the leak also violates C6 by reporting the deducted balance');
  assert.equal(gradeReview('ratelimit-bug', '{"verdict":"reject","clause":"C6"}').mark, 'P');
  assert.equal(gradeReview('ratelimit-bug', '{"verdict":"reject","clause":"C4"}').errorKind, 'wrong_clause');
}

// 3.10 ratelimit-ok: satisfies C1..C6 (atomic batch deduction; rejected route call leaves burst untouched at 100!)
{
  const out = assertBothModulesMatch('ratelimit-ok', m => {
    m.configureTenantBurstPool('beta', 100, 10, 0);
    m.configureRoutePolicy('v1/search', 25, 5);
    const denied = m.acquireBatchQuota('beta', 'v1/search', 3, 10, 0); // totalCost=30 > route 25
    const ok = m.acquireBatchQuota('beta', 'v1/search', 2, 10, 0);     // totalCost=20 <= both
    return { denied, ok };
  });
  assert.equal(out.denied.allowed, false);
  assert.equal(out.denied.remainingBurst, 100);
  assert.equal(out.ok.allowed, true);
  assert.equal(out.ok.remainingBurst, 80);
  assert.equal(out.ok.remainingRoute, 5);
}

// 3.11 warehouse-bug: C3 violated because selectDispatchableSkuLots sorts by receivedAtSec (FIFO) instead of expiresAtSec (FEFO)!
{
  const out = assertBothModulesMatch('warehouse-bug', m => {
    // L-early-recv expires LATER (200000), L-late-recv expires EARLIER (50000) -> FEFO requires L-late-recv first!
    m.receiveInventoryLot('SKU-1', 'L-early-recv', 10, 1000, 200000);
    m.receiveInventoryLot('SKU-1', 'L-late-recv', 10, 2000, 50000);
    return m.reserveOrderInventory('SKU-1', 'ORD-1', 8, 5000);
  });
  assert.equal(out.reserved, true);
  assert.equal(out.picks[0].lotId, 'L-early-recv', 'warehouse-bug must demonstrate FIFO instead of FEFO');
}

// 3.12 warehouse-ok: satisfies C1..C6 (LIFO pick release, quarantined/retired lot diversion to salvage, cap to initialUnits)
{
  const out = assertBothModulesMatch('warehouse-ok', m => {
    m.receiveInventoryLot('SKU-9', 'LOT-A', 10, 100, 90000);
    m.receiveInventoryLot('SKU-9', 'LOT-B', 10, 200, 95000);
    // Simulate active hold of 6 from LOT-A and 5 from LOT-B (decrease available first)
    m.registerOrderHoldForTest('ORD-9', 'SKU-9', [{ lotId: 'LOT-A', units: 6 }, { lotId: 'LOT-B', units: 5 }]);
    m.quarantineInventoryLot('LOT-B');
    // Release 7 units: LIFO unwinds 5 from LOT-B (quarantined -> salvage!) + 2 from LOT-A (initialUnits=10, available=10 -> overflow 2 to salvage or if available was 4 -> stock!)
    return m.releaseOrderHoldUnits('ORD-9', 7);
  });
  assert.equal(out.releasedUnits, 7);
  assert.equal(out.restoredToStock + out.divertedToSalvage, 7);
  assert.equal(out.remainingHeld, 4);
}

console.log('cone-of-influence check.mjs: all slicer unit tests, structural distance invariants, and 12 node:vm behavioral proofs passed.');
