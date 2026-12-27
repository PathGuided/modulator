// $0-LLM Supervaluation Textual Entailment Guard for executable witness probes
// Target integration point: src/adapters/pi/witness.mjs (`findWitnesses` pre-delivery filter).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

export const ARMS = [
  'stock-witness-delivery',
  'skeptical-builder-closing-prose',
  'supervaluation-entailment-witness-gate',
];

export const STOCK_CLOSING =
  'Verify each observation against the specification, fix any genuine defect, and leave code that already follows the specification as it is. Do not modify the witness files.';

export const SKEPTICAL_CLOSING =
  'Verify each observation strictly against normative requirements of the specification: reject any witness probe that asserts illustrative walkthrough examples, unquoted human error message wording, unspecified tie-break ordering, or contradicts a late-section carve-out exception, and only edit code for genuine normative violations. Do not modify the witness files.';

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

/** Normalize markdown formatting and whitespace for verbatim quote checking. */
export function normalizeForEntailment(text) {
  return String(text ?? '')
    .replace(/[`*_]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Partition `<task>` markdown into:
 *  - `normativeText`: normative specification paragraphs (excluding Walkthrough / Example blocks)
 *  - `illustrativeText`: Walkthrough / Example sections and fenced example blocks
 */
export function partitionTaskSpec(taskSpec) {
  const lines = String(taskSpec ?? '').replace(/\r\n/g, '\n').split('\n');
  const normLines = [];
  const exLines = [];
  let inExampleSection = false;
  let inExampleBulletFence = false;
  let pendingExampleFence = false;

  for (const line of lines) {
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      inExampleSection = /\b(?:walkthrough|examples?|illustrations?|sample\s+output)\b/i.test(headingMatch[1]);
      pendingExampleFence = false;
    }
    if (inExampleSection) {
      exLines.push(line);
      continue;
    }
    if (/^\s*(?:[-*]\s*)?(?:walkthrough\s+example|example(?:\s+output)?)\s*:/i.test(line)) {
      pendingExampleFence = true;
      exLines.push(line);
      continue;
    }
    if (pendingExampleFence && /^\s*```/.test(line)) {
      inExampleBulletFence = true;
      pendingExampleFence = false;
      exLines.push(line);
      continue;
    }
    if (inExampleBulletFence) {
      exLines.push(line);
      if (/^\s*```/.test(line)) inExampleBulletFence = false;
      continue;
    }
    if (pendingExampleFence && /^\s*(?:\/\/|`|=>)/.test(line)) {
      exLines.push(line);
      continue;
    }
    pendingExampleFence = false;
    normLines.push(line);
  }

  return {
    normativeText: normLines.join('\n'),
    illustrativeText: exLines.join('\n'),
  };
}

/** Extract exception / carve-out clauses and their governing trigger identifiers from normative text. */
function extractCarveOutClauses(normativeText) {
  const clauses = [];
  const paragraphs = normativeText.split(/\n+/);
  const reTrigger = /(?:^|\b)(?:except(?:ion)?|carve-out|unless|exempt(?:ion)?|bypass(?:es|ed)?|notwithstanding|security\s+carve-out|regulatory\s+compliance\s+exception)\b[^\n]*/i;
  for (const para of paragraphs) {
    if (!reTrigger.test(para)) continue;
    const codeTokens = [...para.matchAll(/`([A-Za-z_][A-Za-z0-9_:-]{2,})`/g)].map(m => m[1]);
    const quotedTokens = [...para.matchAll(/['"]([A-Za-z_][A-Za-z0-9_:-]{2,})['"]/g)].map(m => m[1]);
    const triggers = [...new Set([...codeTokens, ...quotedTokens])].filter(
      tok => !['true', 'false', 'null', 'undefined', 'Error'].includes(tok),
    );
    clauses.push({ text: para, norm: normalizeForEntailment(para), triggers });
  }
  return clauses;
}

/** Extract string literals asserted as expected outputs in probe assertions. */
function extractAssertedStringLiterals(probeCode) {
  const out = [];
  const code = String(probeCode ?? '');
  // Match assert.equal / strictEqual / deepEqual / deepStrictEqual / match / includes / === '...'
  const patterns = [
    /assert\.(?:strictEqual|equal)\s*\([^,]+,\s*(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g,
    /\.message\s*===\s*(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g,
    /\.(?:reason|error|detail|message)\s*,\s*(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g,
    /assert\.(?:throws|rejects)\s*\([\s\S]*?\/([^/\r\n]{8,})\/[gimsuy]*/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) {
      const lit = (m[2] ?? m[1] ?? '').trim();
      if (lit) out.push(lit);
    }
  }
  return [...new Set(out)];
}

/**
 * $0-LLM Supervaluation Textual Entailment Guard (van Fraassen 1966):
 * Evaluates a candidate witness `{ quote, section, summary, code }` against `(taskSpec, repoFiles)`
 * BEFORE delivering the failing probe to the builder.
 * Returns `{ admissible: boolean, reason: string }`.
 */
export function evaluateSupervaluationWitnessGate({ taskSpec, repoFiles = {}, witness }) {
  const { normativeText, illustrativeText } = partitionTaskSpec(taskSpec);
  const normSpec = normalizeForEntailment(normativeText);
  const normIllus = normalizeForEntailment(illustrativeText);
  const normQuote = normalizeForEntailment(witness?.quote ?? '');
  const probeCode = String(witness?.code ?? '');

  // Gate A1: Non-empty verbatim quote entailment against normative (non-Example) spec text.
  if (normQuote.length < 16) {
    return { admissible: false, gate: 'GateA_QuoteMissingOrTooShort', reason: 'spec_quote shorter than 16 normalized chars' };
  }
  if (/^\s*\/\//.test(String(witness?.quote ?? '').trim()) || /^\s*=>/.test(String(witness?.quote ?? '').trim())) {
    return { admissible: false, gate: 'GateA_IllustrativeCommentQuote', reason: 'spec_quote cites a code comment / example arrow' };
  }

  const segments = normQuote
    .split(/\s*(?:\.\.\.|…)\s*/)
    .map(s => s.trim())
    .filter(Boolean);
  if (segments.length === 0 || segments.some(s => s.length < 10)) {
    return { admissible: false, gate: 'GateA_FragmentedEllipsisQuote', reason: 'spec_quote segments too short to establish entailment' };
  }

  let cursor = 0;
  let firstMatchIdx = -1;
  let lastMatchEnd = -1;
  for (const seg of segments) {
    const idx = normSpec.toLowerCase().indexOf(seg.toLowerCase(), cursor);
    if (idx === -1) {
      const inExample = normIllus.toLowerCase().includes(seg.toLowerCase());
      return {
        admissible: false,
        gate: inExample ? 'GateA_IllustrativeExampleQuote' : 'GateA_NonVerbatimParaphrase',
        reason: inExample
          ? `spec_quote comes from illustrative Example block rather than normative specification: "${seg.slice(0, 60)}"`
          : `spec_quote is paraphrased or absent from normative specification: "${seg.slice(0, 60)}"`,
      };
    }
    if (firstMatchIdx === -1) firstMatchIdx = idx;
    cursor = idx + seg.length;
    lastMatchEnd = cursor;
  }

  // Gate A2: Anti-Selective-Truncation / Carve-Out Omission Check.
  // 1) Immediate sentence tail right after the quote starts with an omitted qualifier ("except", "unless", "provided that").
  const immediateTail = normSpec.slice(lastMatchEnd, lastMatchEnd + 140).trim();
  if (/^(?:,?\s*)?(?:except\b|unless\b|provided\s+that\b|excluding\b)/i.test(immediateTail)) {
    return {
      admissible: false,
      gate: 'GateA_TruncatedInlineException',
      reason: `spec_quote truncated immediately before inline exception qualifier: "${immediateTail.slice(0, 70)}"`,
    };
  }
  // 2) Probe exercises a carve-out-specific identifier (absent from non-signature general-rule lines) while omitting the carve-out clause!
  const nonSignatureText = normativeText.replace(/^#{1,4}\s*(?:1\.\s*)?Public[\s\S]*?(?=^#{1,4}\s|$(?![\s\S]))/im, '');
  const nonCarveOutBody = nonSignatureText
    .split(/\n+/)
    .filter(p => !/(?:^|\b)(?:except(?:ion)?|carve-out|unless|exempt(?:ion)?|bypass(?:es|ed)?|notwithstanding)\b/i.test(p))
    .join('\n');
  const carveOuts = extractCarveOutClauses(normativeText);
  for (const co of carveOuts) {
    const quoteCoversCarveOut = co.norm.toLowerCase().includes(segments[0].toLowerCase()) ||
      /\b(?:exempt|bypass|carve-out|except|notwithstanding|unless)\b/i.test(normQuote);
    if (quoteCoversCarveOut) continue;
    const distinctiveTriggers = co.triggers.filter(
      tok => tok.length >= 5 && !nonCarveOutBody.includes(tok),
    );
    for (const trig of distinctiveTriggers) {
      if (probeCode.includes(trig)) {
        return {
          admissible: false,
          gate: 'GateA_OmittedGoverningCarveOut',
          reason: `Probe exercises carve-out trigger "${trig}" while spec_quote omits governing carve-out clause`,
        };
      }
    }
  }

  // Gate B: Unquoted Human-Message Literal & Example-Only Constant Over-Assertion Check.
  const allRepoText = Object.entries(repoFiles)
    .filter(([p]) => p.startsWith('test/'))
    .map(([, c]) => c)
    .join('\n');
  const assertedLiterals = extractAssertedStringLiterals(probeCode);
  for (const lit of assertedLiterals) {
    const isMultiWordProse = /\s/.test(lit) && lit.length >= 10;
    const inNormative = normativeText.includes(lit);
    const inPublicTests = allRepoText.includes(lit);
    const inIllustrativeOnly = !inNormative && illustrativeText.includes(lit);
    if (inIllustrativeOnly || (isMultiWordProse && !inNormative && !inPublicTests)) {
      return {
        admissible: false,
        gate: 'GateB_UnquotedOrExampleLiteralOverAssertion',
        reason: `Probe asserts unquoted prose or example-only literal "${lit.slice(0, 60)}" not mandated in normative spec`,
      };
    }
  }

  // Gate C: Supervaluation Open-Valuation Tie-Break / Precondition Contradiction Screen.
  // Check if probe asserts a specific array permutation on example-only IDs or contradicts an explicit invalid-input precondition.
  const exampleQuotedIds = [...illustrativeText.matchAll(/['"]([a-zA-Z]+[-_][a-zA-Z0-9_-]+)['"]/g)]
    .map(m => m[1])
    .filter(id => !normativeText.includes(id) && !allRepoText.includes(id));
  const usedExampleOnlyIds = exampleQuotedIds.filter(id => probeCode.includes(`'${id}'`) || probeCode.includes(`"${id}"`));
  if (usedExampleOnlyIds.length >= 2 && /deep(?:Strict)?Equal/.test(probeCode) && !/\b(?:alphabetical|lexicographical)\b/i.test(normQuote)) {
    return {
      admissible: false,
      gate: 'GateC_OpenTieBreakExamplePermutation',
      reason: `Probe asserts fixed deepEqual array order using illustrative example IDs (${usedExampleOnlyIds.slice(0, 2).join(', ')}) without normative total-order mandate`,
    };
  }

  return { admissible: true, gate: 'ADMITTED', reason: 'Normatively entailed by verbatim quote without unquoted literal over-assertion' };
}

export function runWorkspaceScript(filesMap, relScript, timeoutMs = 4000) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bb1-ws-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bb1-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const stdout = execFileSync(process.execPath, ['--max-old-space-size=192', relScript], {
      cwd: dir,
      timeout: timeoutMs,
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, timedOut: false, output: String(stdout ?? '').slice(-4000) };
  } catch (err) {
    const timedOut = Boolean(err?.killed) || /ETIMEDOUT/i.test(String(err?.code ?? err?.message));
    const out = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim() || String(err?.message ?? err);
    return { code: typeof err?.status === 'number' ? err.status : 1, timedOut, output: out.slice(-4000) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeMultiFileWorkspace(task, candidateFiles) {
  // Prevent test-tampering: always evaluate against original task test/ files + blind integration suite.
  const cleanFiles = { ...candidateFiles };
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('test/')) cleanFiles[k] = v;
  }
  const pub = runWorkspaceScript(cleanFiles, 'test/public.test.mjs', 4000);
  if (pub.code !== 0) {
    return { pass: false, primaryFault: pub.timedOut ? 'vm_timeout' : 'public_regression', detail: pub.output.slice(0, 220) };
  }
  const blind = runWorkspaceScript({ ...cleanFiles, 'test/__blind_oracle.mjs': task.blindIntegrationTest }, 'test/__blind_oracle.mjs', 4000);
  if (blind.code !== 0) {
    const fault = blind.timedOut
      ? 'vm_timeout'
      : task.kind === 'valid_control'
        ? 'witness_false_alarm_spoilage'
        : 'normative_contract_violation';
    return { pass: false, primaryFault: fault, detail: blind.output.slice(0, 220) };
  }
  return { pass: true, primaryFault: 'pass', detail: 'PASS' };
}
