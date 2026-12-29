// Deterministic $0-LLM (<5ms) Lamport Timeout In-Flight Span & Liveness-Hunk Triage.
// Active strictly when a shell command times out on marathoner / heavy_marathoner builders:
//   1. Extracts the last unclosed / completed test span from partial stdout prior to SIGKILL.
//   2. Scans modified `git diff -U0 HEAD` source hunks for liveness hazards (unbounded loops,
//      unsettled `new Promise`, active `setInterval`/`setTimeout` handles).

import { execFileSync } from 'node:child_process';
import { isTestFilePath } from '../../habit-guards.mjs';
import { hangupStopsRun } from '../../hangup.mjs';
import { readBoundedCheckoutText } from './unread-coherence.mjs';

const RE_DIFF_FILE = /^\+\+\+\s+b\/(.+)$/;
const RE_DIFF_HUNK = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s+@@/;

export function detectInflightSpanFromPartialOutput(rawText) {
  const lines = String(rawText ?? '').replace(/\r\n/g, '\n').split('\n');

  // 1. Go `=== RUN   TestName` without matching `--- PASS/FAIL/SKIP: TestName`
  const openGo = new Set();
  for (const ln of lines) {
    const runM = /^===\s+RUN\s+(\S+)/.exec(ln.trim());
    if (runM) openGo.add(runM[1]);
    const endM = /^---\s+(?:PASS|FAIL|SKIP):\s+(\S+)/.exec(ln.trim());
    if (endM) openGo.delete(endM[1]);
  }
  if (openGo.size > 0) {
    const lastHung = [...openGo].at(-1);
    return `Hung in-flight Go test: ${lastHung}`;
  }

  // 2. TAP / Node `--test` / Vitest / Jest / Pytest progress lines
  let lastSubtest = null;
  let completedCount = 0;
  let lastCompleted = null;
  for (const ln of lines) {
    const t = ln.trim();
    if (t === '✖ failing tests:') break;
    const subM = /^#\s*Subtest:\s+(.+)$/.exec(t) ?? /^RUNS\s+(.+)$/.exec(t);
    if (subM) {
      lastSubtest = subM[1].trim();
      continue;
    }
    const completed =
      /^(?:not )?ok\s+\d+\s+-\s+(.+)$/.exec(t) ??
      /^[✔✓✖×]\s+(.+?)(?:\s+\([\d.]+m?s\))?$/.exec(t) ??
      /^(\S+::\S+)\s+(?:PASSED|FAILED|SKIPPED)\b/.exec(t);
    if (completed) {
      completedCount += 1;
      lastCompleted = completed[1].replace(/\s+#\s*(?:skip|todo|time=).*$/i, '').trim();
      if (lastSubtest === lastCompleted) lastSubtest = null;
    }
  }

  if (lastSubtest) {
    return `Hung in-flight subtest: "${lastSubtest}" (${completedCount} prior check(s) completed)`;
  }
  if (lastCompleted) {
    return `Command hung after completing ${completedCount} check(s) (last completed: "${lastCompleted}"; check next test or unclosed timer/handle blocking process exit)`;
  }
  return null;
}

export function findModifiedLivenessHunks(cwd) {
  if (!cwd) return [];
  let stdout = '';
  try {
    stdout = execFileSync('git', ['diff', '--no-ext-diff', '--no-color', '-U0', 'HEAD', '--'], {
      cwd,
      encoding: 'utf8',
      timeout: 3000,
      maxBuffer: 2 * 1024 * 1024,
      detached: !hangupStopsRun,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }
  if (!stdout) return [];

  const rawHunks = [];
  let curFile = null;
  for (const rawLine of stdout.split('\n')) {
    const fm = rawLine.match(RE_DIFF_FILE);
    if (fm) {
      const candidate = fm[1].trim().replace(/^"|"$/g, '');
      curFile = isTestFilePath(candidate) ? null : candidate;
      continue;
    }
    if (!curFile) continue;
    const hm = rawLine.match(RE_DIFF_HUNK);
    if (hm) {
      const start = Number(hm[1]);
      const count = hm[2] !== undefined ? Number(hm[2]) : 1;
      if (count === 0) continue;
      rawHunks.push({ file: curFile, startLine: start, endLine: start + count - 1 });
    }
  }

  const suspects = [];
  const fileCache = new Map();
  for (const h of rawHunks) {
    if (!fileCache.has(h.file)) {
      fileCache.set(h.file, readBoundedCheckoutText(cwd, h.file));
    }
    const content = fileCache.get(h.file);
    if (!content) continue;
    const fileLines = content.replace(/\r\n/g, '\n').split('\n');
    const winStart = Math.max(1, h.startLine - 1);
    const winEnd = Math.min(fileLines.length, h.endLine + 2);
    const slice = fileLines.slice(winStart - 1, winEnd);
    const text = slice.join('\n');

    const hazards = [];
    let score = 0;
    if (/\b(?:setInterval|setTimeout)\s*\(/.test(text)) {
      hazards.push('active-timer-handle');
      score += 4;
    }
    if (/\bnew\s+Promise\b/.test(text)) {
      hazards.push('unsettled-promise');
      score += 4;
    }
    if (/\b(?:while|do)\s*\(|\bloop\s*\{|\bfor\s*\{\s*$/.test(text)) {
      hazards.push('unbounded-loop');
      score += 3;
    } else if (/\bfor\s*\(/.test(text)) {
      hazards.push('for-loop');
      score += 1;
    }

    if (score > 0) {
      const excerpt = slice
        .slice(0, 6)
        .map((ln, idx) => `    L${winStart + idx}: ${ln.slice(0, 120)}`)
        .join('\n');
      suspects.push({
        file: h.file,
        startLine: winStart,
        endLine: winEnd,
        hazards,
        score,
        excerpt,
      });
    }
  }

  suspects.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return suspects.slice(0, 2);
}

export function buildTimeoutLivenessNote({ cwd, command = '', rawText = '' }) {
  const span = detectInflightSpanFromPartialOutput(rawText);
  const suspects = findModifiedLivenessHunks(cwd);
  if (!span && suspects.length === 0) return null;

  const lines = [
    '[Timeout liveness triage] Do NOT re-run the identical timed-out command without editing code or narrowing to a single test case first.',
  ];
  if (span) lines.push(`  - ${span}`);
  for (const s of suspects) {
    lines.push(`  - Suspect modified liveness hunk: ${s.file}:L${s.startLine}-L${s.endLine} [${s.hazards.join(', ')}]`);
    lines.push(s.excerpt);
  }

  const key = `${String(command).trim().slice(0, 80)}:${span ?? 'none'}:${suspects.map((s) => `${s.file}:${s.startLine}`).join(',')}`;
  return { key, text: lines.join('\n') };
}
