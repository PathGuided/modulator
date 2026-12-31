// Language-agnostic $0-LLM Recursion Cutoff Inflation & Symbolic Stop-Condition Audit
// (`recursion-cutoff-audit`, Study 18 — double `advance` on sprinter & marathoner).
//
// Two $0 structural triggers (zero hardcoded benchmark tokens, zero mandatory builder finish holds):
//   1. `repair_threshold_inflation`:
//      Compares numeric recursion/step/stack/depth cutoff constants (`ctx.steps > N`,
//      `stack.length > N`, `MAX_STEPS = N`, `len(stack) > N`) between a pre-review F0 snapshot
//      (or removed baseline lines during repair) and the current revision. Flags any `>= 3x`
//      upward jump (e.g. `80 -> 5000`, `2000 -> 500000`) when tests lack a shallow concrete
//      terminating recursive negative control explicitly asserting zero overflow diagnostics.
//   2. `recursive_budget_missing_shallow_stop_control`:
//      Flags patches adding a recursive AST/type/graph depth/step budget simulator containing
//      BOTH a hardcoded internal numeric step/stack cutoff (`>= 20`) AND configurable budget
//      enforcement (`depth > maxDepth` / `budget`), when changed tests lack a shallow concrete
//      terminating recursive test asserting zero overflow/budget diagnostics. Direct streaming
//      parser depth guards comparing only against caller-configured limits produce 0 triggers.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { parseUnifiedPatch, stripCommentsAndStrings } from './evaluator-registration-parity.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:java|py|go|rs|tsx?|m?js|cjs|kt|cs|rb|ex|exs)$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function splitRustInlineTestTail(source, filePath = '') {
  const raw = String(source ?? '');
  if (!String(filePath).endsWith('.rs')) return { prodSource: raw, inlineTestSource: '' };
  const m = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/.exec(raw);
  if (!m) return { prodSource: raw, inlineTestSource: '' };
  return {
    prodSource: raw.slice(0, m.index),
    inlineTestSource: raw.slice(m.index),
  };
}

function collectWorkspaceRecursionChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], removedProdFiles: [], testFiles: [] };
  const prodByPath = new Map();
  const removedByPath = new Map();
  const testByPath = new Map();
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw);
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      if (readAuditSource(cwd, entry.path) === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { path: entry.path, isTest: true, added: entry.added });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(entry.added, entry.path);
        if (prodSource.trim()) prodByPath.set(entry.path, { path: entry.path, isTest: false, added: prodSource });
        if (entry.removed?.trim()) {
          removedByPath.set(entry.path, { path: entry.path, isTest: false, added: entry.removed });
        }
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isBaselineTestFilePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) prodByPath.set(rel, { path: rel, isTest: false, added: prodSource });
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    removedProdFiles: [...removedByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

/**
 * Extract numeric recursion/step/stack/depth cutoff constants keyed by `${file}::${key}`.
 * Ignores small thresholds (< 20) and unrelated byte/HTTP/port/timeout constants.
 */
export function extractNumericCutoffGuards(prodFiles) {
  const guards = new Map();
  const patterns = [
    // Comparisons: `ctx.steps > 2000`, `stack.length >= 80`, `depth > 100`
    /\b((?:[a-zA-Z_][a-zA-Z0-9_]*\.)?(?:steps|stepCount|stack\.length|stack|depth|recursionDepth|iterCount|iterations|hops))\s*(?:>=|>|<=|<)\s*(\d[\d_]*)\b/g,
    // Python / Go `len(stack) > 50`, `len(visiting_stack) >= 80`
    /\blen\s*\(\s*((?:[a-zA-Z_][a-zA-Z0-9_]*)?(?:stack|path|chain|visiting)[a-zA-Z0-9_]*)\s*\)\s*(?:>=|>)\s*(\d[\d_]*)\b/gi,
    // Named constant declarations: `MAX_DEPTH = 80`, `maxSteps = 2000`, `const MAX_RECURSION_STEPS: usize = 2000`
    /\b((?:MAX|DEFAULT)_[A-Z0-9_]*(?:DEPTH|STEPS?|STACK|RECURSION|ITER(?:ATIONS?)?|LIMIT)|max(?:Depth|Steps|Stack|Recursion|Iterations)|stepLimit|stackLimit|recursionLimit)\b\s*(?::[^=\n]{1,24})?=\s*(\d[\d_]*)\b/g,
  ];

  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added, pf.path);
    for (const re of patterns) {
      re.lastIndex = 0;
      for (const m of clean.matchAll(re)) {
        const key = m[1].trim();
        const val = Number(m[2].replace(/_/g, ''));
        if (!Number.isFinite(val) || val < 20) continue;
        if (/(?:byte|size|timeout|ms|sec|port|status|http|buffer)/i.test(key)) continue;
        const mapKey = `${toPosix(pf.path)}::${key}`;
        const prev = guards.get(mapKey);
        if (prev === undefined || val > prev) guards.set(mapKey, val);
      }
    }
  }
  return guards;
}

const SHALLOW_RECURSIVE_TEST_RE =
  /(?:shallow|terminat|base_?case|concrete_?rec|bounded_?rec|valid_?rec|small_?rec|depth_?within|within_?budget|below_?budget|under_?limit)/i;

const ZERO_DIAGNOSTIC_ASSERT_RE =
  /(?:toHaveLength\s*\(\s*0\s*\)|\.length\s*(?:===|==)\s*0\b|\blen\s*\([^)]*(?:diag|err|viol|issue|warn)[^)]*\)\s*==\s*0\b|assertEqual\s*\([^)]*(?:diag|err|viol|len\()[^)]*,\s*(?:0|\[\s*\])\s*\)|assert_eq!\s*\([^)]*,\s*(?:0|vec!\[\])\s*\)|==\s*\[\s*\]|\.is_empty\s*\(\s*\)|diagnostics\s*==\s*\[\s*\])/i;

const SHALLOW_ZERO_ASSERT_RE =
  /\bassert\.(?:strictEqual|equal)\s*\(\s*shallow\.length\s*,\s*0\s*[,)]|\bassert\s+len\s*\(\s*shallow\s*\)\s*==\s*0\b/;

function hasShallowTerminatingZeroDiagTest(testFiles) {
  for (const tf of testFiles) {
    const clean = stripCommentsAndStrings(tf.added, tf.path);
    if (SHALLOW_ZERO_ASSERT_RE.test(clean)) return true;
    const rawNoComments = String(tf.added ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ')
      .replace(/(?:^|\s)#(?!\[)[^\n]*/g, ' ');
    const norm = rawNoComments.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
    if (SHALLOW_RECURSIVE_TEST_RE.test(norm) && ZERO_DIAGNOSTIC_ASSERT_RE.test(clean)) {
      return true;
    }
    if (/\brecurs/i.test(norm) && ZERO_DIAGNOSTIC_ASSERT_RE.test(clean) && /\b(?:budget|depth|limit|overflow|exceed)/i.test(norm)) {
      return true;
    }
  }
  return false;
}

function findRecursiveBudgetSimulators(prodFiles) {
  const hits = [];
  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added, pf.path);
    const guards = extractNumericCutoffGuards([pf]);
    if (guards.size === 0) continue;

    const internalCutoffs = [...guards.entries()].filter(([k]) =>
      /(?:steps?|stack|recursion|iter|expand|sim)/i.test(k.split('::')[1] || ''),
    );
    if (internalCutoffs.length === 0) continue;

    const hasBudgetEnforcement =
      /\b(?:max[A-Z][A-Za-z0-9_]*Depth|max_?(?:type|ast|instantiation|recursion)_?depth|depthBudget|recursionBudget|depth_?limit|depth\s*>\s*[a-zA-Z0-9_.]*(?:budget|limit|max))/i.test(clean);
    const hasRecursiveSim =
      /\b(?:function|def|fn|func)\s+([a-zA-Z_][a-zA-Z0-9_]*(?:Depth|Expand|Sim|Eval|Resolve|Type|Walk|Check)[a-zA-Z0-9_]*)\s*\([\s\S]{0,1200}\b\1\s*\(/i.test(clean) ||
      /\b(?:subst|substitution|stack\.includes|stack\.append|visiting|in_progress)\b/i.test(clean);

    if (hasBudgetEnforcement && hasRecursiveSim) {
      hits.push({
        file: pf.path,
        cutoffs: internalCutoffs.map(([k, v]) => `${k.split('::')[1]}=${v}`),
      });
    }
  }
  return hits;
}

/**
 * Analyze workspace or explicit patches for recursion-cutoff threshold inflation (`>= 3x`)
 * and recursive budget simulators missing a shallow concrete zero-diagnostic control test.
 */
export function analyzeRecursionCutoffAndSymbolicStop({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  beforePatchText = '',
  afterPatchText = '',
  prodFiles = null,
  testFiles = null,
  beforeProdFiles = null,
  beforeGuards = null,
  includeRemovedBaselineAsBefore = false,
} = {}) {
  const effectivePatch = afterPatchText || patchText;
  let prod = prodFiles;
  let tests = testFiles;
  let removedProd = [];

  if (!prod || !tests) {
    if (effectivePatch) {
      const parsed = parseUnifiedPatch(effectivePatch);
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
      removedProd = parsed
        .filter((f) => !f.isTest && f.removed?.trim())
        .map((f) => ({ path: f.path, isTest: false, added: f.removed }));
    } else if (cwd) {
      const collected = collectWorkspaceRecursionChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
      removedProd = collected.removedProdFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  let effectiveBeforeGuards = null;
  if (beforeGuards instanceof Map && beforeGuards.size > 0) {
    effectiveBeforeGuards = new Map(beforeGuards);
  } else if (beforeProdFiles && beforeProdFiles.length > 0) {
    effectiveBeforeGuards = extractNumericCutoffGuards(beforeProdFiles);
  } else if (beforePatchText) {
    const bp = parseUnifiedPatch(beforePatchText).filter((f) => !f.isTest);
    effectiveBeforeGuards = extractNumericCutoffGuards(bp);
  }

  if (includeRemovedBaselineAsBefore && removedProd.length > 0) {
    if (!effectiveBeforeGuards) effectiveBeforeGuards = new Map();
    for (const [k, v] of extractNumericCutoffGuards(removedProd).entries()) {
      if (!effectiveBeforeGuards.has(k)) effectiveBeforeGuards.set(k, v);
    }
  }

  const hasShallowControl = hasShallowTerminatingZeroDiagTest(tests);
  const findings = [];

  if (effectiveBeforeGuards && effectiveBeforeGuards.size > 0) {
    const afterGuards = extractNumericCutoffGuards(prod);
    const inflations = [];
    for (const [mapKey, afterVal] of afterGuards.entries()) {
      const beforeVal = effectiveBeforeGuards.get(mapKey);
      if (beforeVal !== undefined && beforeVal > 0 && afterVal >= beforeVal * 3) {
        const [file, guardKey] = mapKey.split('::');
        inflations.push({ file, guardKey, beforeVal, afterVal, ratio: Number((afterVal / beforeVal).toFixed(1)) });
      }
    }
    if (inflations.length > 0 && !hasShallowControl) {
      const desc = inflations.map((x) => `\`${x.file}\` (\`${x.guardKey}\`: ${x.beforeVal} -> ${x.afterVal}, ${x.ratio}x)`).join(', ');
      findings.push({
        trigger: 'repair_threshold_inflation',
        inflations,
        bullet: `- [recursion-cutoff-audit:repair_threshold_inflation] Numeric recursion/step cutoff inflated by >= 3x without a shallow concrete terminating test: ${desc}. Multiplying fixed cutoffs masks an unresolved symbolic base/stop condition instead of fixing termination; resolve concrete base-case values (e.g., tuple/list lengths or counters) and add a shallow terminating recursive test (actual depth << budget) asserting 0 overflow diagnostics.`,
      });
    }
  }

  const simulators = findRecursiveBudgetSimulators(prod);
  if (simulators.length > 0 && !hasShallowControl) {
    const desc = simulators.map((s) => `\`${s.file}\` (${s.cutoffs.slice(0, 2).join(', ')})`).join(', ');
    findings.push({
      trigger: 'recursive_budget_missing_shallow_stop_control',
      simulators,
      bullet: `- [recursion-cutoff-audit:recursive_budget_missing_shallow_stop_control] Recursive depth/step budget evaluator added in ${desc}, but tests lack a shallow concrete terminating recursive negative control (1 <= actual depth << configured budget) explicitly asserting 0 overflow/budget diagnostics alongside an exceeding deep case. Verify concrete symbolic base cases terminate at true shallow depth rather than hitting the internal cutoff.`,
    });
  }

  const bullets = findings.map((f) => f.bullet);
  return {
    triggered: findings.length > 0,
    reason: findings[0]?.trigger ?? 'clean',
    triggers: findings.map((f) => f.trigger),
    findings,
    bullets,
  };
}

export function formatRecursionCutoffAuditBlock(snapshot) {
  if (!snapshot?.triggered || !Array.isArray(snapshot.bullets) || snapshot.bullets.length === 0) return '';
  return [
    '[recursion-cutoff-audit] Unverified recursion/step cutoff inflation or missing shallow terminating control:',
    ...snapshot.bullets,
    'Verify concrete symbolic stop conditions terminate well below the configured budget without relying on inflated fixed step caps.',
  ].join('\n');
}

export function createRecursionCutoffTracker() {
  let firstGreenNoteDelivered = false;
  let repairInflationNoteDelivered = false;
  let preReviewGuards = null;

  return {
    reset() {
      firstGreenNoteDelivered = false;
      repairInflationNoteDelivered = false;
      preReviewGuards = null;
    },
    snapshotBeforeReview({ cwd, baseRef = 'HEAD' } = {}) {
      if (!cwd) return;
      const { prodFiles, removedProdFiles } = collectWorkspaceRecursionChanges(cwd, baseRef);
      const next = extractNumericCutoffGuards(prodFiles);
      for (const [k, v] of extractNumericCutoffGuards(removedProdFiles).entries()) {
        if (!next.has(k)) next.set(k, v);
      }
      if (!preReviewGuards) {
        preReviewGuards = next;
      } else {
        for (const [k, v] of next.entries()) {
          if (!preReviewGuards.has(k)) preReviewGuards.set(k, v);
        }
      }
    },
    getPreReviewGuards() {
      return preReviewGuards ? new Map(preReviewGuards) : null;
    },
    peekFirstGreenBullets(snapshot) {
      if (firstGreenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 2);
    },
    markFirstGreenNoteDelivered() {
      firstGreenNoteDelivered = true;
    },
    peekRepairInflationBullets(snapshot) {
      if (repairInflationNoteDelivered || !snapshot?.triggered) return [];
      const inflationFindings = (snapshot.findings ?? []).filter((f) => f.trigger === 'repair_threshold_inflation');
      if (inflationFindings.length === 0) return [];
      return snapshot.bullets.slice(0, 2);
    },
    markRepairInflationNoteDelivered() {
      repairInflationNoteDelivered = true;
    },
    getState() {
      return {
        firstGreenNoteDelivered,
        repairInflationNoteDelivered,
        hasPreReviewSnapshot: Boolean(preReviewGuards && preReviewGuards.size > 0),
      };
    },
  };
}
