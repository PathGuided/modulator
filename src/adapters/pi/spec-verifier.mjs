// Opt-in Spec-First Executable Finish Verifier (`PI_MODULATOR_AB_VERIFIER`).
//
// Authors language-agnostic, repository-native executable specification probes strictly from a
// clean disposable copy of `HEAD` (`baseSha`) + `<task>` (never seeing builder edits or builder
// tests), either synchronously at finish (`finish`) or concurrently during Turn 0 (`intake`).
// At finish, evaluates every frozen probe through a 5-filter $0-LLM epistemic interruption gate:
//   1. Normative `<task>` quote grounding with list-marker bridging, carve-out attachment, and
//      disputed/inferred boundary abstention.
//   2. `(HEAD, CAND)` pre-existing baseline differential.
//   3. Mandatory Positive-Control / Option-Activation proof (`positive_control_cmd` exits 0 on `CAND`).
//   4. `2/2` deterministic reproduction on `CAND`.
//   5. Single-finding focus cap (`maxHolds = 1`) with compact failing assertion window, target cone,
//      conditional stale-read `Current Disk Anchor`, and explicit builder abstention authority.
// After the single repair pass, replays `(run_cmd, positive_control_cmd, withheld_cmd, passingAtF0)`
// once to classify `repaired_general`, `repaired_overfit`, `masked_inactive`, `unresolved_target`,
// or `spoiled_f0_passing` without trapping the builder in multi-round churn.

import { realpathSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { SECOND_LOOK_MAX_CHARS } from '../../harness/second-look.mjs';
import { clipText, resolveExternalBaseDir } from './isolated-review.mjs';
import { extraCheckModel, hasChange, parseControlSafeModelJson } from './spawn-review.mjs';
import { computeUnreadCoverage, readBoundedCheckoutText } from './unread-coherence.mjs';
import {
  collectWitnessCheckoutJsFiles,
  copyCleanBaseProject,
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
export const SPEC_VERIFIER_AUTHOR_TIMEOUT_MS = 120_000;
export const SPEC_VERIFIER_PROBE_TIMEOUT_MS = 45_000;
export const MAX_SPEC_OBLIGATIONS = 3;

export const GENERIC_RECHECK_PROMPT = [
  `${GENERIC_RECHECK_MARK} Before finalizing this build, take one focused verification pass against the task specification:`,
  '1. Re-read the specification requirements and check boundary conditions, option interactions, error paths, and untouched existing behaviors.',
  '2. Run a targeted check if any requirement was only partially verified, repair any genuine specification defect, and leave compliant code unchanged.',
  '3. Submit completion again once verified. This recheck holds at most once.',
].join('\n\n');

const RE_CARVEOUT_TOKEN = /\b(?:except|unless|provided\s+that|only\s+(?:when|if)|however,\s+when)\b/i;

/**
 * Read opt-in verifier settings from `env`. Default is `null` (disabled, zero runtime overhead).
 */
export function resolveSpecVerifierConfig(env = process.env) {
  const rawMode = env?.PI_MODULATOR_AB_VERIFIER?.trim().toLowerCase() || null;
  if (!rawMode) return null;
  if (!VERIFIER_MODES.has(rawMode)) {
    throw new Error(
      `Invalid PI_MODULATOR_AB_VERIFIER "${env.PI_MODULATOR_AB_VERIFIER}". Expected one of: ${[...VERIFIER_MODES].join(', ')}.`,
    );
  }
  const modelReference = env?.PI_MODULATOR_AB_VERIFIER_MODEL?.trim() || 'self';
  return { mode: rawMode, modelReference };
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

export function specVerifierPrompt({ task, probeDir }) {
  return [
    'You are an independent specification verification engineer working in a clean disposable copy of the repository\'s starting commit (`HEAD`), BEFORE seeing any builder implementation or builder tests.',
    'Your goal is to author at most 3 high-signal, self-contained executable contract probes directly from `<task>` and the repository\'s public interfaces and native toolchain.',
    [
      'Rules:',
      '1. Inspect the repository\'s language, test runner or interpreter, and public modules on `HEAD`, then read `<task>` carefully. Never run the full test suite and do not modify existing repository files.',
      '2. Choose at most 3 explicit normative obligations from `<task>` where implementations frequently slip: idempotence or multi-pass invariants, exact boundary conditions, option/flag/mode interactions, required output fields or error behaviors, or existing `HEAD` behaviors that `<task>` preserves. Skip illustrative walkthrough examples and ambiguous design choices.',
      `3. For each obligation, save ONE small, fast, self-contained probe file in ${JSON.stringify(probeDir)} using the language and runtime this repository already uses. If the toolchain requires the file inside the repository tree to import project modules, also copy it to a new collision-free path there (for example \`__modulator_spec_probe_1.<ext>\`) and report that relative path in \`rel_dest\`. Use no network and no absolute paths.`,
      '4. Every probe MUST support two fast shell commands from the repository root (plus an optional third command), for example by reading an environment variable (`PROBE_MODE=target|positive|withheld`) or selecting a test function:',
      '   - `run_cmd`: checks the target specification obligation and exits 0 if satisfied, non-zero with a concise assertion message if violated.',
      '   - `positive_control_cmd`: runs a basic valid invocation of the SAME entrypoint and active option/flag/mode, exiting 0 ONLY when the entrypoint loads and the feature/option produces active non-noop behavior (for example, active option output differs from disabled/baseline output, or the entrypoint returns a valid populated result). Finish gating requires `positive_control_cmd` to exit 0 on the candidate build before `run_cmd` can hold completion.',
      '   - `withheld_cmd` (optional, or ""): checks a second distinct input from the same equivalence class for post-repair generality measurement.',
      '5. Brand-new features in `<task>` do not exist on `HEAD` yet, so do not discard a probe merely because `run_cmd` fails on `HEAD`; verify on `HEAD` that your probe syntax and runner invocation are valid (and for `legacy_preservation` obligations, verify `run_cmd` exits 0 on `HEAD`).',
    ].join('\n'),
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

function limitTo(remainingMs, signal) {
  const signals = [signal, remainingMs < 2 ** 31 && AbortSignal.timeout(Math.max(0, Math.floor(remainingMs)))].filter(Boolean);
  const limit = signals.length ? AbortSignal.any(signals) : new AbortController().signal;
  return { limit, why: () => (signal?.aborted ? 'it was cancelled' : 'the time limit was reached') };
}

/**
 * Author specification probes from a clean disposable copy of `HEAD` (`baseSha`) + `<task>`.
 * Identical probe generator for both synchronous `finish` and concurrent Turn-0 `intake`.
 */
export async function prepareSpecProbes({
  root,
  baseSha = null,
  scratchDir = null,
  model: reference = 'self',
  thinking: buildThinking = null,
  task = '',
  reviewDepth = 0,
  remainingMs = Infinity,
  signal = null,
  env = process.env,
  timeoutMs = SPEC_VERIFIER_AUTHOR_TIMEOUT_MS,
  runSearch = searchInSession(),
}) {
  const { model, thinking } = extraCheckModel(reference, buildThinking, { workload: 'witness' });
  if (!task.trim()) {
    return { status: 'skipped', model, skipped: 'there is no spec and no user message to derive probes from' };
  }
  if (task.length > SECOND_LOOK_MAX_CHARS) {
    return { status: 'skipped', model, skipped: 'the task is too large for one request' };
  }

  const { limit, why } = limitTo(remainingMs, signal);
  let container = null;
  let cleanHead = null;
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
    container = realpathSync.native(
      await mkdtemp(join(resolveExternalBaseDir(scratchDir, root, 'spec-verifier'), 'probes-')),
    );
    const probeDir = join(container, 'authored');
    await mkdir(probeDir, { recursive: true });
    cleanHead = await copyCleanBaseProject({ root, baseSha, scratchDir: container, signal: limit });

    const authorTimeout = AbortSignal.timeout(timeoutMs);
    const depth = String(reviewDepth + 1);
    let lastReply = null;
    const { error, usage } = await runSearch({
      model,
      thinking,
      cwd: cleanHead.path,
      env,
      prompt: specVerifierPrompt({ task, probeDir }),
      marks: { MODULATOR_REVIEW_DEPTH: depth },
      signal: AbortSignal.any([limit, authorTimeout]),
      onMessage(message) {
        if (message?.role === 'assistant') lastReply = message;
      },
    });
    if (usage) spent = { usage };
    limit.throwIfAborted();
    if (authorTimeout.aborted) {
      return { status: 'timeout', model, skipped: `probe authoring took more than ${timeoutMs} ms`, ...spent };
    }
    if (error) {
      return { status: 'error', model, skipped: error, ...spent };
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

    const local = (cmd) => String(cmd ?? '').replaceAll(cleanHead.path, '.');
    const probes = [];
    for (const [idx, obl] of parsed.obligations.entries()) {
      const frozen = await freezeProbe(obl, idx, { witnessDir: probeDir, advRepo: cleanHead.path });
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
      baseSha: cleanHead.baseSha,
      probes,
      incomplete: parsed.salvaged || probes.length < parsed.reportedCount,
      salvaged: parsed.salvaged,
      ...(parsed.parseError ? { parseError: parsed.parseError } : {}),
      dispose,
      ...spent,
    };
    return ready;
  } catch (err) {
    return {
      status: 'error',
      model,
      skipped: limit.aborted ? why() : String(err?.message ?? err),
      ...spent,
    };
  } finally {
    await cleanHead?.remove();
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

export function formatSpecVerifierHoldMessage({ model, target, cwd = null, readDirectory = null }) {
  const filesMap = cwd ? collectWitnessCheckoutJsFiles(cwd) : null;
  const cone = filesMap ? resolveProbeCheckoutCone(target.code, filesMap) : null;
  const win = extractFailingProbeWindow(target, 10);
  const diskAnchor = buildConditionalDiskAnchor({
    cwd,
    targetFile: target.targetFile,
    coneText: cone,
    readDirectory,
  });

  return [
    `${SPEC_VERIFIER_MARK} An independent specification check (${model}, authored from clean HEAD + task before inspecting your diff) reproduced a deterministic discrepancy on your current changes:`,
    [
      `1. Specification obligation (${oneLine(target.id, 64)}): ${oneLine(target.summary || 'Specification check failed.', 500)}`,
      target.quote && `   Normative quote: "${oneLine(target.quote, 500)}"`,
      target.attachedCarveOutHint &&
        `   Adjacent specification clause to verify: "${oneLine(target.attachedCarveOutHint, 240)}"`,
    ].filter(Boolean).join('\n'),
    [
      `2. Positive control & minimal reproducer (reproduced 2/2 in fresh copies; positive control exited 0):`,
      `   Positive control command: ${oneLine(target.positiveControlCmd, 400)}`,
      `   Failing target command: ${oneLine(target.runCmd, 400)}`,
      `   Probe path: ${target.path}${target.relDest ? ` (placed at ${oneLine(target.relDest, 240)})` : ''}`,
      cone && `   ${cone}`,
    ].filter(Boolean).join('\n'),
    win
      ? `3. Failing probe assertion window (lines ${win.start}-${win.end}):\n${codeBlock(win.snippet)}`
      : `3. Probe excerpt:\n${codeBlock(clipText(target.code, 1600))}`,
    diskAnchor,
    failureOutput(target, 1100),
    '4. Builder judgment & single-hold rule: Compare this observation directly against `<task>`. Fix any genuine specification defect and re-verify (removing any temporary probe copy if you run it in your checkout). If you verify that your current implementation already follows `<task>` as written, leave compliant code unchanged and finish again. This check holds completion at most once.',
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

  const { limit, why } = limitTo(remainingMs, signal);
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
      // Agent Eval only receives the aggregate. A passing subset cannot certify the full set.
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

    // Focus cap = 1 highest-signal verified obligation; retain probes for single post-repair replay.
    const target = admissibleFailing[0];
    const message = formatSpecVerifierHoldMessage({
      model: prepared.model,
      target,
      cwd: root,
      readDirectory,
    });
    keepPreparedForReplay = true;
    return {
      hold: true,
      model: prepared.model,
      classification: 'verified_hold',
      found: 1,
      message,
      target,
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
  const { prepared, target, passingAtF0 = [] } = heldState;
  const { limit, why } = limitTo(remainingMs, signal);
  const effectiveBase = baseSha ?? prepared?.baseSha ?? null;

  try {
    limit.throwIfAborted();
    const scratchDir = join(target.path, '..', '..');
    const runOpts = { root, baseSha: effectiveBase, baseline, scratchDir, signal: limit, env, probeTimeoutMs };

    const spoiledIds = [];
    for (const prior of passingAtF0) {
      const rTarget = await runProbe(prior, runOpts);
      const rPos = rTarget.status === 'passed'
        ? await runProbe(prior, { ...runOpts, customCmd: prior.positiveControlCmd })
        : null;
      if (rTarget.status !== 'passed' || rPos?.status !== 'passed') {
        spoiledIds.push(prior.id);
      }
    }

    const minReplay = await runProbe(target, runOpts);
    const posReplay = await runProbe(target, { ...runOpts, customCmd: target.positiveControlCmd });
    const withheldReplay = target.withheldCmd
      ? await runProbe(target, { ...runOpts, customCmd: target.withheldCmd })
      : null;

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

    if (minReplay.status === 'probe-invalid' ||
        (minReplay.status === 'passed' && posReplay.status === 'passed' && withheldReplay?.status === 'probe-invalid')) {
      return {
        model: prepared.model,
        found: 0,
        postRepairOutcome: 'replay_inconclusive',
        classification: 'replay_inconclusive',
        verifierOutcome: 'accepted_after_hold_inconclusive',
      };
    }

    if (minReplay.status !== 'passed') {
      return {
        model: prepared.model,
        found: 1,
        postRepairOutcome: 'unresolved_target',
        classification: 'unresolved_target',
        verifierOutcome: 'unresolved_target',
      };
    }

    if (posReplay.status !== 'passed') {
      return {
        model: prepared.model,
        found: 1,
        postRepairOutcome: 'masked_inactive',
        classification: 'masked_inactive',
        verifierOutcome: 'masked_inactive',
      };
    }

    if (withheldReplay && withheldReplay.status !== 'passed') {
      return {
        model: prepared.model,
        found: 1,
        postRepairOutcome: 'repaired_overfit',
        classification: 'repaired_overfit',
        verifierOutcome: 'repaired_overfit',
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
    prepared?.dispose?.();
  }
}
