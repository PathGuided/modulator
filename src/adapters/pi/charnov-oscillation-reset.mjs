// Deterministic $0-LLM (<4ms) Charnov (1976) / Luchins (1942) Oscillation Fact Projection.
// Appends a clean disk-derived worktree change summary (`git diff --stat HEAD` + modified
// top-level declarations) when a `local_oscillator` builder (`fixationMode === 'local_oscillator'`)
// enters stuck-repair oscillation, breaking polluted CoT fixation without losing falsifiers.

import { execFileSync } from 'node:child_process';
import { hangupStopsRun } from '../../hangup.mjs';

const RE_DIFF_FILE = /^\+\+\+\s+b\/(.+)$/;
const RE_ADDED_DECL =
  /^\+\s*(?:export\s+(?:default\s+)?(?:async\s+function|function|class|const|interface|type)|(?:async\s+)?function\s+[A-Za-z_$]|class\s+[A-Za-z_$]|pub\s+(?:async\s+)?(?:fn|struct|enum)|func\s+|def\s+)([^\n{;]{0,90})/;

function runGit(cwd, args, maxBuffer) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 3000,
      maxBuffer,
      detached: !hangupStopsRun,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

export function buildCharnovOscillationSnapshot(cwd) {
  if (!cwd) return '';
  const statOut = runGit(cwd, ['diff', '--no-ext-diff', '--no-color', '--stat', 'HEAD', '--'], 1024 * 1024);
  const statLines = (statOut ? statOut.trim().split('\n') : [])
    .filter(Boolean)
    .slice(0, 8);
  if (statLines.length === 0) return '';

  const u0Out = runGit(cwd, ['diff', '--no-ext-diff', '--no-color', '-U0', 'HEAD', '--'], 2 * 1024 * 1024);

  const declsByFile = new Map();
  if (u0Out) {
    let curFile = null;
    for (const ln of u0Out.split('\n')) {
      const fm = ln.match(RE_DIFF_FILE);
      if (fm) {
        curFile = fm[1].trim().replace(/^"|"$/g, '');
        continue;
      }
      if (!curFile || ln.startsWith('+++')) continue;
      const dm = ln.match(RE_ADDED_DECL);
      if (dm) {
        const list = declsByFile.get(curFile) ?? [];
        const sig = ln.slice(1).trim().replace(/\s*\{\s*$/, '').slice(0, 100);
        if (list.length < 3 && !list.includes(sig)) list.push(sig);
        declsByFile.set(curFile, list);
      }
    }
  }

  const lines = [
    'Clean worktree fact projection (discard failed local hypotheses and re-audit your full diff against `<task>`):',
    ...statLines.map((l) => `  ${l.trim()}`),
  ];
  if (declsByFile.size > 0) {
    lines.push('Modified declarations:');
    for (const [file, sigs] of [...declsByFile.entries()].slice(0, 5)) {
      lines.push(`  - ${file}: ${sigs.join(' | ')}`);
    }
  }
  return lines.join('\n');
}
