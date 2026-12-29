// Deterministic $0-LLM (<3ms) Jones-Harrold / Abreu Ochiai Diff-Hunk Failing-Test Attribution.
// Active for marathoner and heavy_marathoner builders: when a test command fails with >= 2
// failing cases and stack frames traverse modified `git diff -U0 HEAD` hunks, partitions
// newly regressed tests from open targets and highlights the top-ranked modified hunk.

import { spawnSync } from 'node:child_process';
import { hangupStopsRun } from '../../hangup.mjs';
import { testCaseName } from '../../shell-command.mjs';

const RE_DIFF_FILE = /^\+\+\+\s+b\/(.+)$/;
const RE_DIFF_HUNK = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s+@@/;
const RE_FAIL_HEADER =
  /^(?:not ok\s+\d+\s+-\s+(.+)|[✖✗×]\s+(.+?)(?:\s+\([\d.]+m?s\))?$|FAIL\s+(.+)|●\s+(.+)|---\s+FAIL:\s+(\S+))/;
const RE_PASS_OR_BOUNDARY =
  /^(?:ok\s+\d+\s+-|[✔✓]\s+|PASS\s+|---\s+PASS:|1\.\.\d+|ℹ\s+tests\s+|Test Suites:)/;
const RE_STACK_LOC =
  /(?:\(|\bat\s+|\b)([A-Za-z0-9_./-]+\.(?:[cm]?[jt]sx?|py|go|rs|exs?)):(\d+)(?::\d+)?/;

export function collectModifiedDiffHunks(cwd) {
  if (!cwd) return [];
  const res = spawnSync('git', ['diff', '--no-ext-diff', '--no-color', '-U0', 'HEAD', '--'], {
    cwd,
    encoding: 'utf8',
    timeout: 3000,
    maxBuffer: 2 * 1024 * 1024,
    detached: !hangupStopsRun,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.status !== 0 || !res.stdout) return [];

  const hunks = [];
  let curFile = null;
  for (const rawLine of res.stdout.split('\n')) {
    const fm = rawLine.match(RE_DIFF_FILE);
    if (fm) {
      curFile = fm[1].trim().replace(/^"|"$/g, '');
      continue;
    }
    if (!curFile) continue;
    const hm = rawLine.match(RE_DIFF_HUNK);
    if (hm) {
      const start = Number(hm[1]);
      const count = hm[2] !== undefined ? Number(hm[2]) : 1;
      const end = start + Math.max(0, count - 1);
      hunks.push({ file: curFile, startLine: start, endLine: Math.max(start, end) });
    }
  }
  return hunks;
}

export function parseFailingBlocksWithFrames(rawText) {
  const lines = String(rawText ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const hm = trimmed.match(RE_FAIL_HEADER);
    if (hm) {
      if (current) blocks.push(current);
      const label = (hm[1] ?? hm[2] ?? hm[3] ?? hm[4] ?? hm[5] ?? trimmed).trim();
      current = { label, key: testCaseName(label) || label, frames: [] };
      continue;
    }
    if (RE_PASS_OR_BOUNDARY.test(trimmed)) {
      if (current) {
        blocks.push(current);
        current = null;
      }
      continue;
    }
    if (current) {
      if (trimmed.includes('node:internal') || trimmed.includes('node_modules/')) continue;
      const lm = trimmed.match(RE_STACK_LOC);
      if (lm) {
        current.frames.push({
          file: lm[1].replace(/^\.\//, ''),
          line: Number(lm[2]),
        });
      }
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

export function buildOchiaiFailingTestNote({
  cwd,
  rawText,
  passedCaseHistory = new Set(),
  modifiedHunks = null,
}) {
  const blocks = parseFailingBlocksWithFrames(rawText);
  if (blocks.length < 2) return null;

  const hunks = Array.isArray(modifiedHunks) ? modifiedHunks : collectModifiedDiffHunks(cwd);
  if (hunks.length === 0) return null;

  const regressions = [];
  const openTargets = [];
  for (const b of blocks) {
    if (passedCaseHistory.has(b.key) || passedCaseHistory.has(b.label)) regressions.push(b);
    else openTargets.push(b);
  }

  const hunkKey = (h) => `${h.file}:L${h.startLine}-L${h.endLine}`;
  const stats = new Map(
    hunks.map((h) => [hunkKey(h), { hunk: h, regHits: 0, failHits: 0, tests: [], score: 0 }]),
  );

  for (const b of blocks) {
    const isReg = regressions.includes(b);
    const matchedKeys = new Set();
    for (const fr of b.frames) {
      for (const h of hunks) {
        if ((fr.file === h.file || h.file.endsWith(`/${fr.file}`)) && fr.line >= h.startLine - 2 && fr.line <= h.endLine + 2) {
          matchedKeys.add(hunkKey(h));
        }
      }
    }
    for (const k of matchedKeys) {
      const st = stats.get(k);
      st.failHits += 1;
      if (isReg) st.regHits += 1;
      st.tests.push(b.label);
    }
  }

  const nReg = regressions.length;
  const nAll = blocks.length;
  for (const st of stats.values()) {
    if (st.failHits === 0) continue;
    st.score = nReg > 0 && st.regHits > 0
      ? st.regHits / Math.sqrt(nReg * st.failHits)
      : st.failHits / Math.sqrt(nAll * st.failHits);
  }

  const ranked = [...stats.values()]
    .filter((s) => s.failHits > 0 && s.score > 0)
    .sort((a, b) => b.score - a.score || b.failHits - a.failHits);

  if (ranked.length === 0) return null;

  const top = ranked[0];
  const topLabel = hunkKey(top.hunk);
  const lines = [
    `[Failing-test diff-hunk attribution] ${blocks.length} failing checks (${regressions.length} new regression(s), ${openTargets.length} open target(s)):`,
    `  - Top suspect modified hunk: ${topLabel} (Ochiai=${top.score.toFixed(2)}, traversed by ${top.failHits}/${blocks.length} failing checks: ${top.tests.slice(0, 3).join(', ')}${top.tests.length > 3 ? `, +${top.tests.length - 3} more` : ''})`,
  ];
  if (ranked[1] && ranked[1].failHits > 0) {
    lines.push(
      `  - Secondary modified hunk: ${hunkKey(ranked[1].hunk)} (Ochiai=${ranked[1].score.toFixed(2)}, ${ranked[1].failHits} failing check(s))`,
    );
  }
  if (regressions.length > 0 && openTargets.length > 0) {
    lines.push(
      `  - Open target still failing independently: ${openTargets.slice(0, 2).map((t) => t.label).join(', ')}`,
    );
  }

  return {
    key: `${topLabel}:${blocks.length}:${regressions.length}`,
    text: lines.join('\n'),
  };
}
