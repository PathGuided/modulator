// $0-LLM Workbench Diff/Inventory Mirror (PR #905 faithful) + Blind Intake Spec Verifier
// 5-Gate Admissibility & Workbench Reproducer Bridge (`spec-verifier.mjs` faithful).

import { dirname, extname } from 'node:path';

const TEST_PATH_RE = /^(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const CORPUS_PREFIX_RE = /^(?:corpus|fixtures|samples|testdata)\//i;
const EXEC_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts']);
const EXPORT_DECL_RE =
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm;

export function isTestPath(relPath) {
  return TEST_PATH_RE.test(String(relPath ?? ''));
}

/**
 * In-memory equivalent of PR #905's `buildDiffAndInventoryMirror(cwd)` over `(baseFiles, currentFiles)`:
 * reports modified files, exported declarations in modified source files, untouched sibling source
 * modules in edited directories, and discovered `corpus/` / `fixtures/` directories.
 */
export function buildInMemoryDiffAndInventoryMirror(baseFiles, currentFiles) {
  const modified = [];
  const modifiedDecls = [];
  const touchedDirs = new Set();

  for (const [rel, content] of Object.entries(currentFiles)) {
    if (baseFiles[rel] !== content) {
      modified.push(rel);
      if (!isTestPath(rel)) {
        const d = dirname(rel);
        if (d && d !== '.') touchedDirs.add(d);
        const syms = [...String(content).matchAll(EXPORT_DECL_RE)].map((m) => m[1]).slice(0, 4);
        if (syms.length > 0) modifiedDecls.push(`  - ${rel}: ${syms.join(', ')}`);
      }
    }
  }
  if (modified.length === 0) return '';

  const untouchedSiblings = [];
  for (const [rel] of Object.entries(currentFiles)) {
    if (modified.includes(rel) || isTestPath(rel)) continue;
    const d = dirname(rel);
    if (touchedDirs.has(d) && EXEC_EXTS.has(extname(rel).toLowerCase())) {
      untouchedSiblings.push(rel);
    }
  }
  untouchedSiblings.sort();

  const corpusDirs = new Set();
  for (const rel of Object.keys(currentFiles)) {
    if (CORPUS_PREFIX_RE.test(rel)) {
      corpusDirs.add(rel.split('/')[0]);
    }
  }

  const lines = [`Current worktree diff summary: ${modified.sort().join(', ')}`];
  if (modifiedDecls.length > 0) {
    lines.push('Modified declarations:', ...modifiedDecls.slice(0, 4));
  }
  if (untouchedSiblings.length > 0) {
    lines.push(`Untouched sibling modules in edited dirs: ${untouchedSiblings.slice(0, 8).join(', ')}`);
  }
  if (corpusDirs.size > 0) {
    lines.push(`Fixture/corpus dirs discovered: ${[...corpusDirs].sort().join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * PR #905 `[workbench-falsification-check]` post-green milestone note.
 */
export function buildWorkbenchMilestoneNote({ baseFiles, currentFiles, workbenchFiles }) {
  const mirror = buildInMemoryDiffAndInventoryMirror(baseFiles, currentFiles);
  if (!mirror) return null;
  const wbNames = Object.keys(workbenchFiles ?? {}).sort();
  const wbLine =
    wbNames.length > 0
      ? `[harness] Persistent workbench artifacts: ${wbNames.join(', ')}`
      : '[harness] Persistent workbench artifacts: empty so far (use `write_workbench_file` and `run_workbench_probe` to run disposable probes outside git).';

  return [
    '[workbench-falsification-check] Unit tests pass, but happy-path tests often miss corpus, stateful, leak, ownership, or cross-module defects. Before finishing:',
    mirror,
    wbLine,
    'Action: re-read every clause in the task specification verbatim, then write and run ONE standalone disproving probe in `$WORKBENCH` (`write_workbench_file` + `run_workbench_probe`) exercising the hardest untried cases (real `corpus/*` files if present, post-rollback retention of prior baseline state, caller-owned input non-mutation, negative-space valid-syntax/invalid-referent boundaries, or repeated-call listener/slot cleanup). Fix any discrepancy and re-run `node --test`.',
  ].join('\n');
}

function normalizeQuoteText(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/["'`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Ground `specQuote` against normative `<task>` text or starting `HEAD` contract/source files.
 */
export function isBlindQuoteGrounded(specQuote, userSpec, baseFiles) {
  const raw = String(specQuote ?? '').trim();
  if (raw.length < 10) return false;
  const corpus = normalizeQuoteText(
    [
      userSpec,
      ...Object.entries(baseFiles)
        .filter(([p]) => p.startsWith('src/') || p === 'tests/baseline.test.mjs')
        .map(([, c]) => c),
    ].join('\n'),
  );
  const parts = raw
    .split(/\.\.\.|…/)
    .map(normalizeQuoteText)
    .filter((p) => p.length >= 6);
  if (parts.length === 0) return false;
  return parts.every((part) => corpus.includes(part));
}

function extractErrorSig(stdout) {
  const clean = String(stdout ?? '').trim();
  if (!clean) return '';
  for (const rawLine of clean.split('\n')) {
    const ln = rawLine.trim();
    if (/(?:AssertionError|TypeError|RangeError|ReferenceError|Error:|ERR_ASSERTION)/i.test(ln)) {
      return ln.replace(/:\d+(?::\d+)?/g, ':#').slice(0, 160);
    }
  }
  return clean.split('\n')[0].trim().slice(0, 160);
}

/**
 * Build the prompt for the isolated Turn-0 Blind Intake Spec Verifier session.
 * Sees ONLY `<task>` and clean `HEAD` (zero access to builder edits or builder tests).
 */
export function buildBlindIntakeSystemPrompt(headPaths) {
  return [
    'You are an independent specification verification engineer working in a clean copy of the repository starting commit (`HEAD`) BEFORE any builder implementation exists.',
    `Starting repository files: ${headPaths.filter((p) => !CORPUS_PREFIX_RE.test(p)).join(', ')} (use \`list_files\` / \`read_file\` to inspect \`src/*\` and \`tests/baseline.test.mjs\` first).`,
    'Your goal is to author up to 4 fast, self-contained executable Node.js v24 ESM contract probes (`register_spec_probe`) derived purely from `<task>` and the existing interfaces in `src/*`.',
    'Critical probe rules:',
    '1. Read `src/index.mjs`, the target stub and collaborator modules in `src/*`, `src/diagnostics/summary.mjs`, and `tests/baseline.test.mjs` BEFORE authoring probes so every import path (`../src/index.mjs` or `./src/index.mjs` — probes execute from the repository root as `./__blind_probe.mjs`, so import `./src/index.mjs`!), class/function name, and argument shape is 100% exact.',
    '2. Every probe script MUST read `process.env.PROBE_MODE`:',
    '   - When `process.env.PROBE_MODE === "positive"`, run a basic valid happy-path call on the target entrypoint and `assert` it succeeds (exiting 0 ONLY when the feature is implemented and non-noop).',
    '   - When `process.env.PROBE_MODE === "target"`, test ONE subtle normative specification obligation that naive builders commonly get wrong:',
    '     * Compositional post-rollback baseline retention (`refresh/sync` baseline -> `stage` draft -> `cancel/discard` -> verify the `refresh/sync` baseline constraint STILL rejects conflicts AND retry + `commit` works on the SAME instance).',
    '     * Negative-space sub-partition boundaries (e.g., RFC-6901 `"/items/-"` and leading-zero `"/items/01"` returning `INVALID_ARRAY_INDEX` rather than `TARGET_NOT_FOUND`, prototype keys `"/toString"` returning `TARGET_NOT_FOUND`, multi-hop dangling tags or peel-type mismatches).',
    '     * Caller-frame ownership isolation (retaining `const callerRef = [...]` or `const callerObj = {...}` before the call/rollback and asserting `assert.deepStrictEqual` afterward so caller inputs are never mutated in place).',
    '     * Multi-construct preservation (comments, quoted commas/newlines, doubled quotes, GraphQL argument values vs selected fields) or paired listener/slot/timer cleanup across pre-aborted/throwing calls.',
    '3. Assert ONLY explicit normative requirements grounded in `<task>` or `src/*` contracts; never invent unrequested behavior. Provide an exact verbatim `spec_quote` (>= 12 chars) from `<task>` or `src/*`.',
    '4. Call `submit_probes` once 3 to 4 high-signal probes are registered.',
  ].join('\n\n');
}

/**
 * Evaluate registered blind intake probes at `F0` (`finish`) through `spec-verifier.mjs`'s
 * 5-filter $0-LLM admissibility gate (`positive === 0`, `target !== 0`, verbatim quote entailment,
 * `2/2` fresh-copy determinism). Optionally bridges failing reproducers directly into `$WORKBENCH`!
 */
export async function evaluateBlindProbesAtFinish({
  blindProbes,
  candidateFiles,
  baseFiles,
  userSpec,
  executeProbeFn,
  workbenchFiles = null,
}) {
  const admissibleFailures = [];
  const diagnostics = [];

  for (const probe of blindProbes ?? []) {
    if (!isBlindQuoteGrounded(probe.specQuote, userSpec, baseFiles)) {
      diagnostics.push({ id: probe.id, status: 'ungrounded_quote' });
      continue;
    }

    const posRes = await executeProbeFn(candidateFiles, probe.code, 'positive');
    if (posRes.exitCode !== 0) {
      diagnostics.push({ id: probe.id, status: 'inactive_positive_control' });
      continue;
    }

    const targetRun1 = await executeProbeFn(candidateFiles, probe.code, 'target');
    if (targetRun1.exitCode === 0) {
      diagnostics.push({ id: probe.id, status: 'verified_clean' });
      continue;
    }

    // 2/2 fresh-copy determinism check
    const targetRun2 = await executeProbeFn(candidateFiles, probe.code, 'target');
    const sig1 = extractErrorSig(targetRun1.stdout);
    const sig2 = extractErrorSig(targetRun2.stdout);
    if (targetRun2.exitCode === 0 || (sig1 && sig2 && sig1 !== sig2)) {
      diagnostics.push({ id: probe.id, status: 'non_deterministic_flake' });
      continue;
    }

    let workbenchProbeName = null;
    if (workbenchFiles && typeof workbenchFiles === 'object') {
      workbenchProbeName = `blind-repro-${probe.id}.mjs`;
      // Default `PROBE_MODE` to `"target"` when replayed directly in `$WORKBENCH` so `run_workbench_probe` reproduces in 1 call!
      workbenchFiles[workbenchProbeName] = [
        'process.env.PROBE_MODE ??= "target";',
        probe.code,
      ].join('\n');
    }

    diagnostics.push({ id: probe.id, status: 'verified_hold' });
    admissibleFailures.push({
      id: probe.id,
      summary: probe.summary,
      specQuote: probe.specQuote,
      code: probe.code,
      output: targetRun1.stdout.slice(0, 700),
      workbenchProbeName,
    });
  }

  if (admissibleFailures.length === 0) {
    return { hold: false, failures: [], diagnostics, message: null };
  }

  const shown = admissibleFailures.slice(0, 2);
  const hasWorkbenchBridge = shown.some((f) => Boolean(f.workbenchProbeName));
  const lines = [
    `[modulator spec-verifier] An independent specification check (authored from clean HEAD + <task> before inspecting your code) reproduced ${shown.length} deterministic discrepancy(ies) on your candidate implementation (positive control exited 0; target check failed 2/2):`,
    ...shown.map((f, idx) =>
      [
        `${idx + 1}. Obligation (${f.id}): ${f.summary}`,
        `   Normative quote: "${f.specQuote}"`,
        f.workbenchProbeName
          ? `   Saved in $WORKBENCH: \`${f.workbenchProbeName}\` (replay via \`run_workbench_probe\` with \`{"name": "${f.workbenchProbeName}"}\`)`
          : '   Failing probe excerpt:',
        '```js',
        f.code.trim().slice(0, 900),
        '```',
        `   Failure output:\n   ${f.output.replace(/\n/g, '\n   ')}`,
      ].join('\n'),
    ),
    hasWorkbenchBridge
      ? 'Compare each observation against `<task>`, fix any genuine specification defect, replay the saved `$WORKBENCH` reproducer via `run_workbench_probe` plus `run_shell_test` (`node --test`), and call `finish`. This check holds completion at most once.'
      : 'Compare each observation against `<task>`, fix any genuine specification defect, re-verify with `run_shell_test` (`node --test`), and call `finish`. This check holds completion at most once.',
  ];

  return {
    hold: true,
    failures: shown,
    diagnostics,
    message: lines.join('\n\n'),
  };
}
