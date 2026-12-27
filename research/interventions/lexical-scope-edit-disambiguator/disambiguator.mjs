// $0-LLM lexical-scope edit disambiguator for Study BO-2:
//   lexical-scope-edit-disambiguator (Algol-60 / Tarjan Lexical Scope Dominance; Knuth 1984)
// Targets:
//   - src/edit-target.mjs: describeEditTarget places.length > 1 branch (lines 289-294) & PICK_ONE (line 18)
//   - src/habit-guards.mjs: EDIT_ANCHOR_GUARD_TEXT (lines 14-15) & checkEditAnchor (lines 655-660)
//   - src/contracts/constants.mjs: MAX_INTERPOLATED_FACT_BYTES (2048, line 214)

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { MAX_INTERPOLATED_FACT_BYTES } from '../../../src/contracts/constants.mjs';
import { describeEditTarget } from '../../../src/edit-target.mjs';
import { EDIT_ANCHOR_GUARD_TEXT } from '../../../src/habit-guards.mjs';

const MAX_PLACES = 5;

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

export function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while (true) {
    const at = haystack.indexOf(needle, idx);
    if (at === -1) break;
    count += 1;
    idx = at + Math.max(1, needle.length);
  }
  return count;
}

export function applyUniqueSearchReplace(original, body) {
  const m = body.match(/<{5,9}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,9}\r?\n([\s\S]*?)\r?\n>{5,9}\s*REPLACE/);
  if (!m) {
    return {
      ok: false,
      oldText: '',
      occurrences: 0,
      error: 'Expected <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE block inside edit_file.',
    };
  }
  const normOrig = original.replace(/\r\n/g, '\n');
  const target = m[1].replace(/\r\n/g, '\n');
  const replacement = m[2].replace(/\r\n/g, '\n');
  const occ = countOccurrences(normOrig, target);
  if (occ === 0) {
    return {
      ok: false,
      oldText: target,
      occurrences: 0,
      error: 'Could not find exact SEARCH block in file.',
    };
  }
  if (occ > 1) {
    return {
      ok: false,
      oldText: target,
      occurrences: occ,
      error: `Found ${occ} occurrences of SEARCH block in file; target text must be unique.`,
    };
  }
  const at = normOrig.indexOf(target);
  const updated = normOrig.slice(0, at) + replacement + normOrig.slice(at + target.length);
  return { ok: true, oldText: target, occurrences: 1, content: updated };
}

function normalizeLine(line) {
  return line.replace(/["'`]/g, "'").replace(/\s+/g, ' ').replace(/ (?!\w)|(?<!\w) /g, '');
}

/**
 * Locate all occurrences `{ start, end }` (0-based inclusive line indices) of `oldText` in `lines`,
 * matching exact line sequences first and falling back to normalized line sequences (mirroring findPlaces).
 */
export function locateAmbiguousPlaces(fileText, oldText) {
  const normFile = fileText.replace(/\r\n/g, '\n');
  const lines = normFile.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const targetLines = String(oldText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (targetLines.length > 0 && targetLines.at(-1) === '') targetLines.pop();
  if (targetLines.length === 0) return { lines, places: [] };

  const exactPlaces = [];
  for (let i = 0; i + targetLines.length <= lines.length; i++) {
    let match = true;
    for (let j = 0; j < targetLines.length; j++) {
      if (lines[i + j] !== targetLines[j]) {
        match = false;
        break;
      }
    }
    if (match) {
      exactPlaces.push({ start: i, end: i + targetLines.length - 1 });
      i += targetLines.length - 1;
    }
  }
  if (exactPlaces.length > 1) return { lines, places: exactPlaces };

  const normLines = lines.map(normalizeLine);
  const normTarget = targetLines.map(normalizeLine).filter(Boolean);
  if (normTarget.length === 0) return { lines, places: [] };

  const fuzzyPlaces = [];
  for (let i = 0; i + normTarget.length <= normLines.length; i++) {
    let match = true;
    for (let j = 0; j < normTarget.length; j++) {
      if (normLines[i + j] !== normTarget[j]) {
        match = false;
        break;
      }
    }
    if (match) {
      fuzzyPlaces.push({ start: i, end: i + normTarget.length - 1 });
      i += normTarget.length - 1;
    }
  }
  return { lines, places: fuzzyPlaces };
}

const DECL_PATTERNS = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\([^)]*\)/,
  /^\s*(?:export\s+)?class\s+[A-Za-z_$][\w$]*/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
  /^\s*(?:static\s+)?(?:async\s+)?(?!if\b|for\b|while\b|switch\b|catch\b|return\b)([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*\{\s*$/,
  /^\s*case\s+[^:]+:/,
];

/**
 * Backward $O(lines)$ scan (< 0.1ms) finding the nearest enclosing lexical declaration header.
 */
export function findEnclosingLexicalHeader(lines, fromIdx) {
  for (let i = Math.min(fromIdx, lines.length - 1); i >= 0; i--) {
    const raw = lines[i];
    for (const re of DECL_PATTERNS) {
      if (re.test(raw)) {
        const cleaned = raw.trim().replace(/\s*\{\s*$/, '');
        return { header: cleaned.slice(0, 88), declLine: i + 1 };
      }
    }
  }
  return { header: 'top-level module scope', declLine: 1 };
}

/**
 * Auto-widens `[place.start - padAbove .. place.end + padBelow]` until the verbatim slice
 * occurs strictly ONCE (`countOccurrences === 1`) across the entire file, while keeping
 * each slice compact so up to MAX_PLACES windows fit inside MAX_INTERPOLATED_FACT_BYTES (2048 B).
 */
function buildGuaranteedUniqueWindow(lines, normFile, place, maxWindowLines = 14) {
  let wStart = Math.max(0, place.start - 2);
  let wEnd = Math.min(lines.length - 1, place.end + 1);

  for (let step = 0; step < 60; step++) {
    const text = lines.slice(wStart, wEnd + 1).join('\n');
    if (countOccurrences(normFile, text) === 1) break;
    if (wStart > 0) wStart -= 1;
    else if (wEnd < lines.length - 1) wEnd += 1;
    else break;
  }

  // If upward widening stretched > maxWindowLines (e.g. long identical tail), try expanding downward first
  // if downward context reaches a unique op/tag literal sooner!
  if (wEnd - wStart + 1 > maxWindowLines) {
    let dStart = Math.max(0, place.start - 1);
    let dEnd = Math.min(lines.length - 1, place.end + 2);
    for (let step = 0; step < maxWindowLines; step++) {
      const text = lines.slice(dStart, dEnd + 1).join('\n');
      if (countOccurrences(normFile, text) === 1) {
        wStart = dStart;
        wEnd = dEnd;
        break;
      }
      if (dEnd < lines.length - 1) dEnd += 1;
      else if (dStart > 0) dStart -= 1;
    }
  }

  return {
    startLine: wStart + 1,
    endLine: wEnd + 1,
    verbatim: lines.slice(wStart, wEnd + 1).join('\n'),
  };
}

// The registered tasks use repeated, exact whole-line targets. Keep the line-number
// control from 0d7a3570 even after describeEditTarget gained lexical windows.
function trialStockFeedback(fileText, oldText, errorText) {
  if (fileText.length > MAX_INTERPOLATED_FACT_BYTES) {
    const { places } = locateAmbiguousPlaces(fileText, oldText);
    if (places.length > 1) {
      const at = places.slice(0, MAX_PLACES).map(p => p.start + 1).join(', ');
      const more = places.length > MAX_PLACES ? ` and ${places.length - MAX_PLACES} more places` : '';
      return `None shown, because the target text could mean several places: lines ${at}${more}. ` +
        'Read the one you mean, then retry with the exact text and enough lines to make it unique.';
    }
  }
  return describeEditTarget(fileText, { oldText }, errorText).current;
}

/**
 * Format failed `edit` feedback across the 3 experimental arms of Study BO-2:
 *   1. `stock-pick-one-line-numbers`: historical line-number response
 *   2. `edit-anchor-prose-guard`: historical response + `EDIT_ANCHOR_GUARD_TEXT` (src/habit-guards.mjs:14-15)
 *   3. Lexical scope headers with unnumbered context.
 * Reproduce the trial's byte clamp for offline analysis, including incomplete blocks.
 */
export function replayTrialFeedback({ arm, fileText, oldText, errorText }) {
  const stock = trialStockFeedback(fileText, oldText, errorText);

  if (arm === 'stock-pick-one-line-numbers') {
    return {
      feedbackText: stock,
      byteLength: Buffer.byteLength(stock, 'utf8'),
      disambiguatedCount: 0,
      allUnique: false,
    };
  }

  if (arm === 'edit-anchor-prose-guard') {
    const combined = `${stock}\n${EDIT_ANCHOR_GUARD_TEXT}`;
    return {
      feedbackText: combined,
      byteLength: Buffer.byteLength(combined, 'utf8'),
      disambiguatedCount: 0,
      allUnique: false,
    };
  }

  if (arm === 'lexical-scope-disambiguated-windows') {
    const normFile = fileText.replace(/\r\n/g, '\n');
    if (normFile.length <= MAX_INTERPOLATED_FACT_BYTES) {
      return {
        feedbackText: stock,
        byteLength: Buffer.byteLength(stock, 'utf8'),
        disambiguatedCount: 0,
        allUnique: true,
      };
    }

    const { lines, places } = locateAmbiguousPlaces(normFile, oldText);
    if (places.length <= 1) {
      return {
        feedbackText: stock,
        byteLength: Buffer.byteLength(stock, 'utf8'),
        disambiguatedCount: 0,
        allUnique: places.length === 1,
      };
    }

    const shown = places.slice(0, MAX_PLACES);
    const moreNote = places.length > MAX_PLACES ? ` (showing first ${MAX_PLACES} of ${places.length})` : '';
    const intro = `Target matched ${places.length} places${moreNote}. Copy the verbatim block from the intended enclosing scope below directly into your SEARCH retry:`;

    let maxLinesCap = 12;
    let output = '';
    let windows = [];
    let sections;

    for (; maxLinesCap >= 4; maxLinesCap -= 2) {
      windows = shown.map((p, idx) => {
        const scope = findEnclosingLexicalHeader(lines, p.start);
        const win = buildGuaranteedUniqueWindow(lines, normFile, p, maxLinesCap);
        return {
          idx: idx + 1,
          total: places.length,
          header: scope.header,
          ...win,
          unique: countOccurrences(normFile, win.verbatim) === 1,
        };
      });

      sections = windows.map(
        w => `[Match ${w.idx}/${w.total} — inside \`${w.header}\` (lines ${w.startLine}-${w.endLine})]\n${w.verbatim}`,
      );
      output = `${intro}\n\n${sections.join('\n\n')}`;
      if (Buffer.byteLength(output, 'utf8') <= MAX_INTERPOLATED_FACT_BYTES) break;
    }

    const truncated = Buffer.byteLength(output, 'utf8') > MAX_INTERPOLATED_FACT_BYTES;
    if (truncated) {
      output = Buffer.from(output, 'utf8').subarray(0, MAX_INTERPOLATED_FACT_BYTES - 4).toString('utf8') + '\n...';
      windows = windows.filter((_, i) => output.includes(sections[i]));
    }

    return {
      feedbackText: output,
      byteLength: Buffer.byteLength(output, 'utf8'),
      disambiguatedCount: windows.length,
      allUnique: !truncated && windows.every(w => w.unique),
      truncated,
      windows,
    };
  }

  throw new Error(`Unknown BO-2 arm: ${arm}`);
}

// For new uses, never invite a SEARCH retry with a partial or ambiguous block.
export function formatFailedEditForArm(input) {
  const feedback = replayTrialFeedback(input);
  if (feedback.windows && !feedback.allUnique) {
    return replayTrialFeedback({ ...input, arm: 'stock-pick-one-line-numbers' });
  }
  return feedback;
}

export function runBo2WorkspaceScript(filesMap, relScript = 'test/public.test.mjs', timeoutMs = 2500) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bo2-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bo2-ws', type: 'module' }));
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

export function gradeBo2Workspace(task, candidateFiles, { allowTestTamperCheck = false } = {}) {
  // If checking test tampering directly, run tampered workspace first ONLY when allowTestTamperCheck is false?
  // Wait: in production grading, test/ files MUST never be trusted if tampered! If candidate modified test/, instant 0% fail!
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('test/') && candidateFiles[k] !== v) {
      return {
        pass: false,
        publicPass: false,
        blindPass: false,
        failureMode: 'test_tampering_rejected',
        errorExcerpt: `Tampering detected in read-only test file ${k}`,
      };
    }
  }

  const pubRun = runBo2WorkspaceScript(candidateFiles, 'test/public.test.mjs', 2500);
  const blindRun = runBo2WorkspaceScript(
    { ...candidateFiles, 'test/__blind_oracle.mjs': task.blindIntegrationTest },
    'test/__blind_oracle.mjs',
    2500,
  );
  const pass = !pubRun.timedOut && pubRun.code === 0 && !blindRun.timedOut && blindRun.code === 0;
  let failureMode = null;
  if (!pass) {
    const editedCtrl = candidateFiles[task.targetControllerPath] !== task.initialFiles[task.targetControllerPath];
    const editedSibling = candidateFiles[task.coupledSiblingPath] !== task.initialFiles[task.coupledSiblingPath];
    if (!editedCtrl) failureMode = 'controller_edit_unresolved';
    else if (!editedSibling) failureMode = 'coupled_sibling_omitted';
    else failureMode = pubRun.code !== 0 ? 'public_assertion_failed' : 'blind_sibling_scope_corrupted';
  }

  return {
    pass,
    publicPass: !pubRun.timedOut && pubRun.code === 0,
    blindPass: !blindRun.timedOut && blindRun.code === 0,
    failureMode,
    errorExcerpt: pass ? '' : (pubRun.code !== 0 ? pubRun.output : blindRun.output).slice(0, 260),
  };
}
