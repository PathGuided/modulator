// Opt-in Spec-First Executable Finish Verifier (`spec_verifier` in user config or `--modulator-spec-verifier`).
//
// Intake authors probes from the starting commit and task during Turn 0. Finish authors
// probes from the task and a disposable copy of the candidate, including uncommitted edits.
// Before holding completion, check the quoted requirement, compare with the starting commit,
// confirm the feature is active and reproduce the failure on two fresh candidate copies.
// Group the selected findings into one hold. The builder's profile limits the number shown.
// After the single repair pass, replays `(run_cmd, positive_control_cmd, withheld_cmd, passingAtF0)`
// once to classify `repaired_general`, `repaired_overfit`, `masked_inactive`, `unresolved_target`,
// or `spoiled_f0_passing` without trapping the builder in multi-round churn.

import { realpathSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveBehavioralProfile } from '../../config/family-policy.mjs';
import { isWitnessReference } from '../../config/user-config.mjs';
import { SECOND_LOOK_MAX_CHARS } from '../../harness/second-look.mjs';
import { limitTo } from './deadline.mjs';
import { clipText, resolveExternalBaseDir } from './isolated-review.mjs';
import { extraCheckModel, hasChange, parseControlSafeModelJson, splitThinking } from './spawn-review.mjs';
import { computeUnreadCoverage, readBoundedCheckoutText } from './unread-coherence.mjs';
import {
  collectWitnessCheckoutJsFiles,
  copyCleanBaseProject,
  copyProject,
  extractFailingProbeWindow,
  failureOutput,
  freezeProbe,
  oneLine,
  resolveProbeCheckoutCone,
  runProbe,
  searchInSession,
} from './witness.mjs';

export const SPEC_VERIFIER_MARK = '[modulator spec-verifier]';
export const GENERIC_RECHECK_MARK = '[modulator finish-recheck]';
export const VERIFIER_MODES = new Set(['finish', 'intake', 'generic-recheck']);
export const SPEC_VERIFIER_AUTHOR_TIMEOUT_MS = null;
export const SPEC_VERIFIER_PROBE_TIMEOUT_MS = 45_000;
export const MAX_SPEC_OBLIGATIONS = 6;

export const GENERIC_RECHECK_PROMPT = [
  `${GENERIC_RECHECK_MARK} Before finalizing this build, take one focused verification pass against the task specification:`,
  '1. Re-read the specification requirements and check boundary conditions, option interactions, error paths, and untouched existing behaviors.',
  '2. Run a targeted check if any requirement was only partially verified, repair any genuine specification defect, and leave compliant code unchanged.',
  '3. Submit completion again once verified. This recheck holds at most once.',
].join('\n\n');

const RE_CARVEOUT_TOKEN = /\b(?:except|unless|provided\s+that|only\s+(?:when|if)|however,\s+when)\b/i;

/**
 * Normalize opt-in verifier configuration (`{ mode, model }` or mode string).
 * Default is `null` (disabled, zero runtime overhead).
 */
export function resolveSpecVerifierConfig(config = null) {
  if (!config) return null;
  const rawMode = typeof config === 'string'
    ? config.trim().toLowerCase()
    : String(config.mode ?? config.specVerifier ?? '').trim().toLowerCase();
  if (!rawMode || rawMode === 'off' || rawMode === 'none') return null;
  if (!VERIFIER_MODES.has(rawMode)) {
    throw new Error(
      `Invalid spec_verifier "${rawMode}". Expected one of: ${[...VERIFIER_MODES].join(', ')}.`,
    );
  }
  const rawModel = typeof config === 'object'
    ? String(config.model ?? config.modelReference ?? config.specVerifierModel ?? '').trim()
    : '';
  if (rawModel && !isWitnessReference(rawModel)) {
    throw new Error(
      `Invalid spec_verifier_model "${rawModel}". Expected provider/model[:thinking] or self[:thinking].`,
    );
  }
  return { mode: rawMode, modelReference: rawModel || 'self' };
}

function normalizeForEntailment(text) {
  return String(text ?? '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])\s+/gm, ' ')
    .toLowerCase()
    .replace(/[—–]+/g, '-')
    .replace(/["'“”‘’`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function partitionSpecSections(specText) {
  const lines = String(specText ?? '').split(/\r?\n/);
  const normative = [];
  const illustrative = [];
  let inExampleHeading = false;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      (inExampleHeading ? illustrative : normative).push(line);
      continue;
    }
    if (!inFence && /^#{1,4}\s+/.test(line)) {
      inExampleHeading = /^#{1,4}\s+(?:walkthrough|illustrative\s+example|usage\s+example|sample\s+output)\b/i.test(line);
    }
    (inExampleHeading ? illustrative : normative).push(line);
  }
  return {
    normativeText: normative.join('\n'),
    illustrativeText: illustrative.join('\n'),
  };
}

/**
 * Audit whether an obligation's `spec_quote` is grounded in a normative `<task>` section,
 * abstain on ungrounded or inferred boundaries, and attach any adjacent trailing carve-out
 * (`except` / `unless` / `only when`) verbatim instead of silently suppressing valid exception probes.
 */
export function auditSpecObligationQuote({
  specText,
  quote,
  contractCertainty = 'explicit',
  checkKind = 'new_or_invariant',
  headEnforced = false,
}) {
  if (contractCertainty === 'inferred' && !(checkKind === 'legacy_preservation' && headEnforced)) {
    return {
      admissible: false,
      status: 'DISPUTED_BOUNDARY',
      reason: 'Inferred boundary without explicit requirement or HEAD precedent.',
    };
  }
  const { normativeText, illustrativeText } = partitionSpecSections(specText);
  const normSpec = normalizeForEntailment(normativeText);
  const illusSpec = normalizeForEntailment(illustrativeText);

  const rawQuote = String(quote ?? '').trim();
  if (rawQuote.length < 10) {
    return { admissible: false, status: 'UNGROUNDED_QUOTE', reason: 'Missing or too-short normative quote.' };
  }
  const parts = rawQuote
    .split(/\.\.\.|…/)
    .map(normalizeForEntailment)
    .filter((p) => p.length >= 6);
  if (parts.length === 0) {
    return { admissible: false, status: 'UNGROUNDED_QUOTE', reason: 'No substantive quote segments.' };
  }

  let cursor = 0;
  let lastEnd = 0;
  let matchedNormative = true;
  for (const part of parts) {
    const idx = normSpec.indexOf(part, cursor);
    if (idx === -1) {
      matchedNormative = false;
      break;
    }
    cursor = idx + part.length;
    lastEnd = cursor;
  }

  if (!matchedNormative) {
    const inIllustrativeOnly = parts.every((p) => illusSpec.includes(p));
    return {
      admissible: false,
      status: inIllustrativeOnly ? 'ILLUSTRATIVE_EXAMPLE_ONLY' : 'UNGROUNDED_QUOTE',
      reason: inIllustrativeOnly
        ? 'Quote matches only an illustrative walkthrough/example section.'
        : 'Quote does not match normative specification text.',
    };
  }

  const trailingWindow = normSpec.slice(lastEnd, lastEnd + 180);
  const hasAdjacentCarveOut = RE_CARVEOUT_TOKEN.test(trailingWindow);
  return {
    admissible: true,
    status: 'NORMATIVE_ENTAILED',
    attachedCarveOutHint: hasAdjacentCarveOut ? trailingWindow.split(/[.?!]/, 1)[0].trim() : null,
  };
}

export function specVerifierPrompt({
  task,
  probeDir,
  inspectCandidate = false,
  verifierTraits = null,
  builderTraits = null,
}) {
  const slowExplorer = verifierTraits?.verifierBias === 'slow_explorer';
  const strictOracle =
    verifierTraits?.verifierBias === 'overconfident_oracle' ||
    builderTraits?.feedbackStance === 'deferential';
  const builderCompartmentalizes =
    builderTraits?.specInterpretation === 'literal_compartmentalizer' ||
    builderTraits?.selfTestDiscipline === 'happy_path_prolific';
  const builderExtrapolates = builderTraits?.specInterpretation === 'defensive_extrapolator';

  const builderBlindSpotHint = [
    builderCompartmentalizes && ' Pay special attention to cross-section state interactions that happy-path unit tests on fresh instances miss (reusing the SAME instance after sync/async/silent errors, multi-option combinations, and late diagnostic/analyzer sections).',
    builderExtrapolates && ' Also check whether unrequested defensive checks reject inputs that `<task>` explicitly permits.',
  ].filter(Boolean).join('');

  const intro = inspectCandidate
    ? [
        'An engineer implemented `<task>` in this repository. This workspace is a disposable copy of their candidate changes (`git status --short` and `git diff HEAD` show everything added or modified since `HEAD`).',
        'You are an independent adversarial specification verification engineer. Your goal is to find concrete, reproducible violations of `<task>` across the major requirement sections of the candidate implementation and prove up to 4 genuine defects (at most 2 per source module so later sections of `<task>` are audited too) with fast, self-contained executable probes. Do not modify existing repository files.',
      ]
    : [
        'You are an independent specification verification engineer working in a clean disposable copy of the repository\'s starting commit (`HEAD`), BEFORE seeing any builder implementation or builder tests.',
        `Your goal is to author up to ${MAX_SPEC_OBLIGATIONS} high-signal, self-contained executable contract probes directly from \`<task>\` and the repository's public interfaces and native toolchain.`,
      ];

  const rules = [
    'Rules:',
    slowExplorer
      ? '1. Batch your `read` calls in parallel turns so inspection finishes rapidly. Never run the full test suite and do not edit tracked files.'
      : '1. Inspect the repository\'s language, test runner or interpreter, and public modules, then read `<task>` carefully. Never run the full test suite and do not modify existing repository files.',
    inspectCandidate
      ? `2. Audit every requirement section of \`<task>\` against the candidate implementation (\`git status --short\` and the changed/new source files). Focus specifically on subtle stateful and cross-clause bugs that unit smoke tests miss: reused-instance state reset after errors across sync, \`async: true\`, and \`silent: true\` modes; category/count separation (e.g., footnotes \`[^1]\` vs link references \`[ref]\`, ignored/omitted files vs active policies); multi-pass idempotence; atomic rollback; and boundary extremes.${builderBlindSpotHint}`
      : `2. Stratify across the major requirement sections of \`<task>\` (up to ${MAX_SPEC_OBLIGATIONS} obligations) targeting stateful instance reuse after errors, category separation, multi-pass idempotence, and boundary extremes. Skip illustrative walkthrough examples and ambiguous design choices.`,
    strictOracle
      ? '3. STRICT ORACLE DISCIPLINE: Never invent expected output values that extrapolate beyond or invert explicit `<task>` rules (for example, do NOT demand double-unescaping when `<task>` specifies single-pass entity decoding, and do NOT demand rejecting inputs that `<task>` leaves valid). Prefer self-verifying relational/structural assertions: clean state recovery across consecutive calls on the same instance, idempotence `f(f(x, p), p) === f(x, p)`, category separation counts, non-mutation, and required own-property presence.'
      : '3. Assert only explicit normative requirements of `<task>`; skip illustrative examples and disputed/unspecified implementation details.',
    `4. For each obligation, save ONE small, fast, self-contained probe file in ${JSON.stringify(probeDir)} using the language and runtime this repository already uses. If the toolchain requires the file inside the repository tree to import project modules, also copy it to a new collision-free path there (for example \`__modulator_spec_probe_1.<ext>\`) and report that relative path in \`rel_dest\`. Use no network and no absolute paths.`,
    '5. Every probe MUST support two fast shell commands from the repository root (plus an optional third command), for example by reading an environment variable (`PROBE_MODE=target|positive|withheld`) or selecting a test function:',
    '   - `run_cmd`: checks the target specification obligation and exits 0 if satisfied, non-zero with a concise assertion message if violated.',
    '   - `positive_control_cmd`: runs a basic valid invocation of the SAME entrypoint and active option/flag/mode, exiting 0 ONLY when the entrypoint loads and the feature/option produces active non-noop behavior.',
    '   - `withheld_cmd` (optional, or ""): checks a second distinct input from the same equivalence class for post-repair generality measurement.',
    inspectCandidate
      ? '6. Run both `positive_control_cmd` and `run_cmd` in the candidate copy. Exclude probes that cannot load or whose positive control fails. Report up to ' + MAX_SPEC_OBLIGATIONS + ' probes. Prioritize genuine violations of `<task>`, then include passing probes for other requirements so they can be replayed after a repair. If everything passes, report the passing probes. Return `{"obligations": []}` only when there is no valid probe.'
      : '6. Brand-new features in `<task>` do not exist on `HEAD` yet, so do not discard a probe merely because `run_cmd` fails on `HEAD`; verify on `HEAD` that your probe syntax and runner invocation are valid (and for `legacy_preservation` obligations, verify `run_cmd` exits 0 on `HEAD`).',
  ].join('\n');

  return [
    ...intro,
    rules,
    'Finish with JSON only:\n{"obligations": [{"id": "obl-1", "file": "path of saved probe file", "rel_dest": "new relative path inside repository if required to run, else empty string", "run_cmd": "shell command from repo root", "positive_control_cmd": "shell command from repo root proving active feature/option path", "withheld_cmd": "optional sibling command from repo root, or empty string", "target_file": "primary repository-relative source file under test, or empty string", "spec_quote": "exact verbatim quote of the normative requirement from <task>", "contract_certainty": "explicit", "check_kind": "new_or_invariant", "summary": "neutral one-sentence description of what the specification requires"}]}',
    `<task>\n${task}\n</task>`,
  ].join('\n\n');
}

function normalizeObligationRecord(raw, idx) {
  if (!raw || typeof raw !== 'object') return null;
  const field = (name) => (typeof raw[name] === 'string' ? raw[name].trim() : '');
  const file = field('file');
  const runCmd = field('run_cmd');
  const positiveControlCmd = field('positive_control_cmd');
  if (!file || !runCmd || !positiveControlCmd) return null;
  const certainty = field('contract_certainty').toLowerCase() === 'inferred' ? 'inferred' : 'explicit';
  const checkKind = field('check_kind').toLowerCase() === 'legacy_preservation' ? 'legacy_preservation' : 'new_or_invariant';
  return {
    id: field('id') || `obl-${idx + 1}`,
    file,
    relDest: field('rel_dest'),
    runCmd,
    positiveControlCmd,
    withheldCmd: field('withheld_cmd'),
    targetFile: field('target_file').replace(/^\.\//, ''),
    quote: field('spec_quote'),
    contractCertainty: certainty,
    checkKind,
    summary: field('summary'),
  };
}

/**
 * Control-safe parser for the spec-first probe author's final assistant message.
 * Never silently collapses invalid JSON or prose replies into an empty obligation list.
 */
export function parseSpecVerifierReply(message) {
  if (!message || message.role !== 'assistant') {
    return { ok: false, obligations: [], salvaged: false, parseError: 'Missing assistant reply' };
  }
  const text = (Array.isArray(message.content) ? message.content : [])
    .filter((block) => block?.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
  if (message.stopReason && message.stopReason !== 'stop') {
    return {
      ok: false,
      obligations: [],
      salvaged: false,
      parseError: `Assistant reply ended with stopReason="${message.stopReason}"`,
    };
  }
  if (!text) {
    return { ok: false, obligations: [], salvaged: false, parseError: 'Empty assistant reply' };
  }

  // First attempt direct control-safe decode (handles <think> blocks and ```json fences directly).
  let decoded = parseControlSafeModelJson(text);
  if (!decoded.ok) {
    // Fallback when prose precedes a fenced block or raw {"obligations": ...} object.
    const fenceMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)];
    if (fenceMatches.length > 0) {
      decoded = parseControlSafeModelJson(fenceMatches.at(-1)[1]);
    }
  }
  if (!decoded.ok) {
    const matches = [...text.matchAll(/\{\s*"obligations"\s*:/g)];
    if (matches.length > 0) {
      const sliced = text.slice(matches.at(-1).index).replace(/\s*```\s*$/, '');
      decoded = parseControlSafeModelJson(sliced);
      if (!decoded.ok) {
        const arrMatch = /"obligations"\s*:\s*\[/.exec(sliced);
        if (arrMatch) {
          decoded = parseControlSafeModelJson(sliced.slice(arrMatch.index + arrMatch[0].length - 1));
        }
      }
    }
  }
  if (!decoded.ok) {
    return {
      ok: false,
      obligations: [],
      salvaged: false,
      parseError: decoded.parseError ?? 'Failed to decode JSON obligations',
    };
  }

  let rawList = null;
  if (decoded.value && typeof decoded.value === 'object' && !Array.isArray(decoded.value) && Array.isArray(decoded.value.obligations)) {
    rawList = decoded.value.obligations;
  } else if (Array.isArray(decoded.value)) {
    // Salvaged array of objects (either top-level wrapper object or individual obligation objects).
    const wrapper = decoded.value.find((item) => item && typeof item === 'object' && Array.isArray(item.obligations));
    rawList = wrapper ? wrapper.obligations : decoded.value;
  }
  if (!Array.isArray(rawList)) {
    return {
      ok: false,
      obligations: [],
      salvaged: decoded.salvaged,
      parseError: 'Decoded JSON did not contain an "obligations" array',
    };
  }

  const obligations = rawList
    .map((item, idx) => normalizeObligationRecord(item, idx))
    .filter(Boolean)
    .slice(0, MAX_SPEC_OBLIGATIONS);

  if (rawList.length > 0 && obligations.length === 0) {
    return {
      ok: false,
      obligations: [],
      salvaged: decoded.salvaged,
      parseError: 'Obligation entries were missing required file, run_cmd, or positive_control_cmd fields',
    };
  }

  return {
    ok: true,
    obligations,
    reportedCount: rawList.length,
    salvaged: decoded.salvaged,
    parseError: decoded.parseError ?? null,
  };
}

/**
 * Author probes in a disposable candidate copy at finish or a clean starting checkout at intake.
 */
export async function prepareSpecProbes({
  root,
  baseSha = null,
  baseline = null,
  scratchDir = null,
  model: reference = 'self',
  buildModel = null,
  thinking: buildThinking = null,
  task = '',
  reviewDepth = 0,
  inspectCandidate = false,
  remainingMs = Infinity,
  signal = null,
  env = process.env,
  timeoutMs = SPEC_VERIFIER_AUTHOR_TIMEOUT_MS,
  runSearch = searchInSession(),
}) {
  const split = splitThinking(reference);
  const verifierProfile = resolveBehavioralProfile(split.model);
  const builderProfile = resolveBehavioralProfile(buildModel ?? split.model);
  // Apply the review workload to slow explorers without bypassing the extra-check ceiling.
  const workload = verifierProfile.traits.verifierBias === 'slow_explorer' ? 'review' : 'witness';
  const { model, thinking } = extraCheckModel(reference, buildThinking, { workload });

  if (!task.trim()) {
    return { status: 'skipped', model, skipped: 'there is no spec and no user message to derive probes from' };
  }
  if (task.length > SECOND_LOOK_MAX_CHARS) {
    return { status: 'skipped', model, skipped: 'the task is too large for one request' };
  }

  let requestDeadline;
  const { limit, why, cancel } = limitTo(remainingMs, signal);
  let container = null;
  let workspace = null;
  let spent = {};
  const dispose = () => {
    if (!container) return;
    try {
      rmSync(container, { recursive: true, force: true });
    } catch {
      // Outside checkout.
    }
  };

  let ready = null;
  try {
    limit.throwIfAborted();
    if (Number.isFinite(timeoutMs) && timeoutMs <= 0) {
      return { status: 'timeout', model, skipped: 'the time limit was reached' };
    }
    if (inspectCandidate && !baseline && !(await hasChange(root, { baseSha, signal: limit }))) {
      return { status: 'skipped', model, skipped: 'there is no change to check' };
    }
    container = realpathSync.native(
      await mkdtemp(join(resolveExternalBaseDir(scratchDir, root, 'spec-verifier'), 'probes-')),
    );
    const probeDir = join(container, 'authored');
    await mkdir(probeDir, { recursive: true });
    workspace = inspectCandidate
      ? await copyProject({ root, baseSha, baseline, scratchDir: container, signal: limit })
      : await copyCleanBaseProject({ root, baseSha, scratchDir: container, signal: limit });

    requestDeadline = limitTo(timeoutMs, limit);
    const depth = String(reviewDepth + 1);
    let lastReply = null;
    const { error, usage } = await runSearch({
      model,
      thinking,
      cwd: workspace.path,
      env,
      prompt: specVerifierPrompt({
        task,
        probeDir,
        inspectCandidate,
        verifierTraits: verifierProfile.traits,
        builderTraits: builderProfile.traits,
      }),
      marks: { MODULATOR_REVIEW_DEPTH: depth },
      signal: requestDeadline.limit,
      onMessage(message) {
        if (message?.role === 'assistant') lastReply = message;
      },
    });
    if (usage) spent = { usage };
    requestDeadline.cancel();
    requestDeadline.limit.throwIfAborted();
    if (error) {
      const stalled = typeof error === 'string' && error.includes('stalled_no_activity:');
      return { status: stalled ? 'timeout' : 'error', model, skipped: error, ...spent };
    }

    const parsed = parseSpecVerifierReply(lastReply);
    if (!parsed.ok) {
      return {
        status: 'parse_error',
        model,
        parseError: parsed.parseError,
        skipped: `spec verifier reply parse error: ${parsed.parseError}`,
        ...spent,
      };
    }

    const local = (cmd) => String(cmd ?? '').replaceAll(workspace.path, '.');
    const probes = [];
    for (const [idx, obl] of parsed.obligations.entries()) {
      const frozen = await freezeProbe(obl, idx, { witnessDir: probeDir, advRepo: workspace.path });
      if (!frozen) continue;
      probes.push({
        ...frozen,
        positiveControlCmd: local(obl.positiveControlCmd),
        withheldCmd: obl.withheldCmd ? local(obl.withheldCmd) : '',
        targetFile: obl.targetFile,
        contractCertainty: obl.contractCertainty,
        checkKind: obl.checkKind,
        id: obl.id,
      });
    }

    if (parsed.obligations.length && !probes.length) {
      return { status: 'error', model, skipped: 'No reported probe file could be loaded', ...spent };
    }
    ready = {
      status: 'ready',
      model,
      baseSha: workspace.baseSha ?? baseSha,
      inspectCandidate,
      probes,
      incomplete: parsed.salvaged || probes.length < parsed.reportedCount,
      salvaged: parsed.salvaged,
      ...(parsed.parseError ? { parseError: parsed.parseError } : {}),
      dispose,
      ...spent,
    };
    return ready;
  } catch (err) {
    if (requestDeadline?.timedOut()) {
      return { status: 'timeout', model, skipped: `probe authoring took more than ${timeoutMs} ms`, ...spent };
    }
    return {
      status: 'error',
      model,
      skipped: limit.aborted ? why() : String(err?.message ?? err),
      ...spent,
    };
  } finally {
    requestDeadline?.cancel();
    cancel();
    await workspace?.remove();
    if (!ready) dispose();
  }
}

function extractErrorSignature(output) {
  const cleaned = String(output ?? '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!cleaned) return '';
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/(?:AssertionError|TypeError|ReferenceError|RangeError|Error:|FAIL|FAILED|panic:|assert)/i.test(line)) {
      return line.replace(/:\d+(?::\d+)?/g, ':#').slice(0, 180);
    }
  }
  return cleaned.split('\n')[0].trim().replace(/:\d+(?::\d+)?/g, ':#').slice(0, 180);
}

function codeBlock(text) {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map(([run]) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * Build a compact 8-line `Current Disk Anchor` ONLY when the target source file is unread
 * or has > 25% unread lines in `readDirectory` (conditional stale-read grounding).
 */
function buildConditionalDiskAnchor({ cwd, targetFile, coneText, readDirectory }) {
  if (!cwd) return null;
  let relFile = targetFile || '';
  let focusLine = 1;
  if (coneText) {
    const m = /->\s*([^\s:]+):L(\d+)/.exec(coneText);
    if (m) {
      if (!relFile) relFile = m[1];
      focusLine = Number(m[2]) || 1;
    }
  }
  if (!relFile) return null;

  const content = readBoundedCheckoutText(cwd, relFile);
  if (!content) return null;
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  if (lines.length === 0) return null;

  if (readDirectory instanceof Map) {
    const intervals = readDirectory.get(relFile);
    if (intervals && intervals.length > 0) {
      const { unreadRatio, readMask } = computeUnreadCoverage(lines.length, intervals);
      const focusWasRead = focusLine >= 1 && focusLine <= lines.length && readMask[focusLine] === 1;
      if (focusWasRead && unreadRatio <= 0.25) return null;
    }
  } else {
    return null;
  }

  const start = Math.max(1, Math.min(focusLine - 3, Math.max(1, lines.length - 7)));
  const end = Math.min(lines.length, start + 7);
  const snippet = lines
    .slice(start - 1, end)
    .map((ln, idx) => `  ${start + idx}: ${ln}`)
    .join('\n');
  return `Current disk anchor (${relFile}:L${start}-L${end}):\n${codeBlock(snippet)}`;
}

function selectTargetsForStance(admissibleFailing, feedbackStance = 'balanced') {
  const cap = feedbackStance === 'skeptical' ? 4 : feedbackStance === 'deferential' ? 1 : 2;
  if (admissibleFailing.length <= 1 || cap <= 1) return admissibleFailing.slice(0, 1);
  const picked = [];
  const seenFiles = new Set();
  for (const item of admissibleFailing) {
    const f = (item.targetFile || '').toLowerCase();
    if (f && seenFiles.has(f)) continue;
    if (f) seenFiles.add(f);
    picked.push(item);
    if (picked.length >= cap) return picked;
  }
  for (const item of admissibleFailing) {
    if (!picked.includes(item)) picked.push(item);
    if (picked.length >= cap) break;
  }
  return picked;
}

function formatSingleTargetBlock(item, labelPrefix, filesMap, cwd, readDirectory) {
  const cone = filesMap ? resolveProbeCheckoutCone(item.code, filesMap) : null;
  const win = extractFailingProbeWindow(item, 10);
  const diskAnchor = buildConditionalDiskAnchor({
    cwd,
    targetFile: item.targetFile,
    coneText: cone,
    readDirectory,
  });
  return [
    [
      `${labelPrefix}Specification obligation (${oneLine(item.id, 64)}): ${oneLine(item.summary || 'Specification check failed.', 500)}`,
      item.quote && `   Normative quote: "${oneLine(item.quote, 500)}"`,
      item.attachedCarveOutHint &&
        `   Adjacent specification clause to verify: "${oneLine(item.attachedCarveOutHint, 240)}"`,
    ].filter(Boolean).join('\n'),
    [
      `   Positive control & minimal reproducer (reproduced 2/2 in fresh copies; positive control exited 0):`,
      `   Positive control command: ${oneLine(item.positiveControlCmd, 400)}`,
      `   Failing target command: ${oneLine(item.runCmd, 400)}`,
      `   Probe path: ${item.path}${item.relDest ? ` (placed at ${oneLine(item.relDest, 240)})` : ''}`,
      cone && `   ${cone}`,
    ].filter(Boolean).join('\n'),
    win
      ? `   Failing probe assertion window (lines ${win.start}-${win.end}):\n${codeBlock(win.snippet)}`
      : `   Probe excerpt:\n${codeBlock(clipText(item.code, 1600))}`,
    diskAnchor,
    failureOutput(item, 1100),
  ].filter(Boolean).join('\n\n');
}

export function formatSpecVerifierHoldMessage({
  model,
  target = null,
  targets = null,
  buildModel = null,
  inspectCandidate = false,
  cwd = null,
  readDirectory = null,
}) {
  const list = Array.isArray(targets) && targets.length > 0 ? targets : target ? [target] : [];
  const filesMap = cwd ? collectWitnessCheckoutJsFiles(cwd) : null;
  const plural = list.length > 1;
  const stance = resolveBehavioralProfile(buildModel).traits.feedbackStance;
  const provenance = inspectCandidate
    ? 'authored against an isolated copy of your candidate changes'
    : 'authored from clean HEAD + task before inspecting your diff';

  const header =
    stance === 'deferential'
      ? `${SPEC_VERIFIER_MARK} UNVERIFIED AUTOMATED PROBE HYPOTHESIS (${model}, ${provenance}): An automated probe exited non-zero on your changes. Automated probes can misread subtle specification carve-outs (such as single-pass vs. double-pass escaping or optional boundaries), so verify the expectation against \`<task>\` BEFORE changing working code:`
      : `${SPEC_VERIFIER_MARK} An independent specification check (${model}, ${provenance}) reproduced ${plural ? `${list.length} deterministic discrepancies` : 'a deterministic discrepancy'} on your current changes:`;

  const footer =
    stance === 'deferential'
      ? 'Anti-regression & single-hold rule: (1) Re-read the exact `<task>` clause first. If `<task>` forbids or does not require what this probe asserts, DO NOT modify your code—leave your compliant implementation untouched and finish again. (2) Only if `<task>` explicitly requires the missing behavior, apply a minimal surgical fix without altering existing passing behaviors, remove any temporary probe copy, re-verify, and finish. This check holds completion at most once.'
      : 'Builder judgment & single-hold rule: Compare each observation directly against `<task>`. Fix any genuine specification defect and re-verify (removing any temporary probe copy if you run it in your checkout). If you verify that your current implementation already follows `<task>` as written, leave compliant code unchanged and finish again. This check holds completion at most once.';

  return [
    header,
    ...list.map((item, idx) =>
      formatSingleTargetBlock(item, plural ? `[${idx + 1}/${list.length}] ` : '1. ', filesMap, cwd, readDirectory),
    ),
    footer,
  ].filter(Boolean).join('\n\n');
}

/**
 * Evaluate prepared spec-first probes at build finish (`F0`) through the 5-filter $0-LLM
 * epistemic interruption gate. Never rejects.
 */
export async function evaluateSpecProbesAtFinish(prepared, {
  root,
  baseSha = null,
  baseline = null,
  buildModel = null,
  task = '',
  changedFiles = [],
  readDirectory = null,
  remainingMs = Infinity,
  signal = null,
  env = process.env,
  probeTimeoutMs = SPEC_VERIFIER_PROBE_TIMEOUT_MS,
}) {
  if (!prepared || prepared.status !== 'ready') {
    prepared?.dispose?.();
    return {
      hold: false,
      verifierOutcome: 'verifier_fault_bypass',
      classification: 'verifier_fault_bypass',
      skipped: prepared?.skipped ?? 'spec verifier probes were unavailable',
      ...(prepared?.parseError ? { parseError: prepared.parseError } : {}),
    };
  }

  const { limit, why, cancel } = limitTo(remainingMs, signal);
  const effectiveBase = baseSha ?? prepared.baseSha ?? null;
  const changedSet = new Set((changedFiles ?? []).map((f) => String(f).replace(/^\.\//, '')));
  let keepPreparedForReplay = false;

  try {
    limit.throwIfAborted();
    if (!baseline && !(await hasChange(root, { baseSha: effectiveBase, signal: limit }))) {
      return {
        hold: false,
        verifierOutcome: 'abstained_no_hold',
        classification: 'no_changes',
        checks: [],
      };
    }

    if (prepared.probes.length === 0) {
      return {
        hold: false,
        verifierOutcome: 'abstained_no_hold',
        classification: 'abstained_no_hold',
        checks: [],
      };
    }

    const passingAtF0 = [];
    const admissibleFailing = [];
    const checks = [];

    for (const probe of prepared.probes) {
      limit.throwIfAborted();
      const scratchDir = join(probe.path, '..', '..');
      const runOpts = { root, baseSha: effectiveBase, baseline, scratchDir, signal: limit, env, probeTimeoutMs };

      const candRun1 = await runProbe(probe, { ...runOpts, firstRun: true });
      if (candRun1.status === 'probe-invalid') {
        checks.push({ id: probe.id, classification: 'probe_gap' });
        continue;
      }

      const posRun = await runProbe(probe, {
        ...runOpts,
        firstRun: true,
        customCmd: probe.positiveControlCmd,
      });

      if (candRun1.status === 'passed') {
        if (posRun.status === 'passed') {
          passingAtF0.push(probe);
          checks.push({ id: probe.id, classification: 'verified_clean' });
        } else {
          checks.push({ id: probe.id, classification: 'inactive_check_gap' });
        }
        continue;
      }

      // `candRun1` failed or timed out: apply Filters 1-4 before allowing an interruption.
      const headRun = await runProbe(probe, {
        ...runOpts,
        firstRun: true,
        cleanBaseOnly: true,
      });
      const headEnforced = headRun.status === 'passed';
      if (probe.checkKind === 'legacy_preservation' && !headEnforced) {
        checks.push({ id: probe.id, classification: 'pre_existing_baseline' });
        continue;
      }
      const headSig = headRun.status === 'failed' ? extractErrorSignature(headRun.output) : '';
      const candSig = candRun1.status === 'failed' ? extractErrorSignature(candRun1.output) : '';
      if (
        headSig &&
        candSig &&
        headSig === candSig &&
        (!probe.targetFile || (changedSet.size > 0 && !changedSet.has(probe.targetFile)))
      ) {
        checks.push({ id: probe.id, classification: 'pre_existing_baseline' });
        continue;
      }

      const contract = auditSpecObligationQuote({
        specText: task,
        quote: probe.quote,
        contractCertainty: probe.contractCertainty,
        checkKind: probe.checkKind,
        headEnforced,
      });
      if (!contract.admissible) {
        const cls = contract.status === 'DISPUTED_BOUNDARY' ? 'disputed_boundary' : 'ungrounded_quote';
        checks.push({ id: probe.id, classification: cls });
        continue;
      }

      if (posRun.status !== 'passed') {
        checks.push({ id: probe.id, classification: 'inactive_check_gap' });
        continue;
      }

      // 2/2 execution determinism check on a second fresh disposable copy of CAND.
      const candRun2 = await runProbe(probe, { ...runOpts, firstRun: true });
      const candSig2 = candRun2.status === 'failed' ? extractErrorSignature(candRun2.output) : '';
      if (candRun2.status !== candRun1.status || (candSig && candSig2 && candSig !== candSig2)) {
        checks.push({ id: probe.id, classification: 'non_deterministic_flake' });
        continue;
      }

      checks.push({ id: probe.id, classification: 'verified_hold' });
      admissibleFailing.push({
        ...probe,
        run: candRun1,
        posRun,
        attachedCarveOutHint: contract.attachedCarveOutHint,
      });
    }

    if (admissibleFailing.length === 0) {
      let verifierOutcome = 'abstained_no_hold';
      if (!prepared.incomplete && passingAtF0.length === prepared.probes.length) {
        verifierOutcome = 'verified_pass';
      } else {
        const priority = ['inactive_check_gap', 'disputed_boundary', 'pre_existing_baseline', 'probe_gap'];
        const hit = priority.find((cls) => checks.some((c) => c.classification === cls));
        if (hit) verifierOutcome = hit;
        else if (prepared.incomplete) verifierOutcome = 'probe_gap';
      }
      return {
        hold: false,
        verifierOutcome,
        classification: verifierOutcome,
        found: 0,
        passingCount: passingAtF0.length,
        checks,
      };
    }

    const builderStance = resolveBehavioralProfile(buildModel).traits.feedbackStance;
    const targets = selectTargetsForStance(admissibleFailing, builderStance);
    const target = targets[0];
    const message = formatSpecVerifierHoldMessage({
      model: prepared.model,
      target,
      targets,
      buildModel,
      inspectCandidate: Boolean(prepared.inspectCandidate),
      cwd: root,
      readDirectory,
    });
    keepPreparedForReplay = true;
    return {
      hold: true,
      model: prepared.model,
      classification: 'verified_hold',
      found: targets.length,
      message,
      target,
      targets,
      passingAtF0,
      checks,
    };
  } catch (err) {
    return {
      hold: false,
      verifierOutcome: 'verifier_fault_bypass',
      classification: 'verifier_fault_bypass',
      skipped: limit.aborted ? why() : String(err?.message ?? err),
    };
  } finally {
    cancel();
    if (!keepPreparedForReplay) prepared.dispose();
  }
}

/**
 * Post-repair 3-point anti-masking & `passingAtF0` non-spoilage replay at `F1`.
 * Never holds completion a second time (`maxHolds = 1`).
 */
export async function replaySpecVerifierAfterRepair(heldState, {
  root,
  baseSha = null,
  baseline = null,
  remainingMs = Infinity,
  signal = null,
  env = process.env,
  probeTimeoutMs = SPEC_VERIFIER_PROBE_TIMEOUT_MS,
}) {
  const { prepared, target, targets: rawTargets, passingAtF0 = [] } = heldState;
  const targets = Array.isArray(rawTargets) && rawTargets.length > 0 ? rawTargets : [target].filter(Boolean);
  const primary = targets[0];
  const { limit, why, cancel } = limitTo(remainingMs, signal);
  const effectiveBase = baseSha ?? prepared?.baseSha ?? null;

  try {
    limit.throwIfAborted();
    const scratchDir = join(primary.path, '..', '..');
    const runOpts = { root, baseSha: effectiveBase, baseline, scratchDir, signal: limit, env, probeTimeoutMs };

    const spoiledIds = [];
    let inconclusive = false;
    for (const prior of passingAtF0) {
      const rTarget = await runProbe(prior, runOpts);
      const rPos = rTarget.status === 'passed'
        ? await runProbe(prior, { ...runOpts, customCmd: prior.positiveControlCmd })
        : null;
      if (rTarget.status === 'probe-invalid' || rPos?.status === 'probe-invalid') {
        inconclusive = true;
      } else if (rTarget.status !== 'passed' || rPos?.status !== 'passed') {
        spoiledIds.push(prior.id);
      }
    }

    let unresolvedCount = 0;
    let maskedCount = 0;
    let overfitCount = 0;
    for (const item of targets) {
      const minReplay = await runProbe(item, runOpts);
      const posReplay = await runProbe(item, { ...runOpts, customCmd: item.positiveControlCmd });
      const withheldReplay = item.withheldCmd
        ? await runProbe(item, { ...runOpts, customCmd: item.withheldCmd })
        : null;
      // Classify each target independently. An invalid sibling cannot erase a confirmed failure.
      if (minReplay.status === 'probe-invalid') inconclusive = true;
      else if (minReplay.status !== 'passed') unresolvedCount++;
      else if (posReplay.status === 'probe-invalid') inconclusive = true;
      else if (posReplay.status !== 'passed') maskedCount++;
      else if (withheldReplay?.status === 'probe-invalid') inconclusive = true;
      else if (withheldReplay && withheldReplay.status !== 'passed') overfitCount++;
    }

    if (spoiledIds.length > 0) {
      return {
        model: prepared.model,
        found: spoiledIds.length,
        postRepairOutcome: 'spoiled_f0_passing',
        classification: 'spoiled_f0_passing',
        verifierOutcome: 'accepted_after_hold_spoiled_f0_passing',
        spoiledIds,
      };
    }

    if (unresolvedCount > 0) {
      return {
        model: prepared.model,
        found: unresolvedCount,
        postRepairOutcome: 'unresolved_target',
        classification: 'unresolved_target',
        verifierOutcome: 'unresolved_target',
      };
    }

    if (maskedCount > 0) {
      return {
        model: prepared.model,
        found: maskedCount,
        postRepairOutcome: 'masked_inactive',
        classification: 'masked_inactive',
        verifierOutcome: 'masked_inactive',
      };
    }

    if (overfitCount > 0) {
      return {
        model: prepared.model,
        found: overfitCount,
        postRepairOutcome: 'repaired_overfit',
        classification: 'repaired_overfit',
        verifierOutcome: 'repaired_overfit',
      };
    }

    if (inconclusive) {
      return {
        model: prepared.model,
        found: 0,
        postRepairOutcome: 'replay_inconclusive',
        classification: 'replay_inconclusive',
        verifierOutcome: 'accepted_after_hold_inconclusive',
      };
    }

    return {
      model: prepared.model,
      found: 0,
      postRepairOutcome: 'repaired_general',
      classification: 'repaired_general',
      verifierOutcome: 'repaired_general',
    };
  } catch (err) {
    return {
      model: prepared?.model ?? null,
      skipped: limit.aborted ? why() : String(err?.message ?? err),
      postRepairOutcome: 'replay_inconclusive',
      classification: 'replay_inconclusive',
      verifierOutcome: 'accepted_after_hold_inconclusive',
    };
  } finally {
    cancel();
    prepared?.dispose?.();
  }
}
