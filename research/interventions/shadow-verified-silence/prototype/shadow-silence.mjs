// Study 1 Prototype: Shadow-Verified Silence (Static-Suspect -> Dynamic-Suppress).
//
// Compares immediate mid-edit static guard delivery against buffering static suspicions
// silently while running background shadow affected tests + Node V8 diff coverage:
// - If shadow affected tests PASS and every suspected edited line/seam is executed -> 0 bytes!
// - If shadow tests FAIL or a suspected edited line has 0% V8 execution -> 1-shot finish hold
//   combining the static suspicion with concrete dynamic evidence.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildWorkspaceProgramGraph,
  captureChangedLinesFromGit,
  createBackgroundFactsWorker,
  findCrossFileImpacts,
} from '../../background-trajectory-facts/prototype/background-facts.mjs';

export const MID_EDIT_STATIC_MARK = '[modulator: mid-edit-static-guard]';
export const SHADOW_SILENCE_MARK = '[modulator: shadow-verified-silence]';

/**
 * Lightweight static-guard detector simulating Modulator's synchronous post-edit guards
 * (caller return/arity impact, zero-import HTTP/pub-sub seams, new throw/error contracts,
 * and dynamic SQL/shell/path template sinks).
 */
export function detectStaticSuspicions(cwd, editedRelPath) {
  const graph = buildWorkspaceProgramGraph(cwd);
  const impacts = findCrossFileImpacts(graph, [editedRelPath], { maxDepth: 3 });
  const abs = join(cwd, editedRelPath);
  const src = existsSync(abs) ? readFileSync(abs, 'utf8') : '';
  const suspicions = [];

  for (const imp of impacts.slice(0, 6)) {
    suspicions.push({
      kind: imp.kind === 'symbol_caller' ? 'caller_contract' : imp.kind,
      file: imp.file,
      line: imp.line,
      editedFile: editedRelPath,
      symbol: imp.symbol,
      detail: `${imp.file}:${imp.line} consumes ${imp.symbol} (${imp.hops}-hop): ${imp.excerpt}`,
    });
  }

  // Static heuristic: newly present throw / Error or template literal SQL/path interpolation
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (/\bthrow\s+new\s+\w*Error\b/.test(ln)) {
      suspicions.push({
        kind: 'exception_contract',
        file: editedRelPath,
        line: i + 1,
        editedFile: editedRelPath,
        symbol: 'throw',
        detail: `${editedRelPath}:${i + 1} throws an exception; verify callers handle it and error paths are tested.`,
      });
    }
    if (/(?:ORDER\s+BY|SELECT\s+.*FROM|path\.join|execSync)\s*[(`].*\$\{/.test(ln)) {
      suspicions.push({
        kind: 'sink_interpolation',
        file: editedRelPath,
        line: i + 1,
        editedFile: editedRelPath,
        symbol: 'interpolation',
        detail: `${editedRelPath}:${i + 1} interpolates a value into a sensitive sink; verify allowlist/sanitization.`,
      });
    }
  }
  return suspicions;
}

/**
 * Format immediate mid-edit static guard warning (active control mirroring synchronous guards).
 */
export function formatMidEditStaticGuard(suspicions) {
  if (!suspicions || suspicions.length === 0) return null;
  const rows = suspicions.slice(0, 5).map((s) => `- [${s.kind}] ${s.detail}`);
  return [
    `${MID_EDIT_STATIC_MARK} Static post-edit check flagged ${suspicions.length} potential contract/caller risk(s):`,
    ...rows,
    'Inspect affected callers/consumers and verify error/boundary handling.',
  ].join('\n');
}

/**
 * Create a Shadow-Verified Silence controller for a build session.
 * Buffers static suspicions silently on edit (0 mid-edit bytes), schedules shadow affected-test
 * execution + V8 diff coverage in the background, and suppresses all suspicions at finish when
 * shadow tests pass with 100% diff-line execution.
 */
export function createShadowVerifiedSilenceController({ cwd, debounceMs = 0 } = {}) {
  const bufferedSuspicions = new Map(); // editedFile -> suspicion[]
  const worker = createBackgroundFactsWorker({ cwd, debounceMs, shadowTests: true });
  const editedFiles = new Set();

  function onEdit(relPath, readDirectory = null, verifiedTestFiles = null) {
    editedFiles.add(relPath);
    const sus = detectStaticSuspicions(cwd, relPath);
    bufferedSuspicions.set(relPath, sus);
    worker.scheduleForEdit({
      editedFiles: [...editedFiles],
      readDirectory,
      verifiedTestFiles,
    });
    return { midEditNote: null, bufferedCount: sus.length };
  }

  async function evaluateAtFinish({ readDirectory = null, verifiedTestFiles = null } = {}) {
    if (editedFiles.size === 0) return { hold: false, reason: null, snapshot: null, suppressed: 0 };
    const changedLines = captureChangedLinesFromGit(cwd);
    const snapshot = await worker.consumeAtFinish({
      editedFiles: [...editedFiles],
      changedLinesByFile: changedLines,
      readDirectory,
      verifiedTestFiles,
    });

    const allSuspicions = [...bufferedSuspicions.values()].flat();
    const shadow = snapshot?.shadow ?? { status: 'skipped', failedTests: [], unexecutedDiffLines: [], ranTests: [] };

    // Dynamic Suppression Rule:
    // If shadow affected tests ran and PASSED, and EVERY edited executable line was hit by V8 coverage,
    // suppress all buffered static suspicions -> 0 bytes, 0 finish holds!
    const shadowVerifiedClean =
      shadow.status === 'passed' &&
      (shadow.ranTests?.length ?? 0) > 0 &&
      (shadow.unexecutedDiffLines?.length ?? 0) === 0;

    if (shadowVerifiedClean) {
      return {
        hold: false,
        reason: null,
        snapshot,
        suppressed: allSuspicions.length,
        totalBuffered: allSuspicions.length,
      };
    }

    const parts = [];
    if (shadow.status === 'failed' && shadow.failedTests?.length > 0) {
      parts.push(
        'Dynamic shadow test failures (reproduced on current revision):',
        ...shadow.failedTests.map((f) => `- ${f.tests.join(', ')} (exit ${f.exitCode}):\n  ${f.excerpt.replace(/\n/g, '\n  ')}`),
      );
      const relevantCallers = (snapshot?.unreadCallers ?? []).slice(0, 4);
      if (relevantCallers.length > 0) {
        parts.push(
          'Related unread callers/seam consumers:',
          ...relevantCallers.map((c) => `- ${c.file}:${c.line} (${c.symbol}): ${c.excerpt}`),
        );
      }
    }

    if (shadow.unexecutedDiffLines?.length > 0) {
      parts.push(
        'Edited executable lines with 0% V8 shadow execution (untested branch/guard):',
        ...shadow.unexecutedDiffLines.slice(0, 4).map((e) =>
          `- ${e.file} lines ${e.lines.slice(0, 6).join(', ')}: ${e.excerpts.slice(0, 2).map((x) => `L${x.line}: ${x.text}`).join(' | ')}`,
        ),
      );
      // Attach any buffered static suspicion that sits on an unexecuted line!
      const unexecByFile = new Map(shadow.unexecutedDiffLines.map((e) => [e.file, new Set(e.lines)]));
      const unverifiedSus = allSuspicions.filter((s) => unexecByFile.get(s.file)?.has(s.line));
      if (unverifiedSus.length > 0) {
        parts.push(
          'Buffered static suspicions on unexecuted lines:',
          ...unverifiedSus.slice(0, 4).map((s) => `- [${s.kind}] ${s.detail}`),
        );
      }
    }

    if (parts.length === 0) {
      return { hold: false, reason: null, snapshot, suppressed: allSuspicions.length, totalBuffered: allSuspicions.length };
    }

    const reason = [
      `${SHADOW_SILENCE_MARK} Dynamic shadow verification confirmed unresolved issue(s) (${snapshot?.cacheHit ? 'warm cache' : 'fresh'}, ${snapshot?.finishWaitMs ?? 0}ms):`,
      ...parts,
      'Fix the failing/untested paths and re-verify before finishing.',
    ].join('\n');

    return {
      hold: true,
      reason,
      snapshot,
      suppressed: 0,
      totalBuffered: allSuspicions.length,
    };
  }

  function dispose() {
    worker.dispose();
  }

  return { onEdit, evaluateAtFinish, getStats: () => worker.getStats(), dispose };
}
