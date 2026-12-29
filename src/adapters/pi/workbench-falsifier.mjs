// Deterministic $0-LLM Persistent Workbench Manifest & Diff/Inventory Falsification Mirror.
// Supports Opus-style 3-state working memory (narrative summary + executable scripts + empirical
// baselines in a git-clean directory outside the checkout) and post-green / post-compaction
// subsystem diff + sibling/fixture falsification nudges. Uses execFileSync only (embedded-engine safe).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { checkoutRoot, isPathOutsideCheckout } from './observations.mjs';
import { hangupStopsRun } from '../../hangup.mjs';
import { isTestFilePath } from '../../habit-guards.mjs';

export const WORKBENCH_MANIFEST_MARK = '[harness] Persistent workbench artifacts:';

const EXEC_EXTS = new Set([
  '.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.py', '.sh', '.bash', '.zsh', '.ps1', '.rb', '.go', '.rs', '.ex', '.exs', '.pl', '.lua', '.php',
]);
const SOURCE_EXTS = new Set([
  ...EXEC_EXTS,
  '.jsx', '.tsx', '.java', '.kt', '.kts', '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.cs', '.sql', '.html', '.css', '.scss',
]);
const PROSE_NAME = /(?:todo|plan|journal|notes|checklist|progress|summary)/i;
const CORPUS_DIRS = new Set(['fixtures', 'fixture', 'corpus', 'samples', 'testdata', 'test-fixtures', 'test_data', 'goldens', 'snapshots']);
const RE_DIFF_FILE = /^\+\+\+\s+b\/(.+)$/;
const COMMON_DECLARATIONS = [
  /^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|interface|type)\b/,
  /^pub(?:\([^)]+\))?\s+(?:async\s+)?(?:fn|struct|enum|trait)\b/,
  /^(?:func\s+(?:\([^)]+\)\s+)?[A-Z]|type\s+[A-Z]\w*\s+(?:struct|interface)\b)/,
  /^(?:(?:async\s+)?def|class|defmodule|function)\s+[A-Za-z_]/,
  /^public\s+(?:static\s+|final\s+|abstract\s+|async\s+)*(?:class\b|interface\b|enum\b|record\b|struct\b|fun\b|function\b|void\b|[A-Za-z_][\w<>[\]?]*\s+[A-Za-z_])/,
];

// Confine language-specific forms to their own files so calls and SQL strings in other languages stay out.
function isDeclaration(file, line) {
  if (COMMON_DECLARATIONS.some(pattern => pattern.test(line))) return true;
  switch (extname(file).toLowerCase()) {
    case '.c': case '.h': case '.cc': case '.cpp': case '.cxx': case '.hpp':
      return /^(?!(?:return|static|throw)\b)(?:(?:extern|inline|const|unsigned|signed)\s+)*[\w:]+\s+[*&]*[\w:]+\s*\(/.test(line);
    case '.kt': case '.kts':
      return /^(?:suspend\s+)?fun\s+\w+/.test(line);
    case '.sql':
      return /^create\s+(?:or\s+replace\s+)?(?:table|view|function|procedure|index|trigger)\b/i.test(line);
    case '.sh': case '.bash': case '.zsh':
      return /^[A-Za-z_]\w*\s*\(\s*\)\s*(?:\{|$)/.test(line);
    case '.ps1':
      return /^function\s+[\w-]+/i.test(line);
    default:
      return false;
  }
}

/**
 * Provision a persistent git-clean workbench folder inside an external scratch directory.
 * An explicit workbench replaces the default scratch subdirectory.
 */
export function provisionWorkbenchDir(scratchDir, { workbenchDir, cwd } = {}) {
  const target = workbenchDir ?? (typeof scratchDir === 'string' && scratchDir && join(scratchDir, 'workbench'));
  if (!target || typeof target !== 'string') return null;
  const dir = resolve(target);
  try {
    if (cwd && !isPathOutsideCheckout(dir, checkoutRoot(cwd))) return null;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  } catch {
    return null;
  }
}

/**
 * Walk `workbenchDir` (bounded depth & file count) and build a compact $0-LLM manifest
 * separating executable verification scripts/probes from empirical baselines/logs.
 */
export function buildWorkbenchManifest(workbenchDir, { maxFiles = 16, maxChars = 1600 } = {}) {
  const empty = { summary: '', files: [], counts: { executable: 0, empirical: 0, prose: 0 } };
  if (!workbenchDir || typeof workbenchDir !== 'string' || !existsSync(workbenchDir)) return empty;

  const files = [];
  function walk(dir, depth) {
    if (depth > 3 || files.length >= maxFiles * 2) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles * 2) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        let bytes = 0;
        try {
          bytes = statSync(full).size;
        } catch {
          continue;
        }
        const rel = relative(workbenchDir, full).split(sep).join('/');
        const ext = extname(rel).toLowerCase();
        let kind = 'empirical';
        if (EXEC_EXTS.has(ext)) kind = 'executable';
        else if (ext === '.md' && PROSE_NAME.test(rel)) kind = 'prose';
        let firstLine = '';
        if (bytes > 0 && bytes <= 512 * 1024) {
          try {
            firstLine = readFileSync(full, 'utf8')
              .split(/\r?\n/)
              .find((l) => l.trim())
              ?.trim()
              .slice(0, 72).toWellFormed() ?? '';
          } catch {
            // binary or unreadable
          }
        }
        files.push({ rel, kind, bytes, firstLine });
      }
    }
  }
  walk(workbenchDir, 0);
  files.sort((a, b) => a.rel.localeCompare(b.rel));

  const counts = {
    executable: files.filter((f) => f.kind === 'executable').length,
    empirical: files.filter((f) => f.kind === 'empirical').length,
    prose: files.filter((f) => f.kind === 'prose').length,
  };
  if (files.length === 0) return empty;

  const lines = [`${WORKBENCH_MANIFEST_MARK} (${workbenchDir})`];
  for (const f of files.slice(0, maxFiles)) {
    const preview = f.firstLine ? ` — ${f.firstLine}` : '';
    const line = `  - [${f.kind}] ${f.rel} (${f.bytes}B)${preview}`;
    if (lines.join('\n').length + line.length + 1 > maxChars) break;
    lines.push(line);
  }
  if (files.length > lines.length - 1) lines.push('  ... more files omitted');
  return { summary: lines.join('\n').slice(0, maxChars).toWellFormed(), files, counts };
}

function runGit(cwd, args, maxBuffer = 1024 * 1024) {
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

/**
 * Deterministic $0-LLM mirror of current git diff stat, modified declarations,
 * untouched sibling source files in touched directories, and discovered fixture/corpus folders.
 */
export function buildDiffAndInventoryMirror(cwd, { maxChars = 1400 } = {}) {
  if (!cwd) return '';
  const statOut = runGit(cwd, ['diff', '--no-ext-diff', '--no-color', '--stat', 'HEAD', '--']).trim();
  const u0Out = runGit(cwd, ['diff', '--no-ext-diff', '--no-color', '-U0', 'HEAD', '--'], 2 * 1024 * 1024);
  const untrackedOut = runGit(cwd, ['ls-files', '--others', '--exclude-standard']).trim();

  const modifiedFiles = new Set();
  const modifiedDecls = new Map();
  let curFile = null;
  for (const line of u0Out.split('\n')) {
    const fm = RE_DIFF_FILE.exec(line);
    if (fm) {
      curFile = fm[1].trim().replace(/^"|"$/g, '');
      modifiedFiles.add(curFile);
      continue;
    }
    if (!curFile || !line.startsWith('+') || line.startsWith('+++')) continue;
    const added = line.slice(1).trim();
    if (isDeclaration(curFile, added)) {
      const list = modifiedDecls.get(curFile) ?? [];
      const sig = added.replace(/\s*\{\s*$/, '').slice(0, 88);
      if (list.length < 3 && !list.includes(sig)) list.push(sig);
      modifiedDecls.set(curFile, list);
    }
  }
  const untracked = untrackedOut.split('\n').filter(Boolean);
  for (const path of untracked) modifiedFiles.add(path);
  if (!statOut && modifiedFiles.size === 0) return '';

  // Discover untouched sibling source modules in the exact directories the builder edited
  const touchedDirs = new Set();
  for (const f of modifiedFiles) {
    if (isTestFilePath(f)) continue;
    const d = dirname(f);
    if (d && d !== '.') touchedDirs.add(d);
  }
  const untouchedSiblings = [];
  for (const relDir of [...touchedDirs].sort().slice(0, 6)) {
    const absDir = join(cwd, relDir);
    let entries = [];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isFile() || e.name.startsWith('.')) continue;
      const rel = `${relDir}/${e.name}`;
      if (!modifiedFiles.has(rel) && !isTestFilePath(rel) && SOURCE_EXTS.has(extname(e.name).toLowerCase())) {
        untouchedSiblings.push(rel);
      }
    }
  }
  untouchedSiblings.sort();

  // Discover top-level or nested fixture/corpus directories (shallow depth <= 2)
  const corpusPaths = [];
  function scanCorpus(dir, depth) {
    if (depth > 2 || corpusPaths.length >= 4) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === '.git' || e.name === 'node_modules') continue;
      const full = join(dir, e.name);
      const rel = relative(cwd, full).split(sep).join('/');
      if (CORPUS_DIRS.has(e.name.toLowerCase())) {
        corpusPaths.push(rel);
      } else {
        scanCorpus(full, depth + 1);
      }
    }
  }
  scanCorpus(cwd, 0);

  const lines = [];
  if (statOut) {
    lines.push('Current worktree diff summary:');
    for (const l of statOut.split('\n').slice(0, 8)) lines.push(`  ${l.trim()}`);
  }
  if (untracked.length) lines.push(`Untracked files: ${untracked.slice(0, 8).join(', ')}`);
  if (modifiedDecls.size > 0) {
    lines.push('Modified declarations:');
    for (const [f, sigs] of [...modifiedDecls.entries()].slice(0, 4)) {
      lines.push(`  - ${f}: ${sigs.join(' | ')}`);
    }
  }
  if (untouchedSiblings.length > 0) {
    lines.push(`Untouched sibling modules in edited dirs: ${untouchedSiblings.slice(0, 8).join(', ')}`);
  }
  if (corpusPaths.length > 0) {
    lines.push(`Fixture/corpus dirs discovered: ${corpusPaths.join(', ')}`);
  }
  const joined = lines.join('\n');
  return joined.length <= maxChars ? joined : `${joined.slice(0, maxChars - 16)}\n... [truncated]`;
}

/**
 * Compaction block combining persistent workbench executable/empirical artifacts
 * with an explicit post-compaction `<task>` re-anchor.
 */
export function buildCompactionWorkbenchBlock(workbenchDir, { maxChars = 1800 } = {}) {
  if (!workbenchDir) return '';
  const manifest = buildWorkbenchManifest(workbenchDir, { maxChars: Math.max(400, maxChars - 240) });
  const parts = [];
  if (manifest.summary) {
    parts.push(manifest.summary);
  } else {
    parts.push(`${WORKBENCH_MANIFEST_MARK} (${workbenchDir}) — empty so far (use this external dir for reusable verification scripts and saved baselines without dirtying git).`);
  }
  parts.push(
    'Post-compaction re-anchor: re-read the original task requirements above verbatim before editing, check any untouched sibling modules, and re-run saved workbench scripts or baselines to verify ground truth on disk.',
  );
  return parts.join('\n').slice(0, maxChars).toWellFormed();
}

/**
 * Build a concise 1-shot falsification note after a passing test milestone or compaction.
 */
export function buildWorkbenchFalsificationNote({ cwd, workbenchDir, phase = 'green_milestone', includeManifest = true }) {
  const mirror = buildDiffAndInventoryMirror(cwd);
  const inventory = workbenchDir && (includeManifest || !mirror) ? buildWorkbenchManifest(workbenchDir).summary : '';
  if (!mirror && !inventory) return null;

  const targetHint = workbenchDir
    ? `in \`${workbenchDir}\` (outside git)`
    : 'in a temporary script outside git';

  const lines = [
    phase === 'post_compaction'
      ? '[workbench-compaction-bridge] Context was compacted. Before continuing edits, re-read the original task requirements verbatim and verify ground truth on disk:'
      : '[workbench-falsification-check] Unit tests pass, but happy-path tests often miss corpus, stateful, leak, or cross-module defects. Before finishing:',
  ];
  if (mirror) lines.push(mirror);
  if (includeManifest && inventory) lines.push(inventory);
  lines.push(
    `Action: re-read every clause in the task specification verbatim, then write/run ONE standalone disproving probe ${targetHint} exercising the hardest untried cases (real fixture/corpus files if present, adversarial multi-step/rollback/error reuse, observable resource/timer/listener cleanup, or cross-module parity across untouched sibling files). External workbench probes complement — never replace — the repository's own regression tests: run existing unit test suites covering every edited module and subsystem, fix any discrepancy, and re-verify.`,
  );

  return {
    key: `${phase}:${workbenchDir ?? 'none'}:${mirror.slice(0, 80)}`,
    text: lines.join('\n'),
  };
}
