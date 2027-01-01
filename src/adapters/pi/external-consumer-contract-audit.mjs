// Language-agnostic $0-LLM External-Consumer Public Contract & Helper-Projection Audit
// (`external-consumer-contract-audit`, Study 32 — promoted from PR #1012 for non-sprinter /
// marathoner builds after clearing 8/16 -> 16/16, +8 gains, 0 losses, 0% control FP on DeepSeek).
//
// Three $0 structural + test-falsification checks (zero hardcoded benchmark/task tokens):
//   1. `identical_sibling_envelope_return`:
//      Fires when a standalone analysis/audit/inspection public entry point (`analyze*`, `audit*`,
//      `inspect*`, `evaluate*`, `verify*`) and a sibling explain/compile/plan entry point
//      (`explain*`, `compile*`, `plan*`, `migrate*`) both return the exact same `*ExplainPlan` /
//      `*Plan` / `*Envelope` container or delegate identically without unwrapping the dedicated
//      `*Report` / `*Summary` / `*Verdict` / `*Ledger` sub-object.
//   2. `helper_projection_masks_top_level_shape`:
//      Fires when newly added tests unwrap a public entry-point return value through a fallback
//      projection (`res.sub ?? res`, `res.get("sub", res)`, `res["sub"] if isinstance(res, dict) else res`)
//      that passes regardless of whether the public API returned the direct top-level type or an envelope.
//   3. `dts_vs_runtime_return_field_mismatch`:
//      Fires when modified `.d.ts` declarations specify a named return interface for a newly
//      exported function whose declared top-level fields are absent from that function's runtime
//      return object and never asserted directly at top level in tests.
//
// Operates strictly on non-sprinter builds as a pre-F0 / post-repair 1-bullet green-test advisory
// (at most twice after a clear and reversal) and/or `$0` isolated-reviewer step-1 external-caller
// audit block (`<= 2` deliveries/build, `0` mandatory finish holds).

import { execFileSync } from 'node:child_process';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { parseUnifiedPatch, stripCommentsAndStrings } from './boundary-purity-audit.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|ex|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
}

function loadCheckoutSource(pf, cwd) {
  if (cwd && pf?.path && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (typeof disk === 'string') return disk;
  }
  return String(pf?.withContext ?? pf?.added ?? '');
}

function attachPatchContext(patchText, parsedEntries) {
  if (!patchText || !Array.isArray(parsedEntries) || parsedEntries.length === 0) return parsedEntries;
  const contextByPath = new Map();
  let curPath = null;
  let buf = [];
  const flush = () => {
    if (curPath && buf.length > 0) {
      const prev = contextByPath.get(curPath);
      contextByPath.set(curPath, prev ? `${prev}\n${buf.join('\n')}` : buf.join('\n'));
    }
    buf = [];
  };
  for (const line of String(patchText).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flush();
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      curPath = m ? toPosix(m[2].trim()) : null;
      continue;
    }
    if (!curPath) continue;
    if (
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('@@ ') ||
      line.startsWith('\\ No newline')
    ) {
      continue;
    }
    if (line.startsWith('+') || line.startsWith(' ')) {
      buf.push(line.slice(1));
    }
  }
  flush();
  return parsedEntries.map((entry) =>
    contextByPath.has(entry.path) ? { ...entry, withContext: contextByPath.get(entry.path) } : entry,
  );
}

function collectWorkspaceProdAndTestChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], testFiles: [] };
  const prodByPath = new Map();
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
      const rel = toPosix(raw.replace(/^"|"$/g, ''));
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { ...entry, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path) || /\.d\.[cm]?ts$/i.test(entry.path)) {
        prodByPath.set(entry.path, entry);
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isTestOrFixturePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel) || /\.d\.[cm]?ts$/i.test(rel)) {
        prodByPath.set(rel, { path: rel, isTest: false, added: text, removed: '' });
      }
    }
  } catch {
    // non-git or timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

// ============================================================================
// Sub-check A: Identical Envelope Return Across Analysis vs Explain/Compile Siblings
// ============================================================================

const REPORT_ANALYSIS_FN_RE = /^(?:analyze|audit|inspect|preview|verify)[A-Z_][A-Za-z0-9_]*$/;
const PLAN_ENVELOPE_FN_RE = /^(?:explain|compile|plan|migrate|execute|apply)[A-Z_][A-Za-z0-9_]*$/;
const ENVELOPE_TYPE_RE = /(?:ExplainPlan|CompilePlan|ExecutionPlan|PlanEnvelope|CheckWrapper|BundleResult)$/;

function checkIdenticalSiblingEnvelope(prodFiles, { cwd = null } = {}) {
  for (const pf of prodFiles) {
    const src = loadCheckoutSource(pf, cwd);
    if (/\.d\.[cm]?ts$/i.test(pf.path)) {
      const fnTypes = [
        ...src.matchAll(/export\s+function\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*:\s*([A-Za-z_]\w*)\s*;/g),
      ].map((m) => ({ name: m[1], retType: m[2] }));
      const analysisFns = fnTypes.filter((f) => REPORT_ANALYSIS_FN_RE.test(f.name) && ENVELOPE_TYPE_RE.test(f.retType));
      for (const af of analysisFns) {
        const matchingPlanSibling = fnTypes.find(
          (f) => f.name !== af.name && PLAN_ENVELOPE_FN_RE.test(f.name) && f.retType === af.retType,
        );
        const nestedReportField = new RegExp(
          `interface\\s+${af.retType}\\b[\\s\\S]{0,600}?\\b([a-z][A-Za-z0-9_]*(?:Report|Summary|Verdict|Ledger))\\??\\s*:\\s*([A-Z][A-Za-z0-9_]*(?:Report|Summary|Verdict|Ledger))\\b`,
        ).exec(src);
        if (matchingPlanSibling && nestedReportField) {
          return {
            trigger: 'identical_sibling_envelope_return',
            files: [pf.path],
            bullet: `- [external-consumer-contract-audit:identical_sibling_envelope_return] ${pf.path} declares both \`${af.name}\` and \`${matchingPlanSibling.name}\` as returning the full \`${af.retType}\` envelope even though \`${nestedReportField[2]}\` exists as nested property \`.${nestedReportField[1]}\`. Verify against \`<spec>\` whether standalone \`${af.name}\` must return \`${nestedReportField[2]}\` directly at the top level rather than the \`${af.retType}\` wrapper, and add an independent external-caller test reading direct top-level fields on \`${af.name}(...)\` without unwrapping \`.${nestedReportField[1]}\`.`,
          };
        }
      }
      continue;
    }

    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    const exportedJsFns = [
      ...noComments.matchAll(
        /export\s+function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{\s*return\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*;\s*\}/g,
      ),
    ].map((m) => ({ name: m[1], callee: m[3] }));
    for (const af of exportedJsFns.filter((f) => REPORT_ANALYSIS_FN_RE.test(f.name))) {
      const sibling = exportedJsFns.find(
        (f) => f.name !== af.name && PLAN_ENVELOPE_FN_RE.test(f.name) && f.callee === af.callee,
      );
      if (sibling && /explain|plan|envelope/i.test(af.callee)) {
        return {
          trigger: 'identical_sibling_envelope_return',
          files: [pf.path],
          bullet: `- [external-consumer-contract-audit:identical_sibling_envelope_return] ${pf.path} delegates both \`${af.name}\` and \`${sibling.name}\` directly to \`${af.callee}(...)\` with identical top-level return shapes. Confirm against \`<spec>\` whether \`${af.name}\` must return the direct report/verdict object at the top level while \`${sibling.name}\` returns the outer explain/plan envelope, and test direct top-level field access on each entry point separately.`,
        };
      }
    }
  }
  return null;
}

// ============================================================================
// Sub-check B: Test Helper Projection Masking Top-Level Return Shape
// ============================================================================

const HELPER_UNWRAP_RE =
  /(?:\b([A-Za-z_]\w*)\.[A-Za-z_]\w*(?:Report|Summary|Ledger|Verdict|Digest)\s*(?:\?\?|\|\|)\s*\1\b|\b([A-Za-z_]\w*)\.get\s*\(\s*['"][A-Za-z_]*(?:report|summary|ledger|verdict|digest)['"]\s*,\s*\2\s*\)|\b([A-Za-z_]\w*)\[['"][A-Za-z_]*(?:report|summary|ledger|verdict|digest)['"]\]\s+if\s+isinstance\s*\(\s*\3\s*,\s*dict\s*\))/i;

function checkHelperProjectionMasking(testFiles) {
  const flagged = [];
  for (const tf of testFiles) {
    const added = String(tf.added ?? '');
    if (HELPER_UNWRAP_RE.test(added)) {
      flagged.push(tf.path);
    }
  }
  if (flagged.length === 0) return null;
  return {
    trigger: 'helper_projection_masks_top_level_shape',
    files: flagged.slice(0, 2),
    bullet: `- [external-consumer-contract-audit:helper_projection_masks_top_level_shape] ${flagged.slice(0, 2).join(', ')} unwraps a public entry point's return value through a fallback helper (\`res.*Report ?? res\` or \`res["*_summary"] if isinstance(res, dict) else res\`), which hides whether the public API returned the direct top-level object or wrapped it inside an envelope. Assert each sibling public entry point's exact top-level return properties directly from \`<spec>\` without fallback unwrapping helpers.`,
  };
}

// ============================================================================
// Sub-check C: Newly Added .d.ts Return Interface Missing in Exported Runtime Function
// ============================================================================

function extractJsExportedFunctionBody(jsText, fnName) {
  const esc = fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`export\\s+(?:async\\s+)?function\\s+${esc}\\s*\\([^)]*\\)\\s*\\{`).exec(jsText);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = openIdx; i < jsText.length; i++) {
    if (jsText[i] === '{') depth += 1;
    else if (jsText[i] === '}') {
      depth -= 1;
      if (depth <= 0) return jsText.slice(openIdx, i + 1);
    }
  }
  return jsText.slice(openIdx);
}

function checkDtsRuntimeFieldMismatch(prodFiles, testFiles, { cwd = null } = {}) {
  const dtsFiles = prodFiles.filter((p) => /\.d\.[cm]?ts$/i.test(p.path));
  const jsFiles = prodFiles.filter((p) => /\.(?:m?js|cjs)$/i.test(p.path));
  if (dtsFiles.length === 0 || jsFiles.length === 0) return null;

  const combinedJs = jsFiles.map((pf) => loadCheckoutSource(pf, cwd)).join('\n');
  const combinedTests = testFiles.map((tf) => String(tf.added ?? '')).join('\n');

  for (const dts of dtsFiles) {
    const dtsAdded = String(dts.added ?? loadCheckoutSource(dts, cwd));
    const interfaces = new Map();
    for (const im of dtsAdded.matchAll(/(?:export\s+)?interface\s+([A-Za-z_]\w*)\s*\{([^}]*)\}/g)) {
      const reqFields = [
        ...im[2].matchAll(/(?:^|[;\n])\s*(?:readonly\s+)?([A-Za-z_]\w*)\s*:/g),
      ].map((x) => x[1]);
      if (reqFields.length >= 2) interfaces.set(im[1], reqFields);
    }
    if (interfaces.size === 0) continue;

    for (const fm of dtsAdded.matchAll(/export\s+function\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*:\s*([A-Za-z_]\w*)\s*;/g)) {
      const fnName = fm[1];
      const typeName = fm[2];
      const fields = interfaces.get(typeName);
      if (!fields) continue;
      const fnBody = extractJsExportedFunctionBody(combinedJs, fnName);
      if (!fnBody) continue;
      // Resolve the concrete return-object body: either `fnBody` itself constructs an object literal
      // `return { ... }`, or it delegates to a function defined in the modified JS sources whose body
      // constructs `return { ... }`. Never guess across unresolved external imports.
      let objectConstructingBody = /\breturn\s*\{/.test(fnBody) ? fnBody : null;
      if (!objectConstructingBody) {
        const helperCall = /\breturn\s+([A-Za-z_]\w*)\s*\(/.exec(fnBody);
        if (helperCall) {
          const hEsc = helperCall[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const hMatch = new RegExp(
            `(?:export\\s+)?function\\s+${hEsc}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]{0,2000}?)\\n\\}`,
          ).exec(combinedJs);
          if (hMatch && /\breturn\s*\{/.test(hMatch[1])) {
            objectConstructingBody = hMatch[1];
          }
        }
      }
      if (!objectConstructingBody) continue;

      const missingInFn = fields.filter((f) => !new RegExp(`\\b${f}\\b`).test(objectConstructingBody));
      const missingInTests = fields.filter(
        (f) => !new RegExp(`\\.${f}\\b`).test(combinedTests),
      );
      if (missingInFn.length >= 2 && missingInTests.length >= 1) {
        return {
          trigger: 'dts_vs_runtime_return_field_mismatch',
          files: [dts.path],
          bullet: `- [external-consumer-contract-audit:dts_vs_runtime_return_field_mismatch] ${dts.path} declares \`${fnName}(...): ${typeName}\` with required top-level fields \`${fields.join(', ')}\`, but runtime \`${fnName}\` omits \`${missingInFn.join(', ')}\` and tests do not assert them directly on \`${fnName}(...)\`. Align \`${fnName}\`'s runtime return shape with \`${dts.path}\` and \`<spec>\`, and test direct top-level field reads on \`${fnName}(...)\`.`,
        };
      }
    }
  }
  return null;
}

export function analyzeExternalConsumerContract({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = attachPatchContext(patchText, parseUnifiedPatch(patchText));
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceProdAndTestChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const findings = [];
  const subA = checkIdenticalSiblingEnvelope(prod, { cwd });
  if (subA) findings.push(subA);
  const subB = checkHelperProjectionMasking(tests);
  if (subB) findings.push(subB);
  const subC = checkDtsRuntimeFieldMismatch(prod, tests, { cwd });
  if (subC) findings.push(subC);
  const bullets = findings.map((f) => f.bullet);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    bullets,
    primaryBullet: bullets[0] ?? '',
    auditBlock:
      bullets.length > 0
        ? [
            '[external-consumer-contract-audit] Step-1 external-caller vs implementation public contract discrepancy:',
            ...bullets,
            'Before reviewing internals, compare an independent external caller (typed assignment + direct top-level field read per sibling public entry point derived solely from <spec>) against the exported runtime and declaration shapes.',
          ].join('\n')
        : '',
  };
}

export function formatExternalConsumerContractAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createExternalConsumerContractTracker() {
  let deliveries = 0;
  let clearedSinceLastDelivery = false;

  const observeCleanIfClear = (snapshot) => {
    if (deliveries === 1 && snapshot && !snapshot.triggered) {
      clearedSinceLastDelivery = true;
    }
  };

  const canDeliver = () => deliveries === 0 || (deliveries === 1 && clearedSinceLastDelivery);

  return {
    reset() {
      deliveries = 0;
      clearedSinceLastDelivery = false;
    },
    observeSnapshot(snapshot) {
      observeCleanIfClear(snapshot);
    },
    peekFirstGreenBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    peekRepairBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markRepairNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    getState() {
      return {
        greenNoteDelivered: deliveries > 0,
        deliveries,
        clearedSinceLastDelivery,
      };
    },
  };
}
