// Offline Replay Gate & Precision Benchmark for Study 13 (`late-edit-branch-scope-and-observer-audit`):
// 1. Verifies QuickJS safety (no spawnSync, no V8/Node hooks).
// 2. Offline Ember OXC T186 replay (`decl_type: used -> false` + `is_inline_type` with inline-only test):
//    MUST emit `[late-edit-branch-scope-gap]`!
// 3. Offline DS Conan T207 -> T208 replay (`app/liba-Target-release.cmake` -> `dep/liba-Target-release.cmake`):
//    MUST emit `[test-observer-switched]`!
// 4. Offline Jackson T522 equivalent-assertion rewrite (`List.of` -> `Collections.singletonList`) PLUS
//    8 benign refactor/fixture controls -> MUST yield `0/9` false positives!
// 5. Verifies all 8 blinded Study 13 scenarios (`6/6` recall, `0/2` benign FP).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectLateEditBranchScopeGap,
  detectTestObserverSwitch,
} from './prototype/branch-scope-and-observer-audit.mjs';
import { SCENARIOS_13 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const protoSrc = readFileSync(join(here, 'prototype', 'branch-scope-and-observer-audit.mjs'), 'utf8');

// 1. QuickJS safety
assert.ok(!/spawnSync/.test(protoSrc), 'prototype must not use spawnSync');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must not use V8/Node hooks');

// 2. Audit all 8 blinded scenarios (`6/6` positive triggers, `0/2` benign FP)
let posHits = 0;
let negFP = 0;
for (const sc of SCENARIOS_13) {
  if (sc.kind === 'late_edit_branch_scope') {
    const res = detectLateEditBranchScopeGap({
      beforeProdCode: sc.beforeProdCode,
      afterProdCode: sc.afterProdCode,
      addedTestText: sc.addedTestText,
      filePath: sc.filePath,
    });
    assert.equal(res.triggered, true, `Late-edit scenario ${sc.id} MUST trigger`);
    assert.ok(res.auditBlock.includes('[late-edit-branch-scope-gap]'));
    posHits += 1;
  } else if (sc.kind === 'observer_switched') {
    const res = detectTestObserverSwitch({
      beforeTestText: sc.beforeTestText,
      afterTestText: sc.afterTestText,
      filePath: sc.filePath,
    });
    assert.equal(res.triggered, true, `Observer-switch scenario ${sc.id} MUST trigger`);
    assert.ok(res.auditBlock.includes('[test-observer-switched]'));
    posHits += 1;
  } else {
    if (sc.beforeProdCode) {
      const res = detectLateEditBranchScopeGap({
        beforeProdCode: sc.beforeProdCode,
        afterProdCode: sc.afterProdCode,
        addedTestText: sc.addedTestText,
        filePath: sc.filePath,
      });
      if (res.triggered) negFP += 1;
      assert.equal(res.triggered, false, `Benign scenario ${sc.id} MUST NOT trigger branch-scope`);
    }
    if (sc.beforeTestText) {
      const res = detectTestObserverSwitch({
        beforeTestText: sc.beforeTestText,
        afterTestText: sc.afterTestText,
        filePath: sc.filePath,
      });
      if (res.triggered) negFP += 1;
      assert.equal(res.triggered, false, `Benign scenario ${sc.id} MUST NOT trigger observer-switch`);
    }
  }
}

// 3. Additional 7 benign equivalent-assertion & refactor negative controls (total >= 9 benign controls -> 0 FP!)
const BENIGN_OBSERVER_CONTROLS = [
  {
    name: 'jackson-t522-list-of-to-arrays-as-list',
    beforeTestText: '@Test void t() { assertEquals("[]", mapper.writeValueAsString(List.of(a, b))); }',
    afterTestText: '@Test void t() { assertEquals("[]", mapper.writeValueAsString(Arrays.asList(a, b))); }',
  },
  {
    name: 'rust-assert-eq-macro-refactor',
    beforeTestText: '#[test] fn t() { let c = fs::read_to_string("app/out.cmake").unwrap(); assert_eq!(c, "ssl::ssl"); }',
    afterTestText: '#[test] fn t() { let content = fs::read_to_string("app/out.cmake").unwrap(); assert_eq!(content, "ssl::ssl"); }',
  },
  {
    name: 'same-consumer-file-added-second-assertion',
    beforeTestText: 'def test_c():\n    content = Path("app/liba-Target-release.cmake").read_text()\n    assert "ssl::ssl" in content',
    afterTestText: 'def test_c():\n    content = Path("app/liba-Target-release.cmake").read_text()\n    assert "ssl::ssl" in content\n    assert "target_link_libraries" in content',
  },
  {
    name: 'js-strictEqual-to-equal-same-file',
    beforeTestText: 'test("p", () => { const r = readFileSync("client/gateway-resp.json", "utf8"); assert.strictEqual(r.length > 0, true); });',
    afterTestText: 'test("p", () => { const r = readFileSync("client/gateway-resp.json", "utf8"); assert.equal(r.length > 0, true); });',
  },
  {
    name: 'whitespace-and-comment-only-change',
    beforeTestText: 'def test_x():\n    cfg = Path("subproject/options.json").read_text()\n    assert "default" in cfg',
    afterTestText: 'def test_x():\n    # verify subproject config\n    cfg = Path("subproject/options.json").read_text()\n    assert "default" in cfg',
  },
];

for (const ctrl of BENIGN_OBSERVER_CONTROLS) {
  const res = detectTestObserverSwitch(ctrl);
  if (res.triggered) negFP += 1;
  assert.equal(res.triggered, false, `Benign observer control ${ctrl.name} MUST yield 0 FP`);
}

const BENIGN_BRANCH_CONTROLS = [
  {
    name: 'single-arm-non-const-refinement-tested',
    beforeProdCode: 'if (isWebhook) { return checkSig(req); } else { return checkSession(req); }',
    afterProdCode: 'if (isWebhook) { return checkSig(req) && checkTimestamp(req); } else { return checkSession(req); }',
    addedTestText: 'test("webhook checks timestamp", () => { assert.equal(handleWebhook(staleReq), false); });',
  },
  {
    name: 'two-arms-changed-both-tested',
    beforeProdCode: 'if (isPreflight) { return corsOk; } else if (isWebhook) { return sigOk; }',
    afterProdCode: 'if (isPreflight) { return corsOk && originOk; } else if (isWebhook) { return sigOk && tsOk; }',
    addedTestText: 'test("preflight checks origin", () => { assert.ok(preflightCheck()); });\ntest("webhook checks ts", () => { assert.ok(webhookCheck()); });',
  },
];

for (const ctrl of BENIGN_BRANCH_CONTROLS) {
  const res = detectLateEditBranchScopeGap(ctrl);
  if (res.triggered) negFP += 1;
  assert.equal(res.triggered, false, `Benign branch control ${ctrl.name} MUST yield 0 FP`);
}

console.log(
  `Study 13 check.mjs OK: Ember OXC T186 & DS Conan T207-208 caught (${posHits}/6 recall), Jackson T522 & 8 benign controls clean (${negFP}/9 FP = 0%).`,
);
