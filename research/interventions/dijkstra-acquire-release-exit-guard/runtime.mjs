/**
 * Clean Multi-Turn JSON Tool-Calling Runtime & $0-LLM (< 2ms) Dijkstra Acquire-Release
 * Control-Flow Exit-Symmetry Slicer for Study CA-2 (`dijkstra-acquire-release-exit-guard`).
 *
 * Targets `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs` (lines 1632-1674).
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  extractBalancedJsonValues,
  normalizePosix,
  parseJsonActionCalls,
} from '../second-look-const-and-barrel-cone/runtime.mjs';

export { extractBalancedJsonValues, normalizePosix, parseJsonActionCalls };

const TX_ACQUIRE_RE =
  /\b((?:begin|start|open)(?:Tx|Transaction)[A-Za-z0-9_$]*)\s*\(|([A-Za-z_$][\w$]*\.(?:beginTx|beginTransaction|startTransaction))\s*\(/g;
const TX_COMMIT_RE =
  /\b(commit(?:Tx|Transaction)?[A-Za-z0-9_$]*)\s*\(|([A-Za-z_$][\w$]*\.(?:commit|commitTx|commitTransaction))\s*\(/g;
const TX_ROLLBACK_RE =
  /\b((?:rollback|abort)(?:Tx|Transaction)?[A-Za-z0-9_$]*)\s*\(|([A-Za-z_$][\w$]*\.(?:rollback|rollbackTx|rollbackTransaction|abortTx|abortTransaction))\s*\(/g;

const RES_ACQUIRE_RE =
  /\b((?:acquire|lock|takeLease|checkout|borrow|rent|enter|reserveSlot|markInflight|allocateStaging|openHandle)[A-Za-z0-9_$]*)\s*\(|([A-Za-z_$][\w$]*\.(?:acquire|lock|checkout|borrow|enter|reserveSlot|markInflight))\s*\(/g;
const RES_RELEASE_RE =
  /\b((?:release|unlock|dropLease|checkin|returnClient|leave|freeSlot|clearInflight|cleanupStaging|closeHandle|dispose)[A-Za-z0-9_$]*)\s*\(|([A-Za-z_$][\w$]*\.(?:release|unlock|checkin|leave|freeSlot|clearInflight|cleanup|close|dispose))\s*\(/g;

/**
 * Replace comments and string literal interiors with spaces while preserving `\n` and
 * exact character offsets so every offset maps 1-to-1 to `rawSource`.
 */
function maskCommentsAndStrings(rawSource) {
  const chars = [...rawSource];
  let i = 0;
  const n = chars.length;
  while (i < n) {
    const c = chars[i];
    const next = chars[i + 1];
    if (c === '/' && next === '/') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < n && chars[i] !== '\n') {
        chars[i] = ' ';
        i += 1;
      }
      continue;
    }
    if (c === '/' && next === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < n && !(chars[i] === '*' && chars[i + 1] === '/')) {
        if (chars[i] !== '\n') chars[i] = ' ';
        i += 1;
      }
      if (i < n) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
      }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i += 1;
      while (i < n && chars[i] !== quote) {
        if (chars[i] === '\\' && i + 1 < n) {
          if (chars[i] !== '\n') chars[i] = ' ';
          i += 1;
          if (chars[i] !== '\n') chars[i] = ' ';
          i += 1;
          continue;
        }
        if (chars[i] !== '\n') chars[i] = ' ';
        i += 1;
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return chars.join('');
}

function findMatchingDelim(masked, openIdx, openChar, closeChar) {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i += 1) {
    if (masked[i] === openChar) depth += 1;
    else if (masked[i] === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineAtOffset(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

function extractFunctions(rawSource, masked) {
  const fns = [];
  const fnRe =
    /(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(|(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g;
  let m;
  while ((m = fnRe.exec(masked)) !== null) {
    const fnName = m[1] || m[2];
    const openParen = masked.indexOf('(', m.index);
    if (openParen < 0) continue;
    const closeParen = findMatchingDelim(masked, openParen, '(', ')');
    if (closeParen < 0) continue;
    let cursor = closeParen + 1;
    while (cursor < masked.length && /\s/.test(masked[cursor])) cursor += 1;
    if (masked.slice(cursor, cursor + 2) === '=>') {
      cursor += 2;
      while (cursor < masked.length && /\s/.test(masked[cursor])) cursor += 1;
    }
    if (masked[cursor] !== '{') continue;
    const closeBrace = findMatchingDelim(masked, cursor, '{', '}');
    if (closeBrace < 0) continue;
    fns.push({
      fnName,
      bodyStart: cursor,
      bodyEnd: closeBrace + 1,
    });
  }
  return fns;
}

function parseTryConstructsInBody(maskedBody) {
  const constructs = [];
  const tryRe = /\btry\b/g;
  let m;
  while ((m = tryRe.exec(maskedBody)) !== null) {
    let cur = m.index + 3;
    while (cur < maskedBody.length && /\s/.test(maskedBody[cur])) cur += 1;
    if (maskedBody[cur] !== '{') continue;
    const tryStart = cur;
    const tryEnd = findMatchingDelim(maskedBody, tryStart, '{', '}');
    if (tryEnd < 0) continue;

    let after = tryEnd + 1;
    while (after < maskedBody.length && /\s/.test(maskedBody[after])) after += 1;

    let catchStart = null;
    let catchEnd = null;
    if (maskedBody.slice(after, after + 5) === 'catch' && !/[\w$]/.test(maskedBody[after + 5] ?? '')) {
      after += 5;
      while (after < maskedBody.length && /\s/.test(maskedBody[after])) after += 1;
      if (maskedBody[after] === '(') {
        const cp = findMatchingDelim(maskedBody, after, '(', ')');
        if (cp < 0) continue;
        after = cp + 1;
        while (after < maskedBody.length && /\s/.test(maskedBody[after])) after += 1;
      }
      if (maskedBody[after] === '{') {
        catchStart = after;
        catchEnd = findMatchingDelim(maskedBody, catchStart, '{', '}');
        if (catchEnd < 0) continue;
        after = catchEnd + 1;
        while (after < maskedBody.length && /\s/.test(maskedBody[after])) after += 1;
      }
    }

    let finallyStart = null;
    let finallyEnd = null;
    if (
      maskedBody.slice(after, after + 7) === 'finally' &&
      !/[\w$]/.test(maskedBody[after + 7] ?? '')
    ) {
      after += 7;
      while (after < maskedBody.length && /\s/.test(maskedBody[after])) after += 1;
      if (maskedBody[after] === '{') {
        finallyStart = after;
        finallyEnd = findMatchingDelim(maskedBody, finallyStart, '{', '}');
        if (finallyEnd < 0) continue;
      }
    }

    constructs.push({
      keywordIdx: m.index,
      tryStart,
      tryEnd: tryEnd + 1,
      catchStart,
      catchEnd: catchEnd !== null ? catchEnd + 1 : null,
      finallyStart,
      finallyEnd: finallyEnd !== null ? finallyEnd + 1 : null,
    });
  }
  return constructs;
}

/**
 * Ignore `return` / `throw` / `await` nested inside inner function/arrow callbacks
 * (`items.map((x) => { return x; })`) so callback returns are never confused with outer exits!
 */
function maskNestedCallbacks(maskedBody) {
  const chars = [...maskedBody];
  // Mask inner `function ... (...) { ... }` and `(...) => { ... }` blocks inside `maskedBody.slice(1, -1)`
  const innerRe = /\bfunction\b[^{]*\{|\([^()]*\)\s*=>\s*\{|[A-Za-z_$][\w$]*\s*=>\s*\{/g;
  let m;
  while ((m = innerRe.exec(maskedBody)) !== null) {
    if (m.index === 0) continue;
    const braceIdx = maskedBody.indexOf('{', m.index);
    if (braceIdx <= 0) continue;
    const closeIdx = findMatchingDelim(maskedBody, braceIdx, '{', '}');
    if (closeIdx < 0) continue;
    for (let k = braceIdx + 1; k < closeIdx; k += 1) {
      if (chars[k] !== '\n') chars[k] = ' ';
    }
  }
  return chars.join('');
}

function enclosingBlockStart(maskedBody, idx) {
  let depth = 0;
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (maskedBody[i] === '}') depth += 1;
    else if (maskedBody[i] === '{') {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return 0;
}

function hasMatchInRange(regex, text, start, end) {
  const slice = text.slice(start, end);
  const rx = new RegExp(regex.source, regex.flags);
  return rx.test(slice);
}

function firstMatches(regex, text) {
  const rx = new RegExp(regex.source, regex.flags);
  const out = [];
  let m;
  while ((m = rx.exec(text)) !== null) {
    out.push({
      index: m.index,
      sym: (m[1] || m[2] || '').trim(),
    });
  }
  return out;
}

function resolveImportedThrowingHelpers(editedPath, rawSource, filesMap) {
  const throwingLocals = new Map(); // localFn -> { file, line }
  for (const m of rawSource.matchAll(
    /(?:^|\n)[ \t]*import[ \t]+\{([^}]*)\}[ \t]+from[ \t]+['"](\.[^'"]+)['"]/g,
  )) {
    const dir = editedPath.includes('/') ? editedPath.slice(0, editedPath.lastIndexOf('/')) : '';
    const target = normalizePosix(posix.join(dir, m[2].trim()));
    if (!filesMap.has(target) || target.includes('/infra/')) continue;
    const tSrc = filesMap.get(target) ?? '';
    const tMasked = maskCommentsAndStrings(tSrc);
    const tFns = extractFunctions(tSrc, tMasked);
    for (const part of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (!orig) continue;
      const fnDef = tFns.find((f) => f.fnName === orig);
      if (!fnDef) continue;
      const fnBody = tMasked.slice(fnDef.bodyStart, fnDef.bodyEnd);
      if (/\bthrow\b/.test(fnBody)) {
        throwingLocals.set(alias || orig, {
          file: target,
          line: lineAtOffset(tSrc, fnDef.bodyStart),
        });
      }
    }
  }
  return throwingLocals;
}

function resolveCollaboratorLockInvariant(editedPath, nextText, acqSym, filesMap) {
  const baseSym = acqSym.includes('.') ? acqSym.split('.').pop() : acqSym;
  const receiverSym = acqSym.includes('.') ? acqSym.split('.')[0] : null;

  const candidateFiles = [];
  for (const m of nextText.matchAll(
    /(?:^|\n)[ \t]*import[ \t]+\{([^}]*)\}[ \t]+from[ \t]+['"](\.[^'"]+)['"]/g,
  )) {
    const dir = editedPath.includes('/') ? editedPath.slice(0, editedPath.lastIndexOf('/')) : '';
    const resolved = normalizePosix(posix.join(dir, m[2].trim()));
    if (!filesMap.has(resolved)) continue;
    const importedNames = m[1]
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/))
      .map(([orig, local]) => ({ orig: orig?.trim(), local: (local || orig)?.trim() }));
    if (
      importedNames.some((x) => x.local === baseSym || x.orig === baseSym || x.local === receiverSym)
    ) {
      candidateFiles.unshift(resolved);
    } else if (resolved.includes('/infra/')) {
      candidateFiles.push(resolved);
    }
  }

  for (const [p] of [...filesMap.entries()].sort()) {
    if (p !== editedPath && p.includes('/infra/') && !candidateFiles.includes(p)) {
      candidateFiles.push(p);
    }
  }

  for (const p of candidateFiles) {
    const src = filesMap.get(p) ?? '';
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const t = lines[i].trim();
      if (/throw\s+new\s+\w*Error\s*\(/.test(t)) {
        // If `if (...) throw new Error(...)` spans 2 lines, show the condition + throw
        const prev = i > 0 ? lines[i - 1].trim() : '';
        const combined =
          !/^if\s*\(/.test(t) && /^if\s*\(/.test(prev) ? `${prev} ${t}` : t;
        const lineNum = !/^if\s*\(/.test(t) && /^if\s*\(/.test(prev) ? i : i + 1;
        return {
          file: p,
          line: lineNum,
          snippet: combined.slice(0, 110),
        };
      }
    }
  }
  return null;
}

/**
 * $0-LLM (< 2ms) Dijkstra Acquire-Release Path-Symmetry Slicer.
 */
export function detectDijkstraAcquireReleaseBypass(nextText, editedPath, filesMap) {
  if (!editedPath || !/\.[cm]?[jt]sx?$/i.test(editedPath) || /(?:^|\/)test\//i.test(editedPath)) {
    return { triggered: false, hits: [], sliceNote: null };
  }

  const raw = String(nextText ?? '');
  const rawLines = raw.split('\n');
  const masked = maskCommentsAndStrings(raw);
  const fns = extractFunctions(raw, masked);
  const importedThrowers = resolveImportedThrowingHelpers(editedPath, raw, filesMap);
  const throwerNames = [...importedThrowers.keys()];
  const throwerCallRe =
    throwerNames.length > 0
      ? new RegExp(`\\b(${throwerNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*\\(`, 'g')
      : null;
  const hits = [];

  for (const fn of fns) {
    const bodyMaskedRaw = masked.slice(fn.bodyStart, fn.bodyEnd);
    const bodyMasked = maskNestedCallbacks(bodyMaskedRaw);
    const tries = parseTryConstructsInBody(bodyMasked);

    const txAcquires = firstMatches(TX_ACQUIRE_RE, bodyMasked);
    const resAcquires = firstMatches(RES_ACQUIRE_RE, bodyMasked);

    // 1. Check Transaction acquire -> commit/rollback symmetry
    for (const acq of txAcquires) {
      const commits = firstMatches(TX_COMMIT_RE, bodyMasked).filter((c) => c.index > acq.index);
      const rollbacks = firstMatches(TX_ROLLBACK_RE, bodyMasked).filter((r) => r.index > acq.index);
      if (commits.length === 0 && rollbacks.length === 0) continue;

      const firstCleanup = [...commits, ...rollbacks].sort((a, b) => a.index - b.index)[0];
      const acqLineEnd = bodyMasked.indexOf('\n', acq.index);
      const scanStart = acqLineEnd >= 0 ? acqLineEnd + 1 : acq.index + acq.sym.length;

      // Check covering `try` with `finally` rollback
      const hasFinallyRollback = tries.some((tf) => {
        if (tf.finallyStart === null) return false;
        const finallyHasRollback = hasMatchInRange(
          TX_ROLLBACK_RE,
          bodyMasked,
          tf.finallyStart,
          tf.finallyEnd,
        );
        if (!finallyHasRollback) return false;
        if (acq.index >= tf.tryStart && acq.index < tf.tryEnd) return true;
        if (acq.index < tf.keywordIdx) {
          const between = bodyMasked.slice(scanStart, tf.keywordIdx);
          return !/\b(?:return|throw|await)\b/.test(between);
        }
        return false;
      });
      if (hasFinallyRollback) continue;

      let bypass = null;

      // Check early `return` before first commit
      const commitBound = commits[0]?.index ?? bodyMasked.length;
      for (const rm of bodyMasked.matchAll(/\breturn\b/g)) {
        if (rm.index < scanStart || rm.index >= commitBound) continue;
        // Skip if inside a catch or finally block that already rolled back
        const blockStart = enclosingBlockStart(bodyMasked, rm.index);
        const cleanedLocally =
          hasMatchInRange(TX_ROLLBACK_RE, bodyMasked, blockStart, rm.index) ||
          hasMatchInRange(TX_COMMIT_RE, bodyMasked, blockStart, rm.index);
        if (!cleanedLocally) {
          bypass = {
            index: rm.index,
            reason: `early \`return\` exits before transaction commit/rollback`,
          };
          break;
        }
      }

      // Check `throw`, `await`, or 1-hop imported throwing helper call after `beginTx` without enclosing `catch { rollback }`
      if (!bypass) {
        const candidates = [];
        for (const tm of bodyMasked.matchAll(/\b(throw|await)\b/g)) {
          candidates.push({ index: tm.index, kw: tm[1], sym: tm[1] });
        }
        if (throwerCallRe) {
          for (const hm of bodyMasked.matchAll(new RegExp(throwerCallRe.source, 'g'))) {
            candidates.push({ index: hm.index, kw: 'helper_throw', sym: hm[1] });
          }
        }
        candidates.sort((a, b) => a.index - b.index);

        for (const tm of candidates) {
          if (tm.index < scanStart || tm.index >= commitBound) continue;
          const kw = tm.kw;
          const blockStart = enclosingBlockStart(bodyMasked, tm.index);
          if (kw === 'throw' && hasMatchInRange(TX_ROLLBACK_RE, bodyMasked, blockStart, tm.index)) {
            continue;
          }
          const coveredByCatchRollback = tries.some(
            (tf) =>
              tm.index >= tf.tryStart &&
              tm.index < tf.tryEnd &&
              ((tf.catchStart !== null &&
                hasMatchInRange(TX_ROLLBACK_RE, bodyMasked, tf.catchStart, tf.catchEnd)) ||
                (tf.finallyStart !== null &&
                  hasMatchInRange(TX_ROLLBACK_RE, bodyMasked, tf.finallyStart, tf.finallyEnd))),
          );
          if (!coveredByCatchRollback) {
            const hMeta = kw === 'helper_throw' ? importedThrowers.get(tm.sym) : null;
            bypass = {
              index: tm.index,
              reason:
                kw === 'throw'
                  ? `\`throw\` exits without rolling back active transaction \`${acq.sym}\``
                  : kw === 'helper_throw'
                    ? `\`${tm.sym}()\` (${hMeta.file}:L${hMeta.line}) can throw without rolling back active transaction \`${acq.sym}\``
                    : `unguarded \`await\` rejection bypasses transaction rollback for \`${acq.sym}\``,
            };
            break;
          }
        }
      }

      if (bypass) {
        const acqAbsLine = lineAtOffset(raw, fn.bodyStart + acq.index);
        const bypassAbsLine = lineAtOffset(raw, fn.bodyStart + bypass.index);
        const cleanupAbsLine = lineAtOffset(raw, fn.bodyStart + firstCleanup.index);
        hits.push({
          fnName: fn.fnName,
          kind: 'tx',
          acqSym: acq.sym,
          acqLine: acqAbsLine,
          acqSnippet: (rawLines[acqAbsLine - 1] ?? '').trim().slice(0, 95),
          bypassLine: bypassAbsLine,
          bypassSnippet: (rawLines[bypassAbsLine - 1] ?? '').trim().slice(0, 95),
          bypassReason: bypass.reason,
          releaseLine: cleanupAbsLine,
          releaseSnippet: (rawLines[cleanupAbsLine - 1] ?? '').trim().slice(0, 95),
          collaborator: resolveCollaboratorLockInvariant(editedPath, raw, acq.sym, filesMap),
        });
      }
    }

    // 2. Check General Scoped Resource (`acquire*`/`checkout*`/`enter*` -> `release*`/`leave*`)
    for (const acq of resAcquires) {
      const releases = firstMatches(RES_RELEASE_RE, bodyMasked).filter((r) => r.index > acq.index);
      if (releases.length === 0) continue;

      const acqLineEnd = bodyMasked.indexOf('\n', acq.index);
      const scanStart = acqLineEnd >= 0 ? acqLineEnd + 1 : acq.index + acq.sym.length;

      const hasCoveringFinallyRelease = tries.some((tf) => {
        if (tf.finallyStart === null) return false;
        const finallyHasRelease = hasMatchInRange(
          RES_RELEASE_RE,
          bodyMasked,
          tf.finallyStart,
          tf.finallyEnd,
        );
        if (!finallyHasRelease) return false;
        if (acq.index >= tf.tryStart && acq.index < tf.tryEnd) return true;
        if (acq.index < tf.keywordIdx) {
          const between = bodyMasked.slice(scanStart, tf.keywordIdx);
          return !/\b(?:return|throw|await)\b/.test(between);
        }
        return false;
      });
      if (hasCoveringFinallyRelease) continue;

      const lastRelease = releases[releases.length - 1];
      let bypass = null;

      const exitCandidates = [];
      for (const em of bodyMasked.matchAll(/\b(return|throw|await)\b/g)) {
        exitCandidates.push({ index: em.index, kw: em[1], sym: em[1] });
      }
      if (throwerCallRe) {
        for (const hm of bodyMasked.matchAll(new RegExp(throwerCallRe.source, 'g'))) {
          exitCandidates.push({ index: hm.index, kw: 'helper_throw', sym: hm[1] });
        }
      }
      exitCandidates.sort((a, b) => a.index - b.index);

      for (const em of exitCandidates) {
        if (em.index < scanStart || em.index >= lastRelease.index) continue;
        const kw = em.kw;
        const blockStart = enclosingBlockStart(bodyMasked, em.index);
        const releasedLocally = hasMatchInRange(RES_RELEASE_RE, bodyMasked, blockStart, em.index);
        if (releasedLocally && (kw === 'return' || kw === 'throw')) continue;

        if (kw === 'return') {
          const coveredByFinally = tries.some(
            (tf) =>
              em.index >= tf.tryStart &&
              em.index < (tf.catchEnd ?? tf.tryEnd) &&
              tf.finallyStart !== null &&
              hasMatchInRange(RES_RELEASE_RE, bodyMasked, tf.finallyStart, tf.finallyEnd),
          );
          if (!coveredByFinally) {
            bypass = {
              index: em.index,
              reason: `early \`return\` bypasses \`${lastRelease.sym}\` cleanup`,
            };
            break;
          }
        } else {
          // `throw`, `await`, or 1-hop imported throwing helper
          const coveredByCatchOrFinally = tries.some(
            (tf) =>
              em.index >= tf.tryStart &&
              em.index < tf.tryEnd &&
              ((tf.finallyStart !== null &&
                hasMatchInRange(RES_RELEASE_RE, bodyMasked, tf.finallyStart, tf.finallyEnd)) ||
                (tf.catchStart !== null &&
                  hasMatchInRange(RES_RELEASE_RE, bodyMasked, tf.catchStart, tf.catchEnd))),
          );
          if (!coveredByCatchOrFinally) {
            const hMeta = kw === 'helper_throw' ? importedThrowers.get(em.sym) : null;
            bypass = {
              index: em.index,
              reason:
                kw === 'throw'
                  ? `\`throw\` bypasses \`${lastRelease.sym}\` cleanup`
                  : kw === 'helper_throw'
                    ? `\`${em.sym}()\` (${hMeta.file}:L${hMeta.line}) can throw, bypassing \`${lastRelease.sym}\` cleanup`
                    : `unguarded \`await\` rejection bypasses \`${lastRelease.sym}\` cleanup`,
            };
            break;
          }
        }
      }

      if (bypass) {
        const acqAbsLine = lineAtOffset(raw, fn.bodyStart + acq.index);
        const bypassAbsLine = lineAtOffset(raw, fn.bodyStart + bypass.index);
        const releaseAbsLine = lineAtOffset(raw, fn.bodyStart + lastRelease.index);
        hits.push({
          fnName: fn.fnName,
          kind: 'resource',
          acqSym: acq.sym,
          acqLine: acqAbsLine,
          acqSnippet: (rawLines[acqAbsLine - 1] ?? '').trim().slice(0, 95),
          bypassLine: bypassAbsLine,
          bypassSnippet: (rawLines[bypassAbsLine - 1] ?? '').trim().slice(0, 95),
          bypassReason: bypass.reason,
          releaseLine: releaseAbsLine,
          releaseSnippet: (rawLines[releaseAbsLine - 1] ?? '').trim().slice(0, 95),
          collaborator: resolveCollaboratorLockInvariant(editedPath, raw, acq.sym, filesMap),
        });
      }
    }
  }

  if (hits.length === 0) {
    return { triggered: false, hits: [], sliceNote: null };
  }

  const h = hits[0];
  const linesOut = [
    `[modulator: acquire-release-exit-leak] Unguarded exit after resource acquisition in '${editedPath}' (\`${h.fnName}\`):`,
    `- Acquired at ${editedPath}:L${h.acqLine}: \`${h.acqSnippet}\``,
    `- Bypassing exit at ${editedPath}:L${h.bypassLine}: \`${h.bypassSnippet}\` (${h.bypassReason})`,
    `- Unguarded cleanup at ${editedPath}:L${h.releaseLine}: \`${h.releaseSnippet}\` (outside \`finally\`/\`catch\`)`,
  ];
  if (h.collaborator) {
    linesOut.push(
      `- Collaborator lock invariant at ${h.collaborator.file}:L${h.collaborator.line}: \`${h.collaborator.snippet}\``,
    );
  }
  linesOut.push(
    h.kind === 'tx'
      ? `Wrap post-\`${h.acqSym}\` logic so every early \`return\`, \`throw\`, and \`await\` rolls back uncommitted transactions (via \`try/catch\` or \`try/finally\`) before exiting.`
      : `Wrap post-\`${h.acqSym}\` logic in \`try { ... } finally { ... }\` so every early \`return\`, \`throw\`, and \`await\` releases the resource.`,
  );

  return {
    triggered: true,
    hits,
    dedupKey: `${editedPath}::${h.fnName}::${h.acqSym}`,
    sliceNote: linesOut.join('\n'),
  };
}

export const MATCHED_FINALLY_CLEANUP_PROSE =
  'Ensure any acquired locks, leases, database transactions, concurrency slots, or pooled connections are always released or rolled back across all early-return and exception paths. Use try/finally or catch compensation so subsequent operations on the same resource do not deadlock or exhaust capacity.';

export function buildPostEditDijkstraModulatorNote({ arm, editedPath, nextText, filesMap, state }) {
  if (arm === 'stock-edit-hook') return null;
  if (state.deliveries >= 4) return null;

  const det = detectDijkstraAcquireReleaseBypass(nextText, editedPath, filesMap);
  if (!det.triggered) return null;

  if (state.seenKeys.has(det.dedupKey)) return null;
  state.seenKeys.add(det.dedupKey);
  state.deliveries += 1;

  if (arm === 'matched-trigger-finally-cleanup-prose') {
    return MATCHED_FINALLY_CLEANUP_PROSE;
  }
  if (arm === 'dijkstra-acquire-release-bypass-slice') {
    return det.sliceNote;
  }
  throw new Error(`Unknown Study CA-2 arm: ${arm}`);
}

// Executes only checked-in fixture code on the host. The watchdog allows for
// slow process startup during offline checks and is separate from live trial limits.
export function runTrustedFixtureCommand(filesMap, rawCommand) {
  const cmd = String(rawCommand ?? '').trim();
  const pkg = JSON.parse(filesMap.get('package.json') ?? '{}');
  const scripts = pkg.scripts ?? {};

  let resolved = cmd;
  if (cmd === 'npm test' || cmd === 'npm t' || cmd === 'npm run test') {
    if (!scripts.test) return { exitCode: 1, output: 'npm ERR! Missing script: "test"' };
    resolved = scripts.test;
  } else {
    const npmRun = /^npm\s+run\s+([A-Za-z0-9_:.-]+)$/.exec(cmd);
    if (npmRun) {
      if (!Object.hasOwn(scripts, npmRun[1])) {
        return {
          exitCode: 1,
          output: `npm ERR! Missing script "${npmRun[1]}". Available scripts: ${Object.keys(scripts).join(', ')}`,
        };
      }
      resolved = scripts[npmRun[1]];
    }
  }

  const nodeM = /^node\s+(.+)$/.exec(resolved);
  if (!nodeM) {
    return {
      exitCode: 1,
      output: `Unsupported command "${cmd}". Use \`npm test\` or \`node <test-file>.mjs\`.`,
    };
  }

  const args = nodeM[1].trim().split(/\s+/).filter(Boolean);
  if (args.some((a) => /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(a))) {
    return { exitCode: 1, output: 'Parent directory traversal outside checkout is disallowed.' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'modulator-ca2-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, args, {
      cwd: dir,
      env: {},
      timeout: 60_000,
      encoding: 'utf8',
    });
    if (res.error || res.status === null) {
      throw new Error(`Could not run trusted fixture command "${cmd}": ${res.error?.message ?? res.signal}`);
    }
    return {
      exitCode: res.status,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2400) || `Exit ${res.status}`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const CA2_JSON_TOOL_SPEC = `You are implementing a feature in a 14-file Node.js ESM service repository.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 3 tool calls (no XML tags). Supported tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "grep_files", "pattern": "textOrRegex"}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "write_file", "path": "src/...", "content": "full file content"}\`
- \`{"action": "run_tests"}\` (runs \`npm test\`)
- \`{"action": "finish"}\` (completes the task; do not modify \`package.json\` or \`test/unit.test.mjs\`)`;

export function stepCa2JsonActions({ arm, filesMap, state, actionCalls, runIsolated }) {
  if (typeof runIsolated !== 'function') throw new TypeError('A workspace-isolated executor is required');
  let finished = false;
  let readCalls = 0;
  let grepCalls = 0;
  let editCalls = 0;
  let testRuns = 0;
  const results = [];

  for (const tc of actionCalls.slice(0, 3)) {
    const kind = tc.action;
    if (kind === 'list_files') {
      const files = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`);
      results.push({ action: 'list_files', ok: true, files });
    } else if (kind === 'read_file') {
      readCalls += 1;
      const p = normalizePosix(tc.path || '');
      if (!filesMap.has(p)) {
        results.push({ action: 'read_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.start ?? 1, 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 119, Number.parseInt(tc.end ?? s + 119, 10) || s + 119));
        results.push({
          action: 'read_file',
          path: p,
          ok: true,
          lines: `${s}-${e}`,
          totalLines: allLines.length,
          content: allLines.slice(s - 1, e).join('\n'),
        });
      }
    } else if (kind === 'grep_files') {
      grepCalls += 1;
      const pat = String(tc.pattern ?? tc.query ?? '').trim();
      const hits = [];
      if (pat) {
        let rx = null;
        try {
          rx = new RegExp(pat, 'i');
        } catch {
          rx = null;
        }
        for (const [p, content] of [...filesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            const matched = rx ? rx.test(lines[i]) : lines[i].includes(pat);
            if (matched) {
              hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
              if (hits.length >= 25) break;
            }
          }
          if (hits.length >= 25) break;
        }
      }
      results.push({ action: 'grep_files', pattern: pat, ok: true, matches: hits });
    } else if (kind === 'edit_file' || kind === 'write_file') {
      const p = normalizePosix(tc.path || '');
      const prevText = filesMap.get(p) ?? '';
      let editOk = false;
      let nextText = prevText;

      if (kind === 'edit_file') {
        const oldText = typeof tc.oldText === 'string' ? tc.oldText : null;
        const newText = typeof tc.newText === 'string' ? tc.newText : null;
        if (!filesMap.has(p)) {
          results.push({ action: 'edit_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
        } else if (oldText === null || newText === null) {
          results.push({ action: 'edit_file', path: p, ok: false, error: 'Provide string "oldText" and "newText".' });
        } else {
          const idx = prevText.indexOf(oldText);
          if (idx < 0) {
            results.push({ action: 'edit_file', path: p, ok: false, error: `Target oldText not found in '${p}'.` });
          } else if (prevText.indexOf(oldText, idx + 1) >= 0) {
            results.push({
              action: 'edit_file',
              path: p,
              ok: false,
              error: `Target oldText matched multiple locations in '${p}'; include more surrounding lines.`,
            });
          } else {
            nextText = prevText.slice(0, idx) + newText + prevText.slice(idx + oldText.length);
            filesMap.set(p, nextText);
            editCalls += 1;
            editOk = true;
          }
        }
      } else {
        const content = typeof tc.content === 'string' ? tc.content : null;
        if (!p || content === null) {
          results.push({ action: 'write_file', path: p, ok: false, error: 'Provide "path" and string "content".' });
        } else {
          nextText = content;
          filesMap.set(p, nextText);
          editCalls += 1;
          editOk = true;
        }
      }

      if (editOk) {
        const modulatorNote = buildPostEditDijkstraModulatorNote({
          arm,
          editedPath: p,
          nextText,
          filesMap,
          state,
        });
        results.push({
          action: kind,
          path: p,
          ok: true,
          message: `${kind === 'edit_file' ? 'Edited' : 'Wrote'} '${p}' successfully.`,
          ...(modulatorNote ? { modulatorNote } : {}),
        });
      }
    } else if (kind === 'run_tests') {
      testRuns += 1;
      const res = runIsolated(filesMap, 'npm test');
      results.push({
        action: 'run_tests',
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'finish') {
      finished = true;
      results.push({ action: 'finish', ok: true, message: 'Build finished.' });
      break;
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown action '${kind}'.` });
    }
  }

  return {
    finished,
    readCalls,
    grepCalls,
    editCalls,
    testRuns,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
