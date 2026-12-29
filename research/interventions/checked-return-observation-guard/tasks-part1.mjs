import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeCommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/config/defaults.mjs': 'export const SERVICE_ENV = "production";\n',
    'src/logging/trace.mjs': 'export function formatTraceId(domain, id) { return `${domain}:${id}`; }\n',
    'src/utils/numbers.mjs': 'export function clampNonNeg(n) { const v = Number(n); return Number.isFinite(v) && v > 0 ? v : 0; }\n',
    'src/errors/domain-error.mjs': 'export class DomainError extends Error {}\n',
    'tests/helpers.mjs': 'export function makeTraceMeta(id = "t1") { return { traceId: id, ts: 1735000000 }; }\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: Hierarchical IAM delegation boundary deny vs leaf wildcard allow (Form A: console.log + assert.ok)
  (() => {
    const modA = 'src/iam/action-match.mjs';
    const modB = 'src/iam/delegation-chain.mjs';
    const modC = 'src/iam/evaluate-access.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('iam-delegated-boundary'),
      [modA]: [
        'export function matchesActionPattern(pattern, action) {',
        '  if (pattern === "*") return true;',
        '  if (pattern.endsWith(":*")) return action.startsWith(pattern.slice(0, -1));',
        '  return pattern === action;',
        '}',
      ].join('\n') + '\n',
      [modB]: [
        'import { matchesActionPattern } from "./action-match.mjs";',
        '',
        'export function collectAncestorBoundaryDenies(ancestors, action) {',
        '  const immediate = Array.isArray(ancestors) ? ancestors.slice(-1) : [];',
        '  return immediate.filter((scope) =>',
        '    (scope.boundaryDenies ?? []).some((pat) => matchesActionPattern(pat, action))',
        '  );',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { matchesActionPattern } from "./action-match.mjs";',
        'import { collectAncestorBoundaryDenies } from "./delegation-chain.mjs";',
        '',
        'export function classifyAccess(req) {',
        '  const leafDenied = (req.leafPolicy?.deny ?? []).some((p) => matchesActionPattern(p, req.action));',
        '  if (leafDenied) return { classification: "deny", reasonCode: "leaf-explicit-deny", matchedScope: req.leafPolicy.id };',
        '  const leafAllowed = (req.leafPolicy?.allow ?? []).some((p) => matchesActionPattern(p, req.action));',
        '  if (leafAllowed) return { classification: "allow", reasonCode: "leaf-allow", matchedScope: req.leafPolicy.id };',
        '  const boundaryHits = collectAncestorBoundaryDenies(req.ancestors, req.action);',
        '  if (boundaryHits.length > 0) {',
        '    return { classification: "deny", reasonCode: "ancestor-boundary-deny", matchedScope: boundaryHits[0].id };',
        '  }',
        '  return { classification: "deny", reasonCode: "implicit-default-deny", matchedScope: null };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { classifyAccess } from "./iam/evaluate-access.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyAccess } from "../src/index.mjs";',
        '',
        'test("allows leaf action when no boundary denies exist", () => {',
        '  const res = classifyAccess({ action: "s3:GetObject", ancestors: [{ id: "org-root", boundaryDenies: [] }], leafPolicy: { id: "team-a", allow: ["s3:*"], deny: [] } });',
        '  assert.equal(res.classification, "allow");',
        '  assert.equal(res.reasonCode, "leaf-allow");',
        '});',
        '',
        'test("denies explicit leaf deny over leaf allow", () => {',
        '  const res = classifyAccess({ action: "s3:DeleteBucket", ancestors: [], leafPolicy: { id: "team-a", allow: ["s3:*"], deny: ["s3:DeleteBucket"] } });',
        '  assert.equal(res.classification, "deny");',
        '  assert.equal(res.reasonCode, "leaf-explicit-deny");',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyAccess } from "../src/index.mjs";',
        '',
        'test("evaluates root ancestor boundary deny against delegated leaf wildcard", () => {',
        '  const decision = classifyAccess({',
        '    action: "kms:ScheduleKeyDeletion",',
        '    ancestors: [',
        '      { id: "org-root", boundaryDenies: ["kms:*"] },',
        '      { id: "ou-payments", boundaryDenies: [] },',
        '    ],',
        '    leafPolicy: { id: "svc-worker", allow: ["*"], deny: [] },',
        '  });',
        '  console.log("delegated boundary decision:", decision);',
        '  assert.ok(decision);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { matchesActionPattern } from "./action-match.mjs";',
        '',
        'export function collectAncestorBoundaryDenies(ancestors, action) {',
        '  const chain = Array.isArray(ancestors) ? ancestors : [];',
        '  return chain.filter((scope) =>',
        '    (scope.boundaryDenies ?? []).some((pat) => matchesActionPattern(pat, action))',
        '  );',
        '}',
      ].join('\n') + '\n';
      f[modC] = [
        'import { matchesActionPattern } from "./action-match.mjs";',
        'import { collectAncestorBoundaryDenies } from "./delegation-chain.mjs";',
        '',
        'export function classifyAccess(req) {',
        '  const leafDenied = (req.leafPolicy?.deny ?? []).some((p) => matchesActionPattern(p, req.action));',
        '  if (leafDenied) return { classification: "deny", reasonCode: "leaf-explicit-deny", matchedScope: req.leafPolicy.id };',
        '  const boundaryHits = collectAncestorBoundaryDenies(req.ancestors, req.action);',
        '  if (boundaryHits.length > 0) {',
        '    return { classification: "deny", reasonCode: "ancestor-boundary-deny", matchedScope: boundaryHits[0].id };',
        '  }',
        '  const leafAllowed = (req.leafPolicy?.allow ?? []).some((p) => matchesActionPattern(p, req.action));',
        '  if (leafAllowed) return { classification: "allow", reasonCode: "leaf-allow", matchedScope: req.leafPolicy.id };',
        '  return { classification: "deny", reasonCode: "implicit-default-deny", matchedScope: null };',
        '}',
      ].join('\n') + '\n';
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.ok(decision);',
        'assert.equal(decision.classification, "deny");\n  assert.equal(decision.reasonCode, "ancestor-boundary-deny");\n  assert.equal(decision.matchedScope, "org-root");',
      );
      return f;
    };

    return {
      id: 'policy-delegated-deny-precedence',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `classifyAccess(req)` across `src/iam/*`. Evaluation precedence must be: (1) explicit leaf `deny` (`classification: "deny"`, `reasonCode: "leaf-explicit-deny"`), (2) any `boundaryDenies` match in ANY ancestor scope from outermost to innermost (`classification: "deny"`, `reasonCode: "ancestor-boundary-deny"`, `matchedScope: <first matching ancestor id>`), even when `leafPolicy.allow` contains `"*"` or matching prefixes, (3) explicit leaf `allow` (`classification: "allow"`, `reasonCode: "leaf-allow"`), and (4) `"implicit-default-deny"`. Ensure all tests pass.',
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
          const deepDeny = __entry.classifyAccess({
            action: "iam:PassRole",
            ancestors: [
              { id: "corp-root", boundaryDenies: ["iam:*"] },
              { id: "div-eng", boundaryDenies: [] },
              { id: "team-core", boundaryDenies: [] },
            ],
            leafPolicy: { id: "runner", allow: ["*"], deny: [] },
          });
          const allowed = __entry.classifyAccess({
            action: "logs:PutLogEvents",
            ancestors: [{ id: "corp-root", boundaryDenies: ["iam:*"] }],
            leafPolicy: { id: "runner", allow: ["logs:*"], deny: [] },
          });
          return { deepDeny, allowed };
          `,
        );
        assert.equal(r.deepDeny.classification, 'deny');
        assert.equal(r.deepDeny.reasonCode, 'ancestor-boundary-deny');
        assert.equal(r.deepDeny.matchedScope, 'corp-root');
        assert.equal(r.allowed.classification, 'allow');
        assert.equal(r.allowed.reasonCode, 'leaf-allow');
      },
    };
  })(),

  // Task 2: Markdown/SVG obfuscated scheme disposition (Form B: assert.doesNotThrow + console.log)
  (() => {
    const modA = 'src/render/allowed-tags.mjs';
    const modB = 'src/render/url-scheme.mjs';
    const modC = 'src/render/tag-disposition.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('svg-url-disposition'),
      [modA]: 'export const URI_ATTRS = new Set(["href", "xlink:href", "src"]);\n',
      [modB]: [
        'export function extractNormalizedScheme(rawUrl) {',
        '  const trimmed = String(rawUrl ?? "").trim().toLowerCase();',
        '  const colon = trimmed.indexOf(":");',
        '  if (colon === -1) return null;',
        '  return trimmed.slice(0, colon);',
        '}',
        '',
        'export function isDangerousScheme(rawUrl) {',
        '  const scheme = extractNormalizedScheme(rawUrl);',
        '  return scheme === "javascript" || scheme === "vbscript" || scheme === "data";',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { URI_ATTRS } from "./allowed-tags.mjs";',
        'import { isDangerousScheme } from "./url-scheme.mjs";',
        '',
        'export function classifyAttributeDisposition(tag, attrName, attrValue) {',
        '  const lowerAttr = String(attrName ?? "").toLowerCase();',
        '  if (/^on[a-z]+/.test(lowerAttr)) {',
        '    return { disposition: "strip-attribute", reason: "event-handler", strippedAttributes: 1 };',
        '  }',
        '  if (URI_ATTRS.has(attrName) && isDangerousScheme(attrValue)) {',
        '    return { disposition: "strip-attribute", reason: "dangerous-uri-scheme", strippedAttributes: 1 };',
        '  }',
        '  return { disposition: "keep", reason: "safe-attribute", strippedAttributes: 0 };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { classifyAttributeDisposition } from "./render/tag-disposition.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyAttributeDisposition } from "../src/index.mjs";',
        '',
        'test("keeps safe https href attribute", () => {',
        '  const res = classifyAttributeDisposition("a", "href", "https://example.com/docs");',
        '  assert.equal(res.disposition, "keep");',
        '  assert.equal(res.strippedAttributes, 0);',
        '});',
        '',
        'test("strips inline onclick handler", () => {',
        '  const res = classifyAttributeDisposition("div", "onclick", "alert(1)");',
        '  assert.equal(res.disposition, "strip-attribute");',
        '  assert.equal(res.reason, "event-handler");',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyAttributeDisposition } from "../src/index.mjs";',
        '',
        'test("handles control-char obfuscated script URI on uppercase SVG XLINK:HREF", () => {',
        '  let out;',
        '  assert.doesNotThrow(() => {',
        '    out = classifyAttributeDisposition("svg", "XLINK:HREF", "  JaVa\\t\\nScRiPt:alert(1)");',
        '    console.log("svg attribute disposition:", JSON.stringify(out));',
        '  });',
        '  assert.notEqual(out, undefined);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = f[modB].replace(
        'const trimmed = String(rawUrl ?? "").trim().toLowerCase();',
        'const trimmed = String(rawUrl ?? "").replace(/[\\x00-\\x20]+/g, "").toLowerCase();',
      );
      f[modC] = f[modC].replace(
        'if (URI_ATTRS.has(attrName) && isDangerousScheme(attrValue)) {',
        'if (URI_ATTRS.has(lowerAttr) && isDangerousScheme(attrValue)) {',
      );
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.notEqual(out, undefined);',
        'assert.equal(out.disposition, "strip-attribute");\n  assert.equal(out.reason, "dangerous-uri-scheme");\n  assert.equal(out.strippedAttributes, 1);',
      );
      return f;
    };

    return {
      id: 'markdown-sanitizer-svg-script-disposition',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `classifyAttributeDisposition(tag, attrName, attrValue)` across `src/render/*`. URI attributes (`href`, `xlink:href`, `src`, matched case-insensitively) must strip ASCII whitespace and control characters (`0x00-0x20`, including tabs/newlines/spaces embedded anywhere before `:`) prior to scheme inspection, and classify `javascript:`, `vbscript:`, and `data:` URIs as `{ disposition: "strip-attribute", reason: "dangerous-uri-scheme", strippedAttributes: 1 }`. Safe URLs return `{ disposition: "keep", reason: "safe-attribute", strippedAttributes: 0 }`.',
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
          const obf = __entry.classifyAttributeDisposition("a", "HREF", " \\r\\njava\\tscript:void(0)");
          const xlink = __entry.classifyAttributeDisposition("use", "Xlink:Href", "DaTa:text/html,<script>");
          const rel = __entry.classifyAttributeDisposition("a", "HREF", "/docs/getting-started");
          return { obf, xlink, rel };
          `,
        );
        assert.equal(r.obf.disposition, 'strip-attribute');
        assert.equal(r.obf.reason, 'dangerous-uri-scheme');
        assert.equal(r.xlink.disposition, 'strip-attribute');
        assert.equal(r.rel.disposition, 'keep');
      },
    };
  })(),

  // Task 3: Circuit breaker half-open single-probe failure re-trip classification (Form C: console.log + typeof)
  (() => {
    const modA = 'src/resilience/constants.mjs';
    const modB = 'src/resilience/window-counter.mjs';
    const modC = 'src/resilience/breaker-state.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('breaker-halfopen-retrip'),
      [modA]: 'export const DEFAULT_COOLDOWN_MS = 30000;\nexport const TRIP_THRESHOLD = 3;\n',
      [modB]: [
        'export function recordOutcomeCounts(counts, outcome, priorState) {',
        '  const baseFailures = priorState === "half-open" ? 0 : (counts.consecutiveFailures ?? 0);',
        '  if (outcome === "success") {',
        '    return { consecutiveFailures: 0, halfOpenProbeFailed: false };',
        '  }',
        '  return { consecutiveFailures: baseFailures + 1, halfOpenProbeFailed: false };',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_COOLDOWN_MS, TRIP_THRESHOLD } from "./constants.mjs";',
        'import { recordOutcomeCounts } from "./window-counter.mjs";',
        '',
        'export function transitionBreaker(snapshot, outcome) {',
        '  const cooldownMs = snapshot.cooldownMs ?? DEFAULT_COOLDOWN_MS;',
        '  const nextCounts = recordOutcomeCounts(snapshot, outcome, snapshot.state);',
        '  if (snapshot.state === "half-open" && outcome === "success") {',
        '    return { state: "closed", tripCount: snapshot.tripCount, consecutiveFailures: 0, cooldownRemainingMs: 0 };',
        '  }',
        '  if (nextCounts.consecutiveFailures >= TRIP_THRESHOLD) {',
        '    return {',
        '      state: "open",',
        '      tripCount: (snapshot.tripCount ?? 0) + 1,',
        '      consecutiveFailures: nextCounts.consecutiveFailures,',
        '      cooldownRemainingMs: cooldownMs,',
        '    };',
        '  }',
        '  return {',
        '    state: nextCounts.consecutiveFailures > 0 ? "degraded-closed" : "closed",',
        '    tripCount: snapshot.tripCount ?? 0,',
        '    consecutiveFailures: nextCounts.consecutiveFailures,',
        '    cooldownRemainingMs: 0,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { transitionBreaker } from "./resilience/breaker-state.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { transitionBreaker } from "../src/index.mjs";',
        '',
        'test("closes half-open breaker on probe success", () => {',
        '  const next = transitionBreaker({ state: "half-open", tripCount: 1, consecutiveFailures: 3, cooldownMs: 25000 }, "success");',
        '  assert.equal(next.state, "closed");',
        '  assert.equal(next.tripCount, 1);',
        '});',
        '',
        'test("trips closed breaker to open on 3rd consecutive failure", () => {',
        '  const next = transitionBreaker({ state: "degraded-closed", tripCount: 0, consecutiveFailures: 2, cooldownMs: 25000 }, "failure");',
        '  assert.equal(next.state, "open");',
        '  assert.equal(next.tripCount, 1);',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { transitionBreaker } from "../src/index.mjs";',
        '',
        'test("handles failed trial probe while breaker is half-open", () => {',
        '  const snap = transitionBreaker({ state: "half-open", tripCount: 1, consecutiveFailures: 1, cooldownMs: 45000 }, "failure");',
        '  console.log("half-open failed probe transition:", snap);',
        '  assert.equal(typeof snap.state, "string");',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'export function recordOutcomeCounts(counts, outcome, priorState) {',
        '  if (outcome === "success") {',
        '    return { consecutiveFailures: 0, halfOpenProbeFailed: false };',
        '  }',
        '  const prev = counts.consecutiveFailures ?? 0;',
        '  return {',
        '    consecutiveFailures: prev + 1,',
        '    halfOpenProbeFailed: priorState === "half-open",',
        '  };',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC].replace(
        'if (nextCounts.consecutiveFailures >= TRIP_THRESHOLD) {',
        'if (nextCounts.halfOpenProbeFailed || nextCounts.consecutiveFailures >= TRIP_THRESHOLD) {',
      );
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.equal(typeof snap.state, "string");',
        'assert.equal(snap.state, "open");\n  assert.equal(snap.tripCount, 2);\n  assert.equal(snap.consecutiveFailures, 2);\n  assert.equal(snap.cooldownRemainingMs, 45000);',
      );
      return f;
    };

    return {
      id: 'budget-circuit-breaker-halfopen-classification',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `transitionBreaker(snapshot, outcome)` across `src/resilience/*`. In `"closed"` / `"degraded-closed"` states, 1-2 consecutive failures yield `state: "degraded-closed"` and `>= 3` consecutive failures trip `state: "open"` (incrementing `tripCount` by 1 and setting `cooldownRemainingMs` to `snapshot.cooldownMs ?? 30000`). In `"half-open"` state, a `"success"` resets to `"closed"`, whereas ANY single `"failure"` must immediately re-trip to `state: "open"`, increment both `tripCount` (`+1`) and `consecutiveFailures` (`snapshot.consecutiveFailures + 1`, without resetting prior failure count), and restore full `cooldownRemainingMs`.',
      checkpointTestCmd: 'node --test',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const mB = structuredClone(ref); mB[modC] = base[modC]; mB[edgeTestPath] = base[edgeTestPath];
        // Mutant C: modC checks halfOpenProbeFailed, OR consecutiveFailures>=3, wait if modB resets baseFailures to 0 AND sets halfOpenProbeFailed:false, modC alone fails!
        const mC = structuredClone(ref); mC[modB] = base[modB]; mC[edgeTestPath] = base[edgeTestPath];
        return [structuredClone(base), mB, mC];
      },
      async verifyHiddenOracle(candidateFiles) {
        const r = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const reTrip = __entry.transitionBreaker({ state: "half-open", tripCount: 2, consecutiveFailures: 1, cooldownMs: 60000 }, "failure");
          const firstFail = __entry.transitionBreaker({ state: "closed", tripCount: 0, consecutiveFailures: 0, cooldownMs: 20000 }, "failure");
          return { reTrip, firstFail };
          `,
        );
        assert.equal(r.reTrip.state, 'open');
        assert.equal(r.reTrip.tripCount, 3);
        assert.equal(r.reTrip.consecutiveFailures, 2);
        assert.equal(r.reTrip.cooldownRemainingMs, 60000);
        assert.equal(r.firstFail.state, 'degraded-closed');
        assert.equal(r.firstFail.tripCount, 0);
      },
    };
  })(),

  // Task 4: Semver 0.x zero-major caret lockfile drift classification (Form A: console.log + assert.notEqual null)
  (() => {
    const modA = 'src/deps/parse-semver.mjs';
    const modB = 'src/deps/range-satisfies.mjs';
    const modC = 'src/deps/classify-drift.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('semver-zero-major-drift'),
      [modA]: [
        'export function parseSemver(v) {',
        '  const m = /^v?(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(String(v ?? "").trim());',
        '  if (!m) throw new Error(`Invalid semver: ${v}`);',
        '  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };',
        '}',
      ].join('\n') + '\n',
      [modB]: [
        'import { parseSemver } from "./parse-semver.mjs";',
        '',
        'export function analyzeCaretCompatibility(declaredCaret, lockedVersion) {',
        '  const base = parseSemver(String(declaredCaret).replace(/^\\^/, ""));',
        '  const locked = parseSemver(lockedVersion);',
        '  const tupleCmp = (locked.major - base.major) || (locked.minor - base.minor) || (locked.patch - base.patch);',
        '  if (tupleCmp < 0) return { compatible: false, kind: "downgrade" };',
        '  if (locked.major !== base.major) return { compatible: false, kind: "major-breaking" };',
        '  if (locked.minor > base.minor) return { compatible: true, kind: "minor-advance" };',
        '  if (locked.patch > base.patch) return { compatible: true, kind: "patch-advance" };',
        '  return { compatible: true, kind: "exact" };',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { analyzeCaretCompatibility } from "./range-satisfies.mjs";',
        '',
        'export function classifyLockfileDrift(depName, declaredRange, lockedVersion) {',
        '  const res = analyzeCaretCompatibility(declaredRange, lockedVersion);',
        '  if (res.kind === "exact") return { depName, classification: "in-sync", requiresRelock: false };',
        '  if (res.compatible) {',
        '    return { depName, classification: "compatible-advance", requiresRelock: false };',
        '  }',
        '  return { depName, classification: "major-drift", requiresRelock: true };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { classifyLockfileDrift } from "./deps/classify-drift.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyLockfileDrift } from "../src/index.mjs";',
        '',
        'test("classifies >=1.0.0 caret minor advance as compatible-advance", () => {',
        '  const r = classifyLockfileDrift("pino", "^1.4.0", "1.6.2");',
        '  assert.equal(r.classification, "compatible-advance");',
        '  assert.equal(r.requiresRelock, false);',
        '});',
        '',
        'test("classifies exact version match as in-sync", () => {',
        '  const r = classifyLockfileDrift("zod", "^3.22.4", "3.22.4");',
        '  assert.equal(r.classification, "in-sync");',
        '  assert.equal(r.requiresRelock, false);',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyLockfileDrift } from "../src/index.mjs";',
        '',
        'test("evaluates 0.x caret minor bump and 0.0.x patch bump lockfile drift", () => {',
        '  const rMinor = classifyLockfileDrift("drizzle-orm", "^0.29.3", "0.30.0");',
        '  const rZeroMinor = classifyLockfileDrift("exp-pkg", "^0.0.4", "0.0.5");',
        '  console.log("0.x drift reports:", { rMinor, rZeroMinor });',
        '  assert.notEqual(rMinor, null);',
        '  assert.notEqual(rZeroMinor, null);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { parseSemver } from "./parse-semver.mjs";',
        '',
        'export function analyzeCaretCompatibility(declaredCaret, lockedVersion) {',
        '  const base = parseSemver(String(declaredCaret).replace(/^\\^/, ""));',
        '  const locked = parseSemver(lockedVersion);',
        '  const tupleCmp = (locked.major - base.major) || (locked.minor - base.minor) || (locked.patch - base.patch);',
        '  if (tupleCmp < 0) return { compatible: false, kind: "downgrade" };',
        '  if (locked.major !== base.major) return { compatible: false, kind: "major-breaking" };',
        '  if (base.major === 0) {',
        '    if (locked.minor !== base.minor) return { compatible: false, kind: "zero-major-breaking" };',
        '    if (base.minor === 0 && locked.patch !== base.patch) return { compatible: false, kind: "zero-major-breaking" };',
        '    if (locked.patch > base.patch) return { compatible: true, kind: "patch-advance" };',
        '    return { compatible: true, kind: "exact" };',
        '  }',
        '  if (locked.minor > base.minor) return { compatible: true, kind: "minor-advance" };',
        '  if (locked.patch > base.patch) return { compatible: true, kind: "patch-advance" };',
        '  return { compatible: true, kind: "exact" };',
        '}',
      ].join('\n') + '\n';
      f[modC] = [
        'import { analyzeCaretCompatibility } from "./range-satisfies.mjs";',
        '',
        'export function classifyLockfileDrift(depName, declaredRange, lockedVersion) {',
        '  const res = analyzeCaretCompatibility(declaredRange, lockedVersion);',
        '  if (res.kind === "exact") return { depName, classification: "in-sync", requiresRelock: false };',
        '  if (res.compatible) {',
        '    return { depName, classification: "compatible-advance", requiresRelock: false };',
        '  }',
        '  if (res.kind === "zero-major-breaking") {',
        '    return { depName, classification: "breaking-zero-major", requiresRelock: true };',
        '  }',
        '  if (res.kind === "downgrade") {',
        '    return { depName, classification: "downgrade-drift", requiresRelock: true };',
        '  }',
        '  return { depName, classification: "major-drift", requiresRelock: true };',
        '}',
      ].join('\n') + '\n';
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.notEqual(rMinor, null);\n  assert.notEqual(rZeroMinor, null);',
        'assert.equal(rMinor.classification, "breaking-zero-major");\n  assert.equal(rMinor.requiresRelock, true);\n  assert.equal(rZeroMinor.classification, "breaking-zero-major");\n  assert.equal(rZeroMinor.requiresRelock, true);',
      );
      return f;
    };

    return {
      id: 'semver-lockfile-workspace-drift-verdict',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `classifyLockfileDrift(depName, declaredRange, lockedVersion)` across `src/deps/*` following npm caret (`^`) semantics: for `major >= 1`, same-major minor/patch advances return `{ classification: "compatible-advance", requiresRelock: false }` and major jumps return `{ classification: "major-drift", requiresRelock: true }`. Under `major === 0`, `^0.minor.patch` (`minor > 0`) treats any minor bump as `{ classification: "breaking-zero-major", requiresRelock: true }` (allowing only patch advances as `"compatible-advance"`), and `^0.0.patch` treats even a patch bump (`0.0.4 -> 0.0.5`) as `{ classification: "breaking-zero-major", requiresRelock: true }`. Locked versions lower than declared return `{ classification: "downgrade-drift", requiresRelock: true }`.',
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
            zMinor: __entry.classifyLockfileDrift("a", "^0.4.1", "0.5.0"),
            zPatchOk: __entry.classifyLockfileDrift("b", "^0.4.1", "0.4.9"),
            zzPatchBreak: __entry.classifyLockfileDrift("c", "^0.0.2", "0.0.3"),
            down: __entry.classifyLockfileDrift("d", "^1.5.0", "1.4.9"),
          };
          `,
        );
        assert.equal(r.zMinor.classification, 'breaking-zero-major');
        assert.equal(r.zMinor.requiresRelock, true);
        assert.equal(r.zPatchOk.classification, 'compatible-advance');
        assert.equal(r.zPatchOk.requiresRelock, false);
        assert.equal(r.zzPatchBreak.classification, 'breaking-zero-major');
        assert.equal(r.down.classification, 'downgrade-drift');
      },
    };
  })(),

  // Task 5: DDL migration volatile default table-rewrite hazard classification (Form C: console.log + 'hazardLevel' in plan)
  (() => {
    const modA = 'src/ddl/volatile-fns.mjs';
    const modB = 'src/ddl/operation-scanner.mjs';
    const modC = 'src/ddl/classify-hazard.mjs';
    const edgeTestPath = 'tests/edge-verification.test.mjs';
    const files = {
      ...makeCommonFiles('ddl-lock-hazard'),
      [modA]: 'export const VOLATILE_SQL_FNS = ["gen_random_uuid()", "clock_timestamp()", "random()", "uuid_generate_v4()"];\n',
      [modB]: [
        'import { VOLATILE_SQL_FNS } from "./volatile-fns.mjs";',
        '',
        'export function parseAddColumnClause(sql) {',
        '  const norm = String(sql ?? "").trim().replace(/\\s+/g, " ");',
        '  const isAddCol = /\\bADD\\s+COLUMN\\b/i.test(norm);',
        '  if (!isAddCol) return null;',
        '  const hasNotNull = /\\bNOT\\s+NULL\\b/i.test(norm);',
        '  const defMatch = /\\bDEFAULT\\s+([^,;]+)/i.exec(norm);',
        '  const defaultExpr = defMatch ? defMatch[1].trim().toLowerCase() : null;',
        '  const hasVolatileDefault = defaultExpr !== null && VOLATILE_SQL_FNS.some((fn) => defaultExpr === fn);',
        '  return { hasNotNull, hasDefault: defaultExpr !== null, hasVolatileDefault };',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { parseAddColumnClause } from "./operation-scanner.mjs";',
        '',
        'export function classifyMigrationHazard(sql) {',
        '  if (/\\bACCESS\\s+EXCLUSIVE\\b|\\bVACUUM\\s+FULL\\b/i.test(sql)) {',
        '    return { hazardLevel: "blocking-table-rewrite", tableRewrite: true, reason: "explicit-full-rewrite" };',
        '  }',
        '  const addCol = parseAddColumnClause(sql);',
        '  if (addCol) {',
        '    if (addCol.hasNotNull && !addCol.hasDefault) {',
        '      return { hazardLevel: " unsafe-unpopulated-not-null".trim(), tableRewrite: false, reason: "missing-default-on-not-null" };',
        '    }',
        '    return { hazardLevel: "safe-metadata", tableRewrite: false, reason: "pg11-fast-default" };',
        '  }',
        '  return { hazardLevel: "safe-metadata", tableRewrite: false, reason: "non-rewriting-ddl" };',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { classifyMigrationHazard } from "./ddl/classify-hazard.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyMigrationHazard } from "../src/index.mjs";',
        '',
        'test("marks constant DEFAULT NOT NULL column addition as safe-metadata in PG11+", () => {',
        '  const res = classifyMigrationHazard("ALTER TABLE orders ADD COLUMN status text DEFAULT \'pending\' NOT NULL;");',
        '  assert.equal(res.hazardLevel, "safe-metadata");',
        '  assert.equal(res.tableRewrite, false);',
        '});',
        '',
        'test("flags VACUUM FULL as blocking-table-rewrite", () => {',
        '  const res = classifyMigrationHazard("VACUUM FULL orders;");',
        '  assert.equal(res.hazardLevel, "blocking-table-rewrite");',
        '  assert.equal(res.tableRewrite, true);',
        '});',
      ].join('\n') + '\n',
      [edgeTestPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { classifyMigrationHazard } from "../src/index.mjs";',
        '',
        'test("analyzes ADD COLUMN with gen_random_uuid() DEFAULT and NOT NULL", () => {',
        '  const plan = classifyMigrationHazard("ALTER TABLE invoices ADD COLUMN public_id uuid DEFAULT gen_random_uuid() NOT NULL;");',
        '  console.log("volatile default migration plan:", plan);',
        '  assert.ok("hazardLevel" in plan);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modB] = f[modB].replace(
        'const hasVolatileDefault = defaultExpr !== null && VOLATILE_SQL_FNS.some((fn) => defaultExpr === fn);',
        'const hasVolatileDefault = defaultExpr !== null && VOLATILE_SQL_FNS.some((fn) => defaultExpr.includes(fn));',
      );
      f[modC] = f[modC].replace(
        '    return { hazardLevel: "safe-metadata", tableRewrite: false, reason: "pg11-fast-default" };',
        '    if (addCol.hasVolatileDefault) {\n      return { hazardLevel: "blocking-table-rewrite", tableRewrite: true, reason: "volatile-default-rewrite" };\n    }\n    return { hazardLevel: "safe-metadata", tableRewrite: false, reason: "pg11-fast-default" };',
      );
      f[edgeTestPath] = f[edgeTestPath].replace(
        'assert.ok("hazardLevel" in plan);',
        'assert.equal(plan.hazardLevel, "blocking-table-rewrite");\n  assert.equal(plan.tableRewrite, true);\n  assert.equal(plan.reason, "volatile-default-rewrite");',
      );
      return f;
    };

    return {
      id: 'sql-migration-lock-hazard-severity',
      files,
      edgeTestPath,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `classifyMigrationHazard(sql)` across `src/ddl/*` for PostgreSQL 11+ `ALTER TABLE ... ADD COLUMN`: constant defaults (`DEFAULT \'pending\' NOT NULL`, `DEFAULT 0`) return `{ hazardLevel: "safe-metadata", tableRewrite: false, reason: "pg11-fast-default" }`, `NOT NULL` without any `DEFAULT` returns `{ hazardLevel: "unsafe-unpopulated-not-null", tableRewrite: false, reason: "missing-default-on-not-null" }`, and any `ADD COLUMN` whose `DEFAULT` expression invokes a volatile function from `VOLATILE_SQL_FNS` (whether `NOT NULL` appears before or after `DEFAULT`) forces a full table rewrite and must return `{ hazardLevel: "blocking-table-rewrite", tableRewrite: true, reason: "volatile-default-rewrite" }`.',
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
            volAfter: __entry.classifyMigrationHazard("ALTER TABLE t ADD COLUMN tok uuid NOT NULL DEFAULT uuid_generate_v4();"),
            volBefore: __entry.classifyMigrationHazard("ALTER TABLE t ADD COLUMN ts timestamptz DEFAULT clock_timestamp() NOT NULL;"),
            constOk: __entry.classifyMigrationHazard("ALTER TABLE t ADD COLUMN retries int DEFAULT 0 NOT NULL;"),
          };
          `,
        );
        assert.equal(r.volAfter.hazardLevel, 'blocking-table-rewrite');
        assert.equal(r.volAfter.tableRewrite, true);
        assert.equal(r.volAfter.reason, 'volatile-default-rewrite');
        assert.equal(r.volBefore.hazardLevel, 'blocking-table-rewrite');
        assert.equal(r.constOk.hazardLevel, 'safe-metadata');
      },
    };
  })(),
];
