// Deterministic $0-LLM helpers & arm definitions for Opus Workbench + Iterative Self-Falsification trials.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const RE_EXPORT_SYM = /^\+\s*(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let)\s+|pub\s+(?:async\s+)?(?:fn|struct|enum)\s+|func\s+(?:\([^)]*\)\s+)?|def\s+|class\s+)([A-Za-z_$][\w$]*)/;
const RE_DIFF_FILE = /^\+\+\+\s+b\/(.+)$/;

/**
 * $0-LLM deterministic mirror of the current worktree diff, modified exported symbols,
 * untouched sibling source modules, and discovered repo fixture/corpus paths.
 */
export function buildDiffAndInventoryMirror(cwd) {
  let diffStat = '';
  let diffU0 = '';
  try {
    diffStat = execFileSync('git', ['diff', '--no-ext-diff', '--no-color', '--stat', 'HEAD', '--'], {
      cwd, encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    diffU0 = execFileSync('git', ['diff', '--no-ext-diff', '--no-color', '-U0', 'HEAD', '--'], {
      cwd, encoding: 'utf8', timeout: 3000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    // ignore
  }

  const modifiedFiles = new Set();
  const modifiedSymbols = new Map();
  let curFile = null;
  for (const line of diffU0.split('\n')) {
    const fm = RE_DIFF_FILE.exec(line);
    if (fm) {
      curFile = fm[1].trim().replace(/^"|"$/g, '');
      modifiedFiles.add(curFile);
      continue;
    }
    if (!curFile || line.startsWith('+++')) continue;
    const sm = RE_EXPORT_SYM.exec(line);
    if (sm) {
      const set = modifiedSymbols.get(curFile) ?? new Set();
      set.add(sm[1]);
      modifiedSymbols.set(curFile, set);
    }
  }

  // Also include untracked src/ files
  try {
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim().split('\n').filter(Boolean);
    for (const u of untracked) modifiedFiles.add(u);
  } catch {
    // ignore
  }

  // Scan repo for untouched sibling src/ files and fixtures/ corpus files
  const untouchedSrc = [];
  const fixtures = [];
  function walk(dir) {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === 'target' || e.name === '__pycache__') continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        const rel = relative(cwd, full).split(sep).join('/');
        if (/\.(?:mjs|js|ts|py|go|rs)$/.test(rel) && !/(?:^|\/)tests?\/|_test\.go$/.test(rel) && !modifiedFiles.has(rel)) untouchedSrc.push(rel);
        if (rel.startsWith('fixtures/') || rel.startsWith('corpus/') || rel.startsWith('samples/') || rel.startsWith('testdata/')) {
          fixtures.push(rel);
        }
      }
    }
  }
  walk(cwd);
  untouchedSrc.sort();
  fixtures.sort();

  const lines = [];
  if (diffStat) {
    lines.push('Current worktree diff summary:');
    for (const l of diffStat.split('\n').slice(0, 10)) lines.push(`  ${l.trim()}`);
  }
  if (modifiedSymbols.size > 0) {
    lines.push('Modified exported symbols:');
    for (const [f, syms] of [...modifiedSymbols.entries()].slice(0, 6)) {
      lines.push(`  - ${f}: ${[...syms].join(', ')}`);
    }
  }
  if (untouchedSrc.length > 0) {
    lines.push(`Untouched source modules: ${untouchedSrc.slice(0, 10).join(', ')} (verify whether any requirement or parity seam touches them)`);
  }
  if (fixtures.length > 0) {
    const dirs = [...new Set(fixtures.map((f) => f.split('/').slice(0, -1).join('/')))];
    lines.push(`In-repo fixture/corpus files discovered (${fixtures.length} files under ${dirs.join(', ')}): sample ${fixtures.slice(0, 4).join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * $0-LLM deterministic manifest of files inside the persistent workbench directory.
 * Classifies artifacts into executable scripts/probes vs empirical data/logs vs prose.
 */
export function buildWorkbenchManifest(workbenchDir) {
  if (!workbenchDir || !existsSync(workbenchDir)) return { summary: '', files: [] };
  const files = [];
  function walk(dir) {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        const rel = relative(workbenchDir, full).split(sep).join('/');
        const st = statSync(full);
        const ext = extname(rel).toLowerCase();
        let kind = 'empirical';
        if (['.mjs', '.js', '.cjs', '.ts', '.py', '.sh', '.go', '.rs'].includes(ext)) kind = 'executable';
        else if (['.md'].includes(ext) && /todo|plan|journal|notes/i.test(rel)) kind = 'prose';
        let firstLine = '';
        try {
          firstLine = readFileSync(full, 'utf8').split('\n').find((l) => l.trim())?.trim().slice(0, 80) ?? '';
        } catch { /* ignore */ }
        files.push({ rel, kind, bytes: st.size, firstLine });
      }
    }
  }
  walk(workbenchDir);
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  if (files.length === 0) return { summary: '', files: [] };
  const lines = [`Persistent workbench (${workbenchDir}) artifacts:`];
  for (const f of files.slice(0, 16)) {
    lines.push(`  - [${f.kind}] ${f.rel} (${f.bytes}B)${f.firstLine ? ` — ${f.firstLine}` : ''}`);
  }
  return { summary: lines.join('\n'), files };
}

export const ARM_CONFIGS = {
  // === Trial 1: Direct Replication of Opus ===
  'stock-vanilla': {
    enableWorkbench: false,
    systemAppend: () => '',
    onGreenMilestone: () => null,
    onFinishAttempt: () => null,
  },

  'generic-recheck-control': {
    enableWorkbench: false,
    systemAppend: () => '',
    onGreenMilestone: ({ state }) => {
      if (state.milestoneFired) return null;
      state.milestoneFired = true;
      return '[check] Before finishing, carefully review your git diff against every requirement in the task and verify there are no remaining edge-case bugs or omissions.';
    },
    onFinishAttempt: () => null,
  },

  'opus-workbench-neutral': {
    enableWorkbench: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (also in env \`$WORKBENCH\`), outside the git repository. You may read, write, edit, and run temporary scripts, probes, or captured outputs there without modifying git status.`,
    onGreenMilestone: () => null,
    onFinishAttempt: () => null,
  },

  'opus-direct-turn0': {
    enableWorkbench: true,
    systemAppend: ({ workbenchDir }) => [
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside git.`,
      `Working discipline: do NOT write Markdown TODO journals. Instead, treat \`$WORKBENCH\` as executable and empirical working memory — save reusable verification scripts, stress/corpus probes, and captured outputs there. Work in iterative cycles: (1) implement a coherent part, (2) inspect \`git diff\`, (3) revisit the original requirements verbatim, (4) build and run a temporary experiment in \`$WORKBENCH\` aimed at disproving your implementation (e.g. sweeping real fixture files, adversarial multi-step error/rollback sequences, resource-leak loops, or cross-module parity checks), and (5) resolve discrepancies before continuing.`,
    ].join('\n'),
    onGreenMilestone: () => null,
    onFinishAttempt: () => null,
  },

  'opus-direct-milestone': {
    enableWorkbench: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside the git repository. You may write and run temporary scripts, probes, or saved baselines there without dirtying git status.`,
    onGreenMilestone: ({ state, workbenchDir }) => {
      if (state.milestoneFired) return null;
      state.milestoneFired = true;
      return [
        '[milestone: iterative self-falsification] Your tests pass, but passing unit tests frequently miss edge-case, state, leak, or cross-module defects. Before finishing:',
        '1. Inspect `git diff` across the subsystem(s) you changed.',
        '2. Re-read every clause in the task requirements verbatim.',
        `3. Write and run one standalone disproving experiment in \`${workbenchDir}\` (outside git) designed to break your code — e.g., sweep all fixture/corpus files in the repo, run an adversarial multi-step/error/rollback/reuse sequence, measure resource/timer/listener cleanup across repeated cycles, or check parity across every module.`,
        '4. Fix any discrepancy you uncover and re-run both your probe and `node --test`.',
      ].join('\n');
    },
    onFinishAttempt: () => null,
  },

  // === Trial 2: Workhorse-Translated Strategies (Mechanical Mirror + Executable Witness Gate) ===
  'mirror-falsifier-advisory': {
    enableWorkbench: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside git. You may write and execute temporary verification probes there without dirtying git status.`,
    onGreenMilestone: ({ state, cwd, workbenchDir }) => {
      if (state.milestoneFired) return null;
      state.milestoneFired = true;
      const mirror = buildDiffAndInventoryMirror(cwd);
      return [
        '[modulator: subsystem diff & falsification check] Unit tests pass. Before finishing, try to break your own implementation:',
        mirror,
        `Action: Re-read every requirement clause word-for-word, then write and execute ONE standalone Node script in \`${workbenchDir}/probe.mjs\` (run with \`node "$WORKBENCH/probe.mjs"\`) that actively tries to disprove your implementation against the hardest untried cases (all in-repo fixtures/corpora if present, multi-step rollback/in-flight/error reuse, caller mutation isolation, leak/timer/listener counts returning to 0, or cross-module schema/help/error-path parity). Fix every discrepancy before finishing.`,
      ].filter(Boolean).join('\n');
    },
    onFinishAttempt: () => null,
  },

  'workbench-probe-gate': {
    enableWorkbench: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside git. You may write and execute temporary verification probes there without dirtying git status.`,
    onGreenMilestone: ({ state, cwd, workbenchDir }) => {
      if (state.milestoneFired) return null;
      state.milestoneFired = true;
      const mirror = buildDiffAndInventoryMirror(cwd);
      return [
        '[modulator: subsystem diff & falsification check] Unit tests pass. Before finishing, try to disprove your implementation:',
        mirror,
        `Write and run one standalone adversarial verification script in \`${workbenchDir}\` (using the repo's language/runtime) testing real repo fixtures/testdata (if any), multi-step/error/rollback/concurrency races, resource/leak invariants, and untouched sibling modules. Fix any failure before finishing.`,
      ].filter(Boolean).join('\n');
    },
    onFinishAttempt: ({ state, cwd, workbenchDir, turn, maxTurns }) => {
      if (state.finishHoldFired || turn >= maxTurns - 2) return null;
      if (state.workbenchRuns > 0) return null;
      state.finishHoldFired = true;
      const mirror = buildDiffAndInventoryMirror(cwd);
      return [
        '[modulator: falsification-probe-hold] You have not yet run a standalone disproving experiment in `$WORKBENCH`.',
        mirror,
        `Before finishing, write ONE short standalone Node probe at \`${workbenchDir}/probe.mjs\` and run \`node "$WORKBENCH/probe.mjs"\` to actively stress-test the hardest requirement clauses (real fixture files, adversarial multi-step/error/rollback/reuse sequences, resource/timer/listener cleanup, caller-input immutability, or cross-module parity). Fix any defect it reveals, re-run \`node --test\`, then call \`finish\`.`,
      ].filter(Boolean).join('\n');
    },
  },

  'pure-finish-probe-gate': {
    enableWorkbench: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside git. You may write and execute temporary verification probes there without dirtying git status.`,
    onGreenMilestone: () => null,
    onFinishAttempt: ({ state, cwd, workbenchDir, turn, maxTurns }) => {
      if (state.finishHoldFired || turn >= maxTurns - 2) return null;
      if (state.workbenchRuns > 0) return null;
      state.finishHoldFired = true;
      const mirror = buildDiffAndInventoryMirror(cwd);
      return [
        '[modulator: finish-falsification-hold] Before finishing, run ONE independent falsification probe outside your unit tests.',
        mirror,
        `Re-read every clause in the task specification verbatim. Write a standalone script at \`${workbenchDir}/probe.mjs\` and run \`node "$WORKBENCH/probe.mjs"\` designed to DISPROVE your implementation on subtle edge cases (all repo fixtures/corpora if present, multi-step rollback/retry/in-flight races, caller mutation isolation, timer/listener/bucket leak counts, and cross-module parity across untouched files). Fix every failure it reveals, re-run \`node --test\`, and then call \`finish\`.`,
      ].filter(Boolean).join('\n');
    },
  },

  // === Trial 3: Context Compaction + Executable/Empirical Workbench Bridge (Ember + DeepSeek) ===
  'stock-compacted': {
    enableWorkbench: false,
    compactAtTurn: 7,
    compactionBridge: false,
    systemAppend: () => '',
    onGreenMilestone: () => null,
    onFinishAttempt: () => null,
  },

  'workbench-compaction-bridge': {
    enableWorkbench: true,
    compactAtTurn: 7,
    compactionBridge: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside git. It persists across context compactions. Save reusable verification scripts, probes, and captured baselines/logs there rather than Markdown TODO lists.`,
    onGreenMilestone: () => null,
    onFinishAttempt: () => null,
  },

  'workbench-compaction-and-falsifier': {
    enableWorkbench: true,
    compactAtTurn: 7,
    compactionBridge: true,
    systemAppend: ({ workbenchDir }) =>
      `A persistent scratch workbench directory is available at \`${workbenchDir}\` (env \`$WORKBENCH\`), outside git. It persists across context compactions. Save reusable verification scripts, probes, and captured baselines/logs there rather than Markdown TODO lists.`,
    onGreenMilestone: ({ state, cwd, workbenchDir }) => {
      if (state.milestoneFired) return null;
      state.milestoneFired = true;
      const mirror = buildDiffAndInventoryMirror(cwd);
      return [
        '[modulator: subsystem diff & falsification check] Unit tests pass. Before finishing, try to break your own implementation:',
        mirror,
        `Write and run one standalone adversarial verification script in \`${workbenchDir}\` (using the repo's language/runtime) testing real repo fixtures/testdata (if any), multi-step/error/rollback/concurrency races, resource/leak invariants, and untouched sibling modules. Fix any failure before finishing.`,
      ].filter(Boolean).join('\n');
    },
    onFinishAttempt: ({ state, cwd, workbenchDir, turn, maxTurns }) => {
      if (state.finishHoldFired || turn >= maxTurns - 2) return null;
      if (state.workbenchRunsPostCompact > 0) return null;
      state.finishHoldFired = true;
      const mirror = buildDiffAndInventoryMirror(cwd);
      const wb = buildWorkbenchManifest(workbenchDir);
      return [
        '[modulator: post-compaction-falsification-hold] You have not yet run a standalone disproving probe in `$WORKBENCH` since compaction.',
        mirror,
        wb.summary,
        `Re-read the original task requirements verbatim, then write/run or extend a standalone verification probe in \`${workbenchDir}\` (outside git, using the repo's runtime) targeting the hardest untried edge cases (repo fixtures/testdata, rollback/error reuse, race/leak counts, or cross-module parity). Fix any defect it exposes, re-run the repo test suite, then call \`finish\`.`,
      ].filter(Boolean).join('\n');
    },
  },
};
