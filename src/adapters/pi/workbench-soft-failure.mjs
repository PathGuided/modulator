// Deterministic $0-LLM Workbench & Scratch Probe Soft-Failure Tracker (`workbench-soft-failure-guard`).
//
// Catches multi-case workbench or inline scratch probe executions that exit with status 0 (`!isError`)
// while printing explicit failure markers (`FAIL ...`, `FAILS ['...']`, `fails= 1`, `AssertionError`,
// `Traceback (most recent call last):`, `panic:`), such as Conan T202 (`5/6` cases with exit 0) and
// Lark T120 (`probe_falsify.py` printing `FAIL reuse after fail ...` with exit 0).
//
// Clears automatically when the same probe script re-runs cleanly with exit 0 and zero failure lines.
// Holds pre-review finish at most once if left unresolved, and provides a privacy-preserving summary
// for isolated review without exposing raw workbench secrets.

import { existsSync } from 'node:fs';
import { basename, posix, relative, resolve, sep } from 'node:path';

const MAX_TRACKED_SOFT_PROBES = 32;

const RE_ZERO_FAILURE_LINE =
  /\b(?:0\s+(?:fail(?:ed|ures?)?|errors?)|fail(?:ed|ures?)?\s*[:=]\s*0|errors?\s*[:=]\s*0|FAIL(?:URE)?S?\s*[:=]?\s*\[\s*\])\b/i;

const RE_EXPLICIT_FAIL_PREFIX =
  /^\s*(?:FAIL(?:ED)?(?:\s*[:\-–—[\](]|\s+[A-Za-z0-9_'"`(])|✖\s+\S|---\s+FAIL:\s+\S|not ok\s+\d+\b)/;

const RE_NONEMPTY_FAIL_SUMMARY =
  /\b(?:FAIL(?:URE)?S?\s*[:=]?\s*\[\s*['"\w({]|fails?\s*[:=]\s*[1-9]\d*)\b/;

const RE_PRINTED_EXCEPTION_OR_PANIC =
  /^(?:Traceback \(most recent call last\):|\s*(?:AssertionError|panic:|thread '[^']+' panicked at)\b)/;

const RE_INLINE_SCRATCH_PROBE_CMD =
  /(?:^|[;&|]\s*)(?:(?:[A-Za-z_]\w*=\S+\s+)*)(?:\S*\/)?(?:python[\d.]*|node|bun|tsx|ruby|perl|go\s+run)\b/;

const RE_STANDARD_TEST_RUNNER_CMD =
  /\b(?:pytest|unittest|vitest|jest|mocha|cargo\s+test|go\s+test|mix\s+test|node\s+[^\n]*--test)\b/;

function stripControlChars(text) {
  return String(text ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

/**
 * Extract explicit soft-failure lines from a command that exited 0.
 */
export function extractProbeSoftFailureLines(outputText) {
  if (typeof outputText !== 'string' || !outputText.trim()) return [];
  const hits = [];
  for (const rawLine of outputText.split(/\r?\n/)) {
    const line = stripControlChars(rawLine).trim();
    if (!line || line.length > 400) continue;
    if (RE_ZERO_FAILURE_LINE.test(line)) continue;
    if (
      RE_EXPLICIT_FAIL_PREFIX.test(line) ||
      RE_NONEMPTY_FAIL_SUMMARY.test(line) ||
      RE_PRINTED_EXCEPTION_OR_PANIC.test(line)
    ) {
      hits.push(line.slice(0, 200));
      if (hits.length >= 6) break;
    }
  }
  return hits;
}

/**
 * Identify whether a successful shell command ran a workbench probe script or inline scratch probe.
 * Returns `{ key, label, isWorkbenchFile, absPath }` or `null`.
 */
export function identifyScratchProbeCommand(command, workbenchDir = null) {
  const cmd = String(command ?? '').trim();
  if (!cmd) return null;
  // Passive file inspection commands (`cat`, `head`, `tail`, `grep`, `ls`, `rm`) are not probe executions;
  // otherwise printing source code that contains `print("FAIL", ...)` would look like a failed run.
  if (/^\s*(?:cat|head|tail|sed|awk|grep|rg|ls|stat|wc|rm|mv|cp|chmod|echo|printf)\b/.test(cmd)) {
    return null;
  }

  if (workbenchDir) {
    const wbNorm = resolve(workbenchDir).replaceAll('\\', '/').replace(/\/+$/, '');
    const escaped = wbNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wbMatch = new RegExp(`${escaped}/([A-Za-z0-9_./-]+\\.[A-Za-z0-9]+)`).exec(cmd.replaceAll('\\', '/'));
    if (wbMatch?.[1]) {
      const rel = posix.normalize(wbMatch[1]).replace(/^\/+/, '');
      if (rel && !rel.startsWith('..')) {
        return {
          key: `workbench/${rel}`,
          label: `workbench/${rel}`,
          isWorkbenchFile: true,
          absPath: resolve(workbenchDir, rel.split('/').join(sep)),
        };
      }
    }
  }

  if (RE_STANDARD_TEST_RUNNER_CMD.test(cmd)) return null;
  if (RE_INLINE_SCRATCH_PROBE_CMD.test(cmd) && (/(?:-[a-z]*[ce]\s|<<)/.test(cmd) || /\bprobe[\w.-]*\b/i.test(cmd))) {
    const probeFile = /\b([A-Za-z0-9_./-]*probe[A-Za-z0-9_.-]*\.[A-Za-z0-9]+)\b/i.exec(cmd)?.[1];
    const key = probeFile ? `probe:${posix.basename(probeFile)}` : 'probe:inline';
    return {
      key,
      label: probeFile ? posix.normalize(probeFile) : 'inline scratch probe',
      isWorkbenchFile: false,
      absPath: null,
    };
  }
  return null;
}

export function createWorkbenchSoftFailureTracker() {
  const unresolved = new Map();
  let holdDelivered = false;

  function reset() {
    unresolved.clear();
    holdDelivered = false;
  }

  function pruneDeletedWorkbenchProbes() {
    for (const [key, item] of unresolved.entries()) {
      if (item.isWorkbenchFile && item.absPath && !existsSync(item.absPath)) {
        unresolved.delete(key);
      }
    }
  }

  function observeCommandResult({
    command = '',
    exitCode = null,
    isError = false,
    outputText = '',
    workbenchDir = null,
    turn = 0,
  } = {}) {
    pruneDeletedWorkbenchProbes();
    const target = identifyScratchProbeCommand(command, workbenchDir);
    if (!target) return null;

    // A non-zero exit is already tracked by normal error/test-failure channels;
    // a clean exit (0) either records soft-failure output or clears an earlier soft-failure on that probe.
    if (isError || (exitCode !== null && exitCode !== 0)) {
      return null;
    }

    const failureLines = extractProbeSoftFailureLines(outputText);
    if (failureLines.length === 0) {
      unresolved.delete(target.key);
      return { cleared: true, key: target.key };
    }

    if (!unresolved.has(target.key) && unresolved.size >= MAX_TRACKED_SOFT_PROBES) {
      unresolved.delete(unresolved.keys().next().value);
    }
    const record = {
      key: target.key,
      label: target.label,
      isWorkbenchFile: target.isWorkbenchFile,
      absPath: target.absPath,
      turn,
      failureCount: failureLines.length,
      failureLines,
    };
    unresolved.set(target.key, record);
    return { recorded: true, record };
  }

  function evaluate() {
    pruneDeletedWorkbenchProbes();
    return {
      unresolvedProbes: [...unresolved.values()],
      holdDelivered,
    };
  }

  function peekFinishHold(snapshot = evaluate()) {
    if (holdDelivered) return null;
    const list = snapshot?.unresolvedProbes ?? [];
    if (list.length === 0) return null;

    const lines = [
      '[workbench-soft-failure-guard] Scratch or workbench probe execution(s) exited with code 0 while printing failure output that has not yet passed cleanly:',
    ];
    for (const item of list.slice(0, 3)) {
      const sample = item.failureLines.slice(0, 2).map((l) => JSON.stringify(l)).join('; ');
      lines.push(`- ${item.label} (turn ${item.turn}): ${sample}`);
    }
    lines.push(
      'Inspect the failing probe case against the specification, fix the underlying production bug (or correct an invalid probe setup), and re-run the probe cleanly before completing.',
    );
    return lines.join('\n');
  }

  function markFinishHoldDelivered() {
    holdDelivered = true;
  }

  function getState() {
    return {
      unresolvedKeys: [...unresolved.keys()],
      holdDelivered,
    };
  }

  return {
    reset,
    observeCommandResult,
    evaluate,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

/**
 * Privacy-preserving reviewer audit block for unresolved soft-failing probes.
 * Workbench probes report only basename/turn/count (no raw lines outside checkout).
 */
export function formatWorkbenchSoftFailureAuditBlock(snapshot) {
  const list = snapshot?.unresolvedProbes ?? [];
  if (list.length === 0) return '';
  const lines = [
    'Unresolved scratch/workbench probe soft-failures (exited 0 while printing explicit failure markers and never re-ran cleanly — independently verify the affected edge cases against <spec>):',
  ];
  for (const item of list.slice(0, 4)) {
    const safeName = item.isWorkbenchFile
      ? `workbench/${basename(item.label)}`
      : item.label;
    lines.push(
      `- ${safeName} (turn ${item.turn}): ${item.failureCount} failure marker line(s) printed on exit 0`,
    );
  }
  return lines.join('\n');
}
