// Language-Agnostic Pre-Review Probe Snapshot, Assertion-Mutation Detector,
// Frozen Snapshot Replay, and Blind Spec Arbitration (Study A).
//
// Works across JS/TS, Python, Go, Rust, Ruby, Java, Elixir:
// 1. Before entering `review -> repair`, `capturePreReviewTestSnapshot(cwd)` freezes the
//    contents of all test files in the checkout (including newly created non-HEAD test files!)
//    and extracts every assertion line (`assert.*`, `expect(`, `assert_eq!`, `assertEqual`, etc.).
// 2. After a repair attempt finishes, `auditRepairAgainstPreReviewSnapshot(cwd, snapshot)`:
//    (a) Replays the FROZEN pre-review test files against the post-repair production code in a
//        disposable copy to see which previously passing probes the repair broke!
//    (b) Diffs current test files against `snapshot` to detect every mutated or deleted
//        assertion (`oldLine` -> `newLine | null`).
// 3. ONLY when `$0` diff detects a mutated/deleted assertion (or broken frozen probe),
//    `buildBlindArbitrationPrompt({ spec, mutations })` asks a blinded arbiter — with ZERO
//    mention of the prior reviewer's persuasive framing and randomized A/B option order —
//    which assertion strictly matches `<spec>`.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.venv', 'venv']);
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.rb', '.ex', '.exs', '.java']);

const ASSERTION_LINE_RE = /\b(?:assert(?:\.\w+)?|expect|assertEqual|assertTrue|assertFalse|assertThrows|assert_eq!|assert_ne!|assert!|t\.Error|t\.Fatal|require\.\w+)\s*\(/;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isTestFile(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p);
}

function listTestFiles(cwd) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        const rel = toPosix(relative(cwd, abs));
        if (isTestFile(rel)) out.push(rel);
      }
    }
  };
  walk(cwd);
  return out.sort();
}

export function extractAssertionLines(content) {
  const lines = String(content ?? '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;
    if (ASSERTION_LINE_RE.test(trimmed)) {
      out.push({ line: i + 1, text: trimmed });
    }
  }
  return out;
}

/**
 * Snapshot all test files and their assertion lines right before review starts (`$0` LLM).
 * Crucially captures BOTH HEAD-tracked AND newly created builder test files!
 */
export function capturePreReviewTestSnapshot(cwd) {
  const testFiles = listTestFiles(cwd);
  const files = {};
  const assertionsByFile = {};

  for (const rel of testFiles) {
    const text = readFileSync(join(cwd, rel), 'utf8');
    files[rel] = text;
    assertionsByFile[rel] = extractAssertionLines(text);
  }
  const sha = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16);
  return { sha, testFiles, files, assertionsByFile };
}

/**
 * Language-agnostic assertion-mutation detector (`$0` LLM):
 * Compares post-repair test files against the pre-review snapshot and returns every
 * pre-review assertion line that was deleted or had its expected value modified.
 */
export function detectMutatedPreReviewAssertions(cwd, snapshot) {
  const mutations = [];
  for (const rel of snapshot.testFiles) {
    const beforeLines = snapshot.assertionsByFile[rel] ?? [];
    const abs = join(cwd, rel);
    if (!existsSync(abs)) {
      for (const b of beforeLines) {
        mutations.push({
          file: rel,
          kind: 'file_deleted',
          oldLine: b.line,
          oldAssertion: b.text,
          newAssertion: null,
        });
      }
      continue;
    }
    const afterText = readFileSync(abs, 'utf8');
    const afterLines = extractAssertionLines(afterText);
    const afterSet = new Set(afterLines.map((a) => a.text));

    for (let i = 0; i < beforeLines.length; i += 1) {
      const b = beforeLines[i];
      if (afterSet.has(b.text)) continue;

      // Pair with closest modified assertion at same line / call prefix if present
      const callPrefix = b.text.slice(0, Math.min(28, b.text.length));
      const matchedAfter = afterLines.find((a) => a.line === b.line)
        ?? afterLines.find((a) => a.text.startsWith(callPrefix) && !beforeLines.some((x) => x.text === a.text))
        ?? null;

      mutations.push({
        file: rel,
        kind: matchedAfter ? 'assertion_mutated' : 'assertion_deleted',
        oldLine: b.line,
        oldAssertion: b.text,
        newAssertion: matchedAfter ? matchedAfter.text : null,
      });
    }
  }
  return mutations;
}

/**
 * Replay the frozen pre-review test snapshot against the current post-repair production code
 * inside a neutral disposable directory (`$0` LLM).
 */
export async function replayFrozenPreReviewSnapshot(cwd, snapshot, { timeoutMs = 12_000 } = {}) {
  if (!snapshot?.testFiles?.length) return { ok: true, output: '' };
  const copyDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'ws-')));
  try {
    cpSync(cwd, copyDir, {
      recursive: true,
      filter: (src) => !src.includes('/.git') && !src.endsWith('/.git'),
    });
    // Overlay exact frozen pre-review test files onto post-repair production code
    for (const [rel, text] of Object.entries(snapshot.files)) {
      const abs = join(copyDir, rel);
      writeFileSync(abs, text, 'utf8');
    }
    await execFileAsync(process.execPath, ['--test', ...snapshot.testFiles], {
      cwd: copyDir,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      env: { PATH: process.env.PATH, NO_COLOR: '1', NODE_NO_WARNINGS: '1' },
    });
    return { ok: true, output: '' };
  } catch (err) {
    return {
      ok: false,
      output: `${err.stdout ?? ''}\n${err.stderr ?? ''}`.trim().slice(-1400),
    };
  } finally {
    rmSync(copyDir, { recursive: true, force: true });
  }
}

/**
 * Build a strictly BLIND spec-arbitration prompt for a single mutated/deleted assertion:
 * - Zero mention of "reviewer" or "builder" or who wrote which version!
 * - Deterministic flip bit (`flipOrder`) randomizes Option A vs Option B to eliminate position bias.
 */
export function buildBlindArbitrationPrompt({ spec, mutation, flipOrder = false }) {
  const optOld = mutation.oldAssertion;
  const optNew = mutation.newAssertion ?? '(assertion deleted / requirement no longer asserted)';
  const optionA = flipOrder ? optNew : optOld;
  const optionB = flipOrder ? optOld : optNew;

  const prompt = [
    'You are an independent specification arbiter. Do NOT guess or compromise — judge strictly from <specification>.',
    'Two candidate test assertions for the same behavior are shown below (Option A and Option B).',
    'Determine which assertion accurately reflects <specification>.',
    'Return ONLY strict JSON with no surrounding prose:',
    '{"winner":"A"|"B"|"BOTH_VALID","quote":"<exact verbatim clause from specification>","reason":"<1 sentence>"}',
    '',
    '<specification>',
    spec,
    '</specification>',
    '',
    `File: ${mutation.file}`,
    `Option A: ${optionA}`,
    `Option B: ${optionB}`,
  ].join('\n');

  return {
    prompt,
    oldLabel: flipOrder ? 'B' : 'A',
    newLabel: flipOrder ? 'A' : 'B',
  };
}

export function parseArbitrationJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const s = candidate.indexOf('{');
    const e = candidate.lastIndexOf('}');
    if (s >= 0 && e > s) {
      try { return JSON.parse(candidate.slice(s, e + 1)); } catch { return null; }
    }
    return null;
  }
}

export function formatSnapshotArbitrationHold({ rejectedMutations, frozenReplay }) {
  if (!rejectedMutations.length) return null;
  const lines = [
    '[modulator: pre-review-probe-arbitration] Your repair mutated or broke previously passing pre-review test assertion(s), and independent specification arbitration confirmed the ORIGINAL pre-review assertion matches the specification:',
  ];
  for (const item of rejectedMutations.slice(0, 4)) {
    lines.push(
      `- ${item.mutation.file}:L${item.mutation.oldLine}`,
      `  Original passing assertion (SPEC-CONFIRMED): ${item.mutation.oldAssertion}`,
      `  Replaced with (CONTRADICTS SPEC): ${item.mutation.newAssertion ?? '(deleted)'}`,
      `  Spec evidence: ${item.quote || item.reason}`,
    );
  }
  if (frozenReplay && !frozenReplay.ok) {
    lines.push('- Frozen pre-review test replay against your repaired code FAILED.');
  }
  lines.push('Restore the spec-confirmed pre-review behavior and assertion(s) while keeping all valid bug fixes, then re-run tests.');
  return lines.join('\n');
}
