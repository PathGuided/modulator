/**
 * Deterministic $0-LLM Symbolic Interface, Live Diff & Glover Tabu Ledger for Context Compaction.
 *
 * Designed for direct drop-in integration into:
 *   - `src/harness/compaction.mjs` (`compact()` + `stepsOf()`)
 *   - `src/harness/session.mjs` (`shorten('threshold' | 'overflow')`, replacing the billed `noteRequest` LLM turn)
 *
 * Uses ONLY 100% repo-agnostic host signals already present in `messages.slice(1, cut)` and Git working tree:
 *   1. Comment-stripped symbolic & guard/return slices (`<= 8` lines/file) from evicted `> 500`-char `read`/`read_file` results
 *   2. Workspace `src/` & `test/` unread-file inventory (`workspaceFiles \ evictedReadPaths`)
 *   3. Bounded live uncommitted working-tree unified diff hunks (`git diff HEAD`)
 *   4. Fred Glover (1989) Tabu Ledger pairing evicted `edit`/`edit_file` mutations with subsequent failing test/command assertions
 */

import { studyCompactor } from '../../trials/compactor.mjs';

const { compact, noteRequest, isRecord } = await studyCompactor('original');

const SHORT_OUTPUT = 500;
const SYMBOL_SLICE_LINE_RE =
  /^(export\s+)?(async\s+)?function\s+|^(export\s+)?class\s+|^(export\s+)?const\s+[A-Za-z0-9_]+\s*=|^if\s*\(|^return\s+|^throw\s+|^module\.exports\s*=/;
const DOC_SLICE_LINE_RE = /^#{2,3}\s+|^\s*(?:[-*]|\d+\.)\s+.*`[^`]+`/;
const FAIL_ASSERTION_LINE_RE = /^(FAIL\b|✗\b|×\b|\s*AssertionError:|\s*Error:|\s*RuntimeError:|\s*TypeError:)/;

const blocksOf = (msg) =>
  typeof msg?.content === 'string' ? [{ type: 'text', text: msg.content }] : (msg?.content ?? []);

export function computeBoundedUnifiedDiff(baseFiles, liveFiles, { statOnly = false, maxLinesPerFile = 24 } = {}) {
  const allPaths = [...new Set([...Object.keys(baseFiles), ...Object.keys(liveFiles)])].sort();
  const statLines = [];
  const hunkBlocks = [];

  for (const p of allPaths) {
    const a = baseFiles[p] ?? '';
    const b = liveFiles[p] ?? '';
    if (a === b) continue;
    const aLines = a.split('\n');
    const bLines = b.split('\n');
    let added = 0;
    let removed = 0;
    const hunks = [`--- a/${p}`, `+++ b/${p}`];
    const maxLen = Math.max(aLines.length, bLines.length);
    for (let i = 0; i < maxLen; i++) {
      if (aLines[i] !== bLines[i]) {
        hunks.push(`@@ line ${i + 1} @@`);
        if (i < aLines.length) {
          hunks.push(`-${aLines[i]}`);
          removed += 1;
        }
        if (i < bLines.length) {
          hunks.push(`+${bLines[i]}`);
          added += 1;
        }
      }
    }
    statLines.push(` ${p} | ${added + removed} +${added}/-${removed}`);
    hunkBlocks.push(hunks.slice(0, maxLinesPerFile).join('\n'));
  }

  if (!statLines.length) return '';
  return statOnly ? statLines.join('\n') : hunkBlocks.join('\n');
}

export function extractSymbolTabuLedger(evictedMessages, { baseFiles = {}, liveFiles = {} } = {}) {
  const resultsById = new Map();
  for (const m of evictedMessages) {
    if (m.role === 'toolResult') resultsById.set(m.toolCallId, m);
  }

  const latestSliceByPath = new Map();
  const seenReads = new Set();
  const pendingEdits = [];
  const tabuLines = [];
  let attemptNum = 0;

  for (const m of evictedMessages) {
    if (m.role !== 'assistant' || isRecord(m)) continue;
    for (const b of blocksOf(m)) {
      if (b.type !== 'toolCall') continue;
      const res = resultsById.get(b.id);
      const outText = blocksOf(res)[0]?.text ?? '';
      const isRead = b.name === 'read_file' || b.name === 'read';
      const isEdit = b.name === 'edit_file' || b.name === 'edit';
      const isCheck = b.name === 'run_tests' || b.name === 'bash';

      if (isRead && !res?.isError && typeof b.arguments?.path === 'string') {
        const p = b.arguments.path;
        seenReads.add(p);
        if (outText.length > SHORT_OUTPUT) {
          const isMarkdown = p.endsWith('.md');
          const lineMatcher = isMarkdown ? DOC_SLICE_LINE_RE : SYMBOL_SLICE_LINE_RE;
          const kept = [];
          for (const rawLine of outText.split('\n')) {
            const t = rawLine.trim();
            if (!t || t.startsWith('//') || t.startsWith('/*') || t === '}' || t === '};') {
              continue;
            }
            if (!isMarkdown && t.startsWith('*')) continue;
            if (lineMatcher.test(t)) {
              kept.push(`  ${t.slice(0, 125)}`);
            }
          }
          if (kept.length) {
            latestSliceByPath.set(p, `${p}:\n${kept.slice(0, 8).join('\n')}`);
          }
        }
      } else if (isEdit && !res?.isError) {
        const p = b.arguments?.path ?? '(unknown)';
        const oldSnippet = String(b.arguments?.target ?? b.arguments?.oldText ?? '')
          .trim()
          .split('\n')[0]
          ?.slice(0, 65) ?? '';
        const newSnippet = String(b.arguments?.replacement ?? b.arguments?.newText ?? '')
          .trim()
          .split('\n')[0]
          ?.slice(0, 65) ?? '';
        pendingEdits.push(`${p} (- \`${oldSnippet}\` -> + \`${newSnippet}\`)`);
      } else if (isCheck) {
        const exitCode = res?.details?.exitCode;
        const failed = (Number.isInteger(exitCode) && exitCode !== 0) || Boolean(res?.isError);
        if (failed) {
          attemptNum += 1;
          const failLines = outText
            .split('\n')
            .filter((l) => FAIL_ASSERTION_LINE_RE.test(l))
            .slice(0, 6)
            .map((l) => l.trim())
            .join(' | ');
          const editSummary = pendingEdits.length ? pendingEdits.join('; ') : '(pre-edit workspace)';
          tabuLines.push(`- Attempt #${attemptNum}: edited ${editSummary} => FAILED: ${failLines || 'exit code 1'}`);
          pendingEdits.length = 0;
        } else if (exitCode === 0) {
          pendingEdits.length = 0;
        }
      }
    }
  }

  const symbolBlocks = [...latestSliceByPath.values()];
  const unreadWorkspaceFiles = Object.keys(liveFiles)
    .filter((p) => (p.startsWith('src/') || p.startsWith('test/')) && !seenReads.has(p))
    .sort();
  const liveDiffHunks = computeBoundedUnifiedDiff(baseFiles, liveFiles, { statOnly: false });

  return [
    '[harness deterministic symbol, diff & tabu ledger — extracted from evicted history]',
    symbolBlocks.length ? `Evicted read_file symbolic & guard/return slices:\n${symbolBlocks.join('\n')}` : '',
    unreadWorkspaceFiles.length
      ? `Workspace src/ & test/ files NOT yet read before compaction: ${unreadWorkspaceFiles.join(', ')}`
      : '',
    liveDiffHunks
      ? `Live uncommitted working-tree diff right now:\n${liveDiffHunks}`
      : 'Live uncommitted working-tree diff: clean.',
    tabuLines.length
      ? `Falsified prior repair attempts (Tabu ledger — fix root causes of the failed assertions below rather than repeating failed edits):\n${tabuLines.join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function compactWithArm(preMessages, { arm, window = 3000, role = 'build', note = '', baseFiles, liveFiles }) {
  const changedStat = computeBoundedUnifiedDiff(baseFiles, liveFiles, { statOnly: true });
  const baseCompacted = compact(preMessages, {
    window,
    role,
    note: arm === 'billed-prose-note-compaction' ? note : '',
    changed: changedStat,
  });
  if (!baseCompacted) throw new Error('Expected preMessages to exceed recent window and compact');

  if (arm !== 'zero-llm-symbol-tabu-compaction') {
    return baseCompacted;
  }

  const recentCount = baseCompacted.messages.length - 2;
  const evictedSlice = preMessages.slice(1, preMessages.length - recentCount);
  const ledgerText = extractSymbolTabuLedger(evictedSlice, { baseFiles, liveFiles });
  const recordMsg = structuredClone(baseCompacted.messages[1]);
  recordMsg.content.splice(recordMsg.content.length - 1, 0, { type: 'text', text: ledgerText });

  return {
    ...baseCompacted,
    messages: [baseCompacted.messages[0], recordMsg, ...baseCompacted.messages.slice(2)],
    ledgerText,
  };
}

export { compact, noteRequest };
