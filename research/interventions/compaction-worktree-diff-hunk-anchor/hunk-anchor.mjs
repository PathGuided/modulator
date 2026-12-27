/**
 * Chandy-Lamport worktree diff and untracked export study. No extra model calls.
 * Extends the output of `changedFiles` from `src/harness/compaction.mjs` in the trial arm.
 *
 * When context compaction evicts `oldText`/`newText` from `edit` calls and `content` from `write`
 * calls (`src/harness/compaction.mjs:40, 118-123`), bare `git diff --stat=120` shows only line-count
 * histograms (`src/services/foo.mjs | 18 ++++++----`) and ` src/lib/bar.mjs (new)`, hiding:
 *   1. Which methods in a partially migrated multi-method module were updated vs left untouched;
 *   2. Export declarations and return excerpts from untracked modules
 *      (which were created via `write` rather than `read`, and therefore never enter `#523`'s read ledger).
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  changedFiles,
  compact,
} from '../../../src/harness/compaction.mjs';

export { changedFiles, compact };

export const COMPACTION_DIFF_INSPECT_REMINDER =
  ' Because edit contents and new file bodies were removed above, run `git_diff` or `read_file` on modified and `(new)` files to verify exact helper signatures and ensure partially edited multi-method files are completely migrated before finishing.';

const RE_EXPORT_DECL =
  /^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/;

function extractUntouchedExports(fileContent, diffForFile) {
  const allExports = [];
  for (const line of String(fileContent || '').split(/\r?\n/)) {
    const m = RE_EXPORT_DECL.exec(line.trim());
    if (m) allExports.push(m[1]);
  }
  if (allExports.length <= 1) return [];
  return allExports.filter((sym) => {
    const rx = new RegExp(`\\b${sym}\\b`);
    return !rx.test(diffForFile);
  });
}

function summarizeUntrackedModule(rawContent, maxLines = 14) {
  const lines = String(rawContent || '').split(/\r?\n/);
  const kept = [];
  let inReturnObj = false;
  for (const raw of lines) {
    const t = raw.trim();
    if (!t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) continue;
    if (/^export\s+/.test(t)) {
      kept.push(`  ${t.slice(0, 120)}`);
    } else if (/^return\s*\{/.test(t)) {
      kept.push(`    ${t.slice(0, 120)}`);
      if (!t.includes('}')) inReturnObj = true;
    } else if (inReturnObj) {
      kept.push(`      ${t.slice(0, 120)}`);
      // The scored extractor also stops at template interpolations, so later keys can be absent.
      if (t.includes('}')) inReturnObj = false;
    }
    if (kept.length >= maxLines) break;
  }
  return kept;
}

export function changedFilesWithHunkAnchor(cwd, base = 'HEAD', { maxChars = 2600 } = {}) {
  const baseStat = changedFiles(cwd, base);
  if (!baseStat) return baseStat;

  const gitText = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });

  const sections = [baseStat];
  let used = baseStat.length;

  try {
    const rawDiff = gitText('diff', '-U1', '--no-color', base).trim();
    if (rawDiff) {
      const chunksByFile = rawDiff.split(/^diff --git /m).filter(Boolean);
      const renderedChunks = [];
      for (const chunk of chunksByFile) {
        const lines = chunk.trimEnd().split('\n');
        const header = lines[0] || '';
        const pathMatch = /^a\/(.+?)\s+b\/(.+)$/.exec(header);
        const relPath = pathMatch ? pathMatch[2] : '';
        const bodyLines = lines
          .slice(1)
          .filter((l) => !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ '));
        let rendered = `diff --git ${header}\n${bodyLines.join('\n')}`;
        if (relPath) {
          try {
            const fullCurrent = readFileSync(join(cwd, relPath), 'utf8');
            const untouched = extractUntouchedExports(fullCurrent, bodyLines.join('\n'));
            if (untouched.length > 0) {
              rendered += `\n  [untouched exports in ${relPath}: ${untouched.join(', ')}]`;
            }
          } catch {
            // deleted or unreadable path
          }
        }
        renderedChunks.push(rendered);
      }
      const hunkSection = `\nWorktree diff hunks (-U1):\n${renderedChunks.join('\n')}`;
      const budget = Math.max(0, Math.floor((maxChars - used) * 0.65));
      if (budget > 90) {
        const clipped =
          hunkSection.length <= budget
            ? hunkSection
            : `${hunkSection.slice(0, budget - 24)}\n... [hunks truncated]`;
        sections.push(clipped);
        used += clipped.length;
      }
    }

    const untracked = gitText('ls-files', '--others', '--exclude-standard', '--full-name', ':/')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    if (untracked.length > 0 && used < maxChars - 80) {
      const uEntries = [];
      for (const rel of untracked.slice(0, 6)) {
        try {
          const raw = readFileSync(join(cwd, rel), 'utf8');
          const sigs = summarizeUntrackedModule(raw, 14);
          if (sigs.length > 0) {
            uEntries.push(`${rel} (new exports & return shape):\n${sigs.join('\n')}`);
          }
        } catch {
          // binary or unreadable untracked file
        }
      }
      if (uEntries.length > 0) {
        const uSection = `\nUntracked (new) module contracts:\n${uEntries.join('\n')}`;
        const room = maxChars - used;
        const clipped =
          uSection.length <= room ? uSection : `${uSection.slice(0, Math.max(0, room - 18))}...`;
        sections.push(clipped);
      }
    }
  } catch {
    return baseStat;
  }

  return sections.join('').slice(0, maxChars);
}

export function buildCompactedRecordForArm({ cwd, preCompactionMessages, arm, window = 4000 }) {
  const changed =
    arm === 'chandy-lamport-worktree-hunk-anchor'
      ? changedFilesWithHunkAnchor(cwd, 'HEAD', { maxChars: 2600 })
      : changedFiles(cwd, 'HEAD');
  const compacted = compact(preCompactionMessages, {
    window,
    role: 'build',
    note: '',
    changed,
  });
  let recordText = compacted.messages[1].content.map((b) => b.text).join('\n\n');
  if (arm === 'compaction-inspect-diff-prose-reminder') {
    recordText += COMPACTION_DIFF_INSPECT_REMINDER;
  }
  return { changed, recordText, compacted };
}
