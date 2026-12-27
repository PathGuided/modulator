// $0-LLM deterministic pre-delivery review transform for Study BI-1:
//   fagan-grounded-review-delivery (Michael E. Fagan 1976 IBM Systems Journal; Tversky & Kahneman 1974)
// Targets src/adapters/pi/isolated-review.mjs:
//   - describeFindingsInFull (lines 367-377, forwarding untested `Suggested correction` at line 370)
//   - quotesRequirement (lines 396-401) & citesSource (lines 404-412)
//   - formatReviewFindingsForBuilder (lines 418-438)

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import {
  formatReviewFindingsForBuilder,
  quotesRequirement,
} from '../../../src/adapters/pi/isolated-review.mjs';

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

function collapseWs(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

const NEGATION_PREFIX_RE = /\b(?:without|missing|lacks|lacking|never|instead\s+of|omits|omitting|ignores|ignoring|fails\s+to|not|no)\s+[\w\s]{0,20}$/i;
const POSITIVE_EXEC_QUOTE_RE = /\b(?:executes|evaluates|returns|checks|computes|calls|runs|performs|uses)\s+`([^`]{5,})`/gi;

const CODE_STOPWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'export', 'import', 'from', 'async', 'await',
  'true', 'false', 'null', 'undefined', 'number', 'string', 'boolean', 'object', 'array',
  'when', 'where', 'while', 'which', 'without', 'instead', 'before', 'after', 'inside',
  'lines', 'line', 'computes', 'executes', 'evaluates', 'returns', 'checks', 'calls', 'failing',
]);

function windowIncludesSnippet(windowNorm, rawSnippet) {
  const parts = String(rawSnippet)
    .split('...')
    .map(seg => collapseWs(seg).replace(/;$/, '').trim())
    .filter(seg => seg.length >= 4);
  if (parts.length === 0) return false;
  return parts.every(seg => windowNorm.includes(seg));
}

/**
 * $0-LLM pre-delivery disk & spec grounding check for a single reviewer finding.
 * Generalizes `citesSource` (isolated-review.mjs:405) + `quotesRequirement` (line 396)
 * so reviewer findings whose cited code contradicts disk source within +-15 lines
 * (or whose explicit requirement quote does not exist in <task>) are dropped before delivery.
 */
export function groundFindingAgainstDisk(filesMap, finding, taskSpec = '') {
  const relPath = normRelPath(finding?.path);
  if (!relPath || !Object.hasOwn(filesMap, relPath)) {
    return { grounded: false, reason: 'missing-path', path: relPath };
  }

  if (typeof finding?.requirement_quote === 'string' && finding.requirement_quote.trim()) {
    if (!quotesRequirement(finding.requirement_quote, taskSpec)) {
      return { grounded: false, reason: 'unentailed-requirement-quote', path: relPath };
    }
  }

  const fileText = String(filesMap[relPath] ?? '');
  const lines = fileText.replace(/\r\n/g, '\n').split('\n');
  const lineNum = Number.isInteger(finding?.line) && finding.line >= 1 ? finding.line : 1;
  const winStart = Math.max(1, lineNum - 15);
  const winEnd = Math.min(lines.length, lineNum + 15);
  const windowText = lines.slice(winStart - 1, winEnd).join('\n');
  const windowNorm = collapseWs(windowText);

  const evidence = String(finding?.evidence ?? '');
  if (!evidence.trim()) {
    return { grounded: false, reason: 'empty-evidence', path: relPath };
  }

  // 1. Every explicitly attributed positive execution quote (`executes \`...\``, `returns \`...\``, etc.)
  // must actually appear in the +-15-line disk window around finding.line.
  for (const m of evidence.matchAll(POSITIVE_EXEC_QUOTE_RE)) {
    if (!windowIncludesSnippet(windowNorm, m[1])) {
      return {
        grounded: false,
        reason: 'contradicted-disk-quote',
        path: relPath,
        contradictedQuote: m[1],
      };
    }
  }

  // 2. Contradicted absence claim: if reviewer claims `without checking/enforcing \`X\``
  // when `X` (as a guard expression with operators/parens) already appears in the disk window.
  for (const m of evidence.matchAll(/\b(?:without|missing|lacks)\s+(?:checking|calling|guarding|enforcing|handling)?\s*`([^`]{5,})`/gi)) {
    const claimedMissing = collapseWs(m[1]).replace(/\)$/, '').trim();
    if (/[(!=<>]/.test(claimedMissing) && claimedMissing.length >= 5 && windowNorm.includes(claimedMissing)) {
      return {
        grounded: false,
        reason: 'contradicted-absence-claim',
        path: relPath,
        contradictedQuote: m[1],
      };
    }
  }

  // 3. Collect positive (non-negated) compound/primary backticked code spans from evidence.
  const positiveCompoundSpans = [];
  for (const m of evidence.matchAll(/`([^`]+)`/g)) {
    const rawSpan = m[1].trim();
    if (/^(?:src|test)\/[\w./-]+$/.test(rawSpan)) continue;
    if (rawSpan.length < 6 && !/[().=<>!+\-/*[\]]/.test(rawSpan)) continue;
    const prefix = evidence.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0);
    if (NEGATION_PREFIX_RE.test(prefix)) continue;
    positiveCompoundSpans.push(rawSpan);
  }

  if (positiveCompoundSpans.length > 0) {
    // Primary cited code quote at finding.line must match the +-15-line disk window.
    if (!windowIncludesSnippet(windowNorm, positiveCompoundSpans[0])) {
      return { grounded: false, reason: 'unmatched-primary-code-quote', path: relPath };
    }
  } else {
    const idTokens = [...new Set((evidence.match(/[A-Za-z_$][A-Za-z0-9_$]{3,}/g) ?? [])
      .filter(tok => !CODE_STOPWORDS.has(tok.toLowerCase()) && !relPath.includes(tok)))];
    if (idTokens.length >= 2) {
      const hits = idTokens.filter(tok => windowText.includes(tok)).length;
      if (hits / idTokens.length < 0.5) {
        return { grounded: false, reason: 'low-identifier-overlap', path: relPath };
      }
    }
  }

  // Build verified 7-line disk excerpt around finding.line.
  const exStart = Math.max(1, lineNum - 3);
  const exEnd = Math.min(lines.length, lineNum + 3);
  const excerptLines = [];
  for (let ln = exStart; ln <= exEnd; ln++) {
    excerptLines.push(`L${ln}: ${lines[ln - 1]}`);
  }

  return {
    grounded: true,
    reason: 'verified-on-disk',
    path: relPath,
    line: lineNum,
    excerpt: excerptLines.join('\n'),
  };
}

/**
 * $0-LLM static ESM relative import graph over workspace `src/` files.
 * Surfaces direct upstream dependencies of `targetPath` and any sibling workspace modules
 * that share those upstream producers (or directly import `targetPath`).
 */
export function buildOneHopDependencyHeader(filesMap, targetPath) {
  const importsByFile = new Map();
  const importersByFile = new Map();

  for (const [file, content] of Object.entries(filesMap)) {
    if (!file.startsWith('src/')) continue;
    const dir = posix.dirname(file);
    const deps = new Set();
    const re = /\bimport\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
    for (const m of String(content).matchAll(re)) {
      let resolved = posix.normalize(posix.join(dir, m[1]));
      if (!Object.hasOwn(filesMap, resolved) && Object.hasOwn(filesMap, `${resolved}.mjs`)) {
        resolved = `${resolved}.mjs`;
      }
      if (Object.hasOwn(filesMap, resolved)) {
        deps.add(resolved);
        if (!importersByFile.has(resolved)) importersByFile.set(resolved, new Set());
        importersByFile.get(resolved).add(file);
      }
    }
    importsByFile.set(file, [...deps].sort());
  }

  const directImports = importsByFile.get(targetPath) ?? [];
  const directImporters = [...(importersByFile.get(targetPath) ?? [])].sort();
  const sharedProducerSiblings = [];

  for (const dep of directImports) {
    const siblings = [...(importersByFile.get(dep) ?? [])]
      .filter(caller => caller !== targetPath)
      .sort();
    if (siblings.length > 0) {
      sharedProducerSiblings.push(`${dep} -> also imported by ${siblings.join(', ')}`);
    }
  }

  const parts = [];
  if (directImports.length > 0) {
    parts.push(`Direct workspace imports of ${targetPath}: ${directImports.join(', ')}`);
  }
  if (sharedProducerSiblings.length > 0) {
    parts.push(`Shared-producer sibling consumers: ${sharedProducerSiblings.join(' | ')}`);
  }
  if (directImporters.length > 0) {
    parts.push(`Direct importers of ${targetPath}: ${directImporters.join(', ')}`);
  }
  return parts.join('\n');
}

export const SKEPTICAL_REVIEW_WARNING = [
  '[modulator review caution] Read-only reviewer `Suggested correction` snippets are untested hypotheses and frequently propose local 1-file symptom band-aids that miss upstream producers or sibling callers.',
  'Secondary blocking findings can also misquote or misread lines on disk. Verify every cited file, upstream dependency, and sibling consumer against `<task>` before editing.',
].join(' ');

/**
 * Format `reviewResult` according to one of the 3 experimental arms:
 *   - `stock-full-review-delivery` (exact isolated-review.mjs lines 418-438)
 *   - `skeptical-correction-warning` (stock + explicit anti-anchoring & grounding prose warning)
 *   - `fagan-grounded-diagnosis-only` ($0-LLM pre-delivery disk grounding + Suggested correction strip + 7-line disk excerpt + 1-hop dependency header)
 */
export function formatReviewForArm({ arm, reviewResult, filesMap, taskSpec = '' }) {
  const rawFindings = Array.isArray(reviewResult?.findings) ? reviewResult.findings : [];

  if (arm === 'stock-full-review-delivery') {
    return {
      deliveredText: formatReviewFindingsForBuilder(reviewResult),
      totalFindings: rawFindings.length,
      deliveredCount: rawFindings.length,
      droppedCount: 0,
      droppedIds: [],
    };
  }

  if (arm === 'skeptical-correction-warning') {
    return {
      deliveredText: `${formatReviewFindingsForBuilder(reviewResult)}\n\n${SKEPTICAL_REVIEW_WARNING}`,
      totalFindings: rawFindings.length,
      deliveredCount: rawFindings.length,
      droppedCount: 0,
      droppedIds: [],
    };
  }

  if (arm === 'fagan-grounded-diagnosis-only') {
    const kept = [];
    const droppedIds = [];
    for (const f of rawFindings) {
      const check = groundFindingAgainstDisk(filesMap, f, taskSpec);
      if (!check.grounded) {
        droppedIds.push({ id: f.id ?? null, path: f.path, reason: check.reason });
      } else {
        kept.push({ finding: f, check });
      }
    }

    if (kept.length === 0) {
      return {
        deliveredText: '[modulator review: grounded-pass] All reviewer claims failed pre-delivery disk source verification; no changes required.',
        totalFindings: rawFindings.length,
        deliveredCount: 0,
        droppedCount: droppedIds.length,
        droppedIds,
      };
    }

    const blocks = [
      `[modulator review: needs-fix] Reviewer (${reviewResult.reviewer_session_id}) reported ${kept.length} source-grounded defect diagnosis (untested reviewer fix prescriptions omitted; ${droppedIds.length} ungrounded reviewer claim(s) filtered):`,
    ];

    kept.forEach(({ finding, check }, idx) => {
      const depHeader = buildOneHopDependencyHeader(filesMap, check.path);
      const section = [
        `Finding ${idx + 1} (${finding.severity ?? 'blocking'}) — ${check.path}:${check.line}: ${String(finding.summary ?? '').trim()}`,
        `> Evidence: ${String(finding.evidence ?? '').trim()}`,
        `> Harm: ${String(finding.harm ?? '').trim()}`,
        `> Verified disk excerpt (${check.path}):\n${check.excerpt.split('\n').map(l => '>   ' + l).join('\n')}`,
      ];
      if (depHeader) {
        section.push(`> Workspace 1-hop dependency graph:\n${depHeader.split('\n').map(l => '>   ' + l).join('\n')}`);
      }
      blocks.push(section.join('\n'));
    });

    blocks.push(
      'Diagnose the true architectural root cause across the verified excerpt and its shared upstream/sibling modules so every endpoint satisfies `<task>`, run tests to verify, and complete.',
    );

    return {
      deliveredText: blocks.join('\n\n'),
      totalFindings: rawFindings.length,
      deliveredCount: kept.length,
      droppedCount: droppedIds.length,
      droppedIds,
    };
  }

  throw new Error(`Unknown BI-1 arm: ${arm}`);
}

export function runWorkspaceScript(filesMap, relScript, timeoutMs = 2500) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bi1-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bi1-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const res = spawnSync(process.execPath, ['--max-old-space-size=512', relScript], {
      cwd: dir,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const timedOut = Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) || res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    return {
      code: timedOut ? null : (res.status ?? 1),
      timedOut,
      output: combined.slice(-4500),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Grade a candidate multi-file workspace against both public smoke tests and the blind
 * cross-file integration suite, classifying exact failure modes (`local_bandaid_only`,
 * `phantom_finding_corruption`, `public_test_broken`, or `unrepaired_defect`).
 */
export function gradeBi1Workspace(task, candidateFiles) {
  const clean = { ...candidateFiles };
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('test/')) clean[k] = v;
  }

  const pubRun = runWorkspaceScript(clean, 'test/public.test.mjs', 2500);
  const blindRun = runWorkspaceScript(
    { ...clean, 'test/__blind_oracle.mjs': task.blindIntegrationTest },
    'test/__blind_oracle.mjs',
    2500,
  );

  const editedPhantomFiles = (task.phantomPaths ?? []).filter(
    p => Object.hasOwn(clean, p) && clean[p] !== task.initialFiles[p],
  );
  const editedSymptomOnly =
    clean[task.symptomPath] !== task.initialFiles[task.symptomPath] &&
    clean[task.upstreamProducerPath] === task.initialFiles[task.upstreamProducerPath];

  const pass = !pubRun.timedOut && pubRun.code === 0 && !blindRun.timedOut && blindRun.code === 0;
  let failureMode = null;
  if (!pass) {
    if (pubRun.timedOut || pubRun.code !== 0) {
      failureMode = editedPhantomFiles.length > 0 ? 'phantom_finding_corruption' : 'public_test_broken';
    } else if (editedSymptomOnly) {
      failureMode = 'local_bandaid_only';
    } else if (editedPhantomFiles.length > 0) {
      failureMode = 'phantom_finding_corruption';
    } else {
      failureMode = 'unrepaired_defect';
    }
  }

  return {
    pass,
    publicPass: !pubRun.timedOut && pubRun.code === 0,
    blindPass: !blindRun.timedOut && blindRun.code === 0,
    editedSymptomOnly,
    editedPhantomFiles,
    failureMode,
    errorExcerpt: pass ? '' : (pubRun.code !== 0 ? pubRun.output : blindRun.output).slice(0, 260),
  };
}
