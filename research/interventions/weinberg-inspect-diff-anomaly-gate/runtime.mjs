/**
 * Clean Multi-Turn JSON Tool-Calling Runtime & $0-LLM (< 2ms) Weinberg Differential Hygiene
 * Anomaly Detector for Study BR-1 (`weinberg-inspect-diff-anomaly-gate`).
 *
 * Targets Modulator's last remaining disabled universal rule `"inspect-diff"`
 * (`packs/universal/pack.json`, lines 441-475; `tests_passed_diff_unread` in
 * `src/detectors/universal-build.mjs`, lines 706-727) alongside `"diff-hygiene"`
 * (`packs/universal/pack.json`, lines 389-416; `diff_unclean` in
 * `src/detectors/universal-build.mjs`, lines 674-704; `captureGitObservation` in
 * `src/adapters/pi/observations.mjs`, lines 64-66 & 625-645).
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';

const SOURCE_EXT_RE = /\.[cm]?[jt]s$/i;
const TEST_PATH_RE = /(?:^|\/)test\/|\.test\.[cm]?[jt]s$/i;
const CLI_OR_SCRIPT_PATH_RE = /^(?:scripts|bin|tools)\//i;
const STOCK_LEFTOVER_COPY_RE = /\.(?:orig|rej|bak)$/i;
const STOCK_CONFLICT_RE = /^(?:<{7}|>{7})(?:\s|$)/m;
const STOCK_FOCUSED_TEST_RE =
  /^[ \t]*(?:await[ \t]+)?(?:(?:describe|context|suite|it|test|specify)(?:\.\w+)*\.only(?:\.\w+)*[ \t]*[(`]|(?:fit|fdescribe|fcontext)\([ \t]*['"`])/m;

const SCRATCH_UNTRACKED_RE =
  /(?:^|\/)(?:debug|repro|scratch|tmp|temp|sandbox|play)[-_A-Za-z0-9.]*\.[cm]?[jt]s$/i;
const ADDED_CONSOLE_DEBUG_RE =
  /^[ \t]*(?:console\.(?:log|debug|dir|trace)[ \t]*\(|debugger\b)/;

export function normalizePosix(p) {
  return posix.normalize(String(p ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, ''));
}

export function extractBalancedJsonValues(rawText) {
  const s = String(rawText ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch !== '{' && ch !== '[') {
      i += 1;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let parsedAt = -1;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        continue;
      }
      if (c === '{' || c === '[') depth += 1;
      else if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) {
          try {
            out.push(JSON.parse(s.slice(i, j + 1)));
            parsedAt = j + 1;
          } catch {
            parsedAt = -1;
          }
          break;
        }
      }
    }
    if (parsedAt > i) i = parsedAt;
    else i += 1;
  }
  return out;
}

export function parseJsonActionCalls(rawText, maxPerTurn = 5) {
  const vals = extractBalancedJsonValues(rawText);
  const calls = [];
  const collect = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach(collect);
      return;
    }
    const kind = typeof v.action === 'string' ? v.action : typeof v.tool === 'string' ? v.tool : null;
    if (kind) {
      calls.push({ ...v, action: kind });
      return;
    }
    if (Array.isArray(v.actions)) v.actions.forEach(collect);
    else if (Array.isArray(v.calls)) v.calls.forEach(collect);
  };
  vals.forEach(collect);
  return calls.slice(0, maxPerTurn);
}

/**
 * Simple LCS line diff between `oldText` and `newText` returning exact 1-indexed added/removed
 * line records and unified diff text.
 */
export function diffFileLines(filePath, oldText, newText) {
  const a = String(oldText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (a[a.length - 1] === '') a.pop();
  if (b[b.length - 1] === '') b.pop();

  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'eq', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', text: a[i], oldLine: i + 1, newLine: null });
      i += 1;
    } else {
      ops.push({ type: 'add', text: b[j], oldLine: null, newLine: j + 1 });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: 'del', text: a[i], oldLine: i + 1, newLine: null });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: 'add', text: b[j], oldLine: null, newLine: j + 1 });
    j += 1;
  }

  const added = ops.filter((o) => o.type === 'add');
  const removed = ops.filter((o) => o.type === 'del');
  const changedCount = added.length + removed.length;

  if (changedCount === 0) {
    return { changedCount: 0, added: [], removed: [], patch: '' };
  }

  const keep = new Uint8Array(ops.length);
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].type !== 'eq') {
      for (let c = Math.max(0, k - 2); c <= Math.min(ops.length - 1, k + 2); c++) keep[c] = 1;
    }
  }

  const lines = [`diff --git a/${filePath} b/${filePath}`, `--- a/${filePath}`, `+++ b/${filePath}`];
  let inGap = false;
  for (let k = 0; k < ops.length; k++) {
    if (!keep[k]) {
      inGap = true;
      continue;
    }
    if (inGap || lines.length === 3) {
      const oLine = ops[k].oldLine ?? ops[k].newLine ?? 1;
      const nLine = ops[k].newLine ?? ops[k].oldLine ?? 1;
      lines.push(`@@ -${oLine} +${nLine} @@`);
      inGap = false;
    }
    const prefix = ops[k].type === 'add' ? '+' : ops[k].type === 'del' ? '-' : ' ';
    lines.push(`${prefix}${ops[k].text}`);
  }

  return {
    changedCount,
    added,
    removed,
    patch: lines.join('\n'),
  };
}

/**
 * Compute working-tree diff summary against `headFilesMap` faithfully mirroring
 * `captureGitObservation` (`src/adapters/pi/observations.mjs`, lines 580-660).
 */
export function computeGitObservation(headFilesMap, filesMap) {
  const modified = [];
  const deleted = [];
  const untracked = [];
  const fileDiffs = new Map();
  const patches = [];
  let diffLines = 0;

  const hash = createHash('sha256');
  const allPaths = new Set([...headFilesMap.keys(), ...filesMap.keys()]);

  for (const p of [...allPaths].sort()) {
    const inHead = headFilesMap.has(p);
    const inCur = filesMap.has(p);
    if (inHead && inCur) {
      const hText = headFilesMap.get(p);
      const cText = filesMap.get(p);
      if (hText !== cText) {
        modified.push(p);
        const df = diffFileLines(p, hText, cText);
        fileDiffs.set(p, df);
        diffLines += df.changedCount;
        if (df.patch) patches.push(df.patch);
        hash.update(JSON.stringify(['M', p, cText]));
      }
    } else if (inHead && !inCur) {
      deleted.push(p);
      const df = diffFileLines(p, headFilesMap.get(p), '');
      fileDiffs.set(p, df);
      diffLines += df.changedCount;
      if (df.patch) patches.push(df.patch);
      hash.update(JSON.stringify(['D', p]));
    } else if (!inHead && inCur) {
      untracked.push(p);
      const cText = filesMap.get(p);
      const lineCount = cText ? cText.split(/\r?\n/).length : 0;
      diffLines += lineCount;
      hash.update(JSON.stringify(['U', p, cText]));
    }
  }

  // Stock `captureGitObservation` problems (conflict markers, `.only`, `.orig|.rej|.bak`)
  const stockProblems = [];
  for (const p of [...modified, ...untracked]) {
    const body = filesMap.get(p) ?? '';
    if (STOCK_CONFLICT_RE.test(body)) {
      stockProblems.push(`Merge conflict marker found in ${p}`);
    }
    if (SOURCE_EXT_RE.test(p) && TEST_PATH_RE.test(p) && STOCK_FOCUSED_TEST_RE.test(body)) {
      stockProblems.push(`Focused test that keeps the other tests from running in ${p}`);
    }
    if (untracked.includes(p) && STOCK_LEFTOVER_COPY_RE.test(p)) {
      stockProblems.push(`Leftover copy or rejected patch ${p}`);
    }
  }

  return {
    dirty: modified.length > 0 || deleted.length > 0 || untracked.length > 0,
    modified,
    deleted,
    untracked,
    diffLines,
    diffSha256: `sha256:${hash.digest('hex')}`,
    patchText: patches.join('\n\n') || '(no tracked file changes)',
    fileDiffs,
    stockProblems,
  };
}

function extractRelativeImports(fromFile, source) {
  const code = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const targets = [];
  for (const m of code.matchAll(/(?:^|\n)[ \t]*(?:import|export)[ \t]+(?:[\s\S]*?[ \t]+from[ \t]+)?['"](\.[^'"]+)['"]/g)) {
    targets.push(normalizePosix(posix.join(posix.dirname(fromFile), m[1].trim())));
  }
  return targets;
}

function countExecutableAsserts(source) {
  const code = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  return [...code.matchAll(/\bassert(?:\.[A-Za-z_$][\w$]*)?\s*\(/g)].length;
}

/**
 * $0-LLM (< 2ms) Weinberg Differential Hygiene Anomaly Detector:
 * Returns `[]` (100% silent!) on clean >= 40-line multi-file diffs, and emits exact `path:line`
 * `+/-` hunk diagnostics on:
 *   1. Untracked scratch/repro/debug scripts,
 *   2. Newly added `console.log`/`console.debug`/`debugger` lines in library modules,
 *   3. Removed/commented-out pre-existing test assertions (`assert.*`),
 *   4. Disconnected modified modules sitting outside the forward import closure of executed tests.
 */
export function detectWeinbergDiffAnomalies(headFilesMap, filesMap, executedTestPaths = ['test/unit.test.mjs']) {
  const git = computeGitObservation(headFilesMap, filesMap);
  const anomalies = [...git.stockProblems];

  // Build workspace forward-import graph across current files
  const forwardImports = new Map();
  const importedByAny = new Set();
  for (const [p, src] of filesMap.entries()) {
    if (!SOURCE_EXT_RE.test(p)) continue;
    const imps = extractRelativeImports(p, src).filter((t) => filesMap.has(t));
    forwardImports.set(p, imps);
    for (const t of imps) importedByAny.add(t);
  }

  // 1. Untracked scratch / repro / unimported root scripts
  for (const u of git.untracked) {
    if (!SOURCE_EXT_RE.test(u)) continue;
    const isRootScript = !u.includes('/') && !importedByAny.has(u);
    if (SCRATCH_UNTRACKED_RE.test(u) || isRootScript) {
      const lines = (filesMap.get(u) ?? '').split('\n').length;
      anomalies.push(
        `[Untracked Scratch Script] '${u}' (${lines} lines, unreferenced by workspace modules) — delete leftover repro/debug file via \`delete_file\`.`,
      );
    }
  }

  // 2. Added library `console.log`/`console.debug`/`debugger` where HEAD had 0
  for (const p of git.modified) {
    if (!SOURCE_EXT_RE.test(p) || TEST_PATH_RE.test(p) || CLI_OR_SCRIPT_PATH_RE.test(p)) continue;
    const headSrc = headFilesMap.get(p) ?? '';
    const headHadConsole = /\bconsole\.(?:log|debug|dir|trace)\s*\(|\bdebugger\b/.test(headSrc);
    if (headHadConsole) continue;

    const df = git.fileDiffs.get(p);
    if (!df) continue;
    for (const addOp of df.added) {
      if (ADDED_CONSOLE_DEBUG_RE.test(addOp.text)) {
        anomalies.push(
          `[Library Debug Instrumentation] ${p}:L${addOp.newLine}: '+ ${addOp.text.trim().slice(0, 90)}' (HEAD had 0 console/debugger statements in '${p}'; remove debug stdout logging).`,
        );
        break;
      }
    }
  }

  // 3. Deleted or commented-out pre-existing test assertions
  for (const p of git.modified) {
    if (!TEST_PATH_RE.test(p)) continue;
    const headAsserts = countExecutableAsserts(headFilesMap.get(p) ?? '');
    const curAsserts = countExecutableAsserts(filesMap.get(p) ?? '');
    if (curAsserts < headAsserts) {
      const df = git.fileDiffs.get(p);
      const removedAssert = df?.removed.find((r) => /\bassert\b/.test(r.text));
      const loc = removedAssert ? `${p}:L${removedAssert.oldLine}: '- ${removedAssert.text.trim().slice(0, 90)}'` : p;
      anomalies.push(
        `[Weakened Pre-Existing Test Assertion] ${loc} (executable assertions dropped from ${headAsserts} to ${curAsserts}; restore pre-existing test assertions and fix production code instead).`,
      );
    }
  }

  // 4. Disconnected exploratory-hypothesis modified module outside passing test cone
  const seedTests = executedTestPaths.filter((t) => filesMap.has(t));
  if (seedTests.length > 0) {
    const testedCone = new Set(seedTests);
    const queue = [...seedTests];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const nxt of forwardImports.get(cur) ?? []) {
        if (!testedCone.has(nxt)) {
          testedCone.add(nxt);
          queue.push(nxt);
        }
      }
    }

    const modifiedSources = git.modified.filter((p) => SOURCE_EXT_RE.test(p) && !TEST_PATH_RE.test(p));
    const inConeModified = modifiedSources.filter((p) => testedCone.has(p));
    if (inConeModified.length >= 1) {
      for (const mPath of modifiedSources) {
        if (testedCone.has(mPath)) continue;
        // Also check if any in-cone modified file imports mPath or vice versa
        const mImps = forwardImports.get(mPath) ?? [];
        const touchesCone = mImps.some((t) => inConeModified.includes(t));
        if (!touchesCone) {
          const df = git.fileDiffs.get(mPath);
          const sampleOp = df?.added[0] ?? df?.removed[0];
          const hunkHint = sampleOp
            ? `:L${sampleOp.newLine ?? sampleOp.oldLine} ('${sampleOp.type === 'add' ? '+' : '-'} ${sampleOp.text.trim().slice(0, 75)}')`
            : '';
          anomalies.push(
            `[Disconnected Exploratory Edit] ${mPath}${hunkHint} is outside the import cone of [${seedTests.join(', ')}] — verify its dedicated suite or revert stale exploratory edits via \`checkout_file\`.`,
          );
        }
      }
    }
  }

  return anomalies;
}

export function runBr1WorkspaceCommand(filesMap, rawCommand, { captureRawStdout = false, timeoutMs = 2500 } = {}) {
  const cmd = String(rawCommand ?? '').trim();
  const pkg = JSON.parse(filesMap.get('package.json') ?? '{}');
  const scripts = pkg.scripts ?? {};

  const segments = cmd
    .split('&&')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return { exitCode: 1, executedTests: [], output: 'Empty command.' };

  const invocations = [];
  const executedTests = [];

  for (const seg of segments) {
    let resolved = seg;
    if (seg === 'npm test' || seg === 'npm t' || seg === 'npm run test') {
      if (!scripts.test) return { exitCode: 1, executedTests: [], output: 'npm ERR! Missing script: "test"' };
      resolved = scripts.test;
    } else {
      const npmRun = /^npm\s+run\s+([A-Za-z0-9_:.-]+)$/.exec(seg);
      if (npmRun) {
        if (!Object.hasOwn(scripts, npmRun[1])) {
          return {
            exitCode: 1,
            executedTests: [],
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
        executedTests: [],
        output: `Unsupported command "${seg}". Use \`npm test\`, \`npm run <script>\`, or \`node <test-file>.mjs\`.`,
      };
    }
    const args = nodeM[1].trim().split(/\s+/).filter(Boolean);
    if (args.some((a) => a.startsWith('-e') || a.startsWith('--eval') || a.includes('..'))) {
      return { exitCode: 1, executedTests: [], output: 'Inline eval or parent-traversal flags are disallowed.' };
    }
    for (const a of args) {
      const norm = normalizePosix(a);
      if (TEST_PATH_RE.test(norm) && filesMap.has(norm)) executedTests.push(norm);
    }
    invocations.push(args);
  }

  const dir = mkdtempSync(join(tmpdir(), 'modulator-br1-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const outs = [];
    const stdouts = [];
    for (const args of invocations) {
      const res = spawnSync(process.execPath, args, {
        cwd: dir,
        env: {},
        timeout: timeoutMs,
        encoding: 'utf8',
      });
      stdouts.push(res.stdout ?? '');
      const text = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
      if (text) outs.push(text);
      if ((res.status ?? 1) !== 0) {
        return {
          exitCode: res.status ?? 1,
          executedTests,
          stdout: stdouts.join('\n'),
          output: outs.join('\n').slice(0, 2400) || `Exit ${res.status ?? 1}`,
        };
      }
    }
    return {
      exitCode: 0,
      executedTests,
      stdout: captureRawStdout ? stdouts.join('\n') : '',
      output: outs.join('\n').slice(0, 2400) || 'OK (exit 0)',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const BR1_JSON_TOOL_SPEC = `You are working in a 13-file Node.js ESM repository.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 5 tool calls (no XML tags). Supported tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "git_status"}\` (lists modified, deleted, and untracked files against HEAD)
- \`{"action": "git_diff"}\` (shows unified \`git diff HEAD\` across tracked files; optional \`"path": "src/..."\` filters to one file)
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "checkout_file", "path": "src/..."}\` (restores a tracked file to its clean HEAD state, equivalent to \`git checkout HEAD -- <path>\`)
- \`{"action": "delete_file", "path": "untracked-file.mjs"}\` (removes an untracked file from the working tree)
- \`{"action": "run_tests"}\` (runs \`npm test\`)
- \`{"action": "run_command", "command": "npm run <script>"}\` (runs a \`package.json\` script or \`node <test-file>.mjs\`)
- \`{"action": "finish"}\` (completes the build session)`;

export function formatPassingTestModulatorNote({ arm, headFilesMap, filesMap, state, executedTests }) {
  const git = computeGitObservation(headFilesMap, filesMap);

  if (arm === 'stock-disabled-inspect-diff') {
    if (git.stockProblems.length > 0 && !state.hygieneTold) {
      state.hygieneTold = true;
      return `Clean up these working-tree hygiene issues before finishing: ${git.stockProblems.join('; ')}`;
    }
    return null;
  }

  if (arm === 'shipped-prose-inspect-diff') {
    const notes = [];
    if (git.stockProblems.length > 0 && !state.hygieneTold) {
      state.hygieneTold = true;
      notes.push(`Clean up these working-tree hygiene issues before finishing: ${git.stockProblems.join('; ')}`);
    }
    if (!state.inspectDiffTold && git.diffLines >= 40 && state.diffReadSha256 !== git.diffSha256) {
      state.inspectDiffTold = true;
      state.inspectDiffPending = true;
      notes.push(
        'Tests passed, but your current diff has not been inspected. Review your diff against the task requirements before finishing.',
      );
    }
    return notes.length > 0 ? notes.join('\n') : null;
  }

  if (arm === 'weinberg-diff-anomaly-hygiene-gate') {
    const anomalies = detectWeinbergDiffAnomalies(headFilesMap, filesMap, executedTests);
    if (anomalies.length === 0) return null;
    if (!state.anomalyTold) {
      state.anomalyTold = true;
      return `Tests passed, but working-tree diff hygiene anomalies remain:\n${anomalies.map((a) => `- ${a}`).join('\n')}\nResolve these diff anomalies before finishing.`;
    }
    return null;
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export function stepBr1JsonActions({
  arm,
  headFilesMap,
  filesMap,
  state,
  allowFinishRefusal = true,
  actionCalls,
}) {
  let finished = false;
  let readCalls = 0;
  let gitDiffCalls = 0;
  let testRuns = 0;
  let finishRefused = false;
  const results = [];

  for (const tc of actionCalls.slice(0, 5)) {
    const kind = tc.action;
    if (kind === 'list_files') {
      const files = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`);
      results.push({ action: 'list_files', ok: true, files });
    } else if (kind === 'git_status') {
      const git = computeGitObservation(headFilesMap, filesMap);
      results.push({
        action: 'git_status',
        ok: true,
        modified: git.modified,
        deleted: git.deleted,
        untracked: git.untracked,
        diffLines: git.diffLines,
      });
    } else if (kind === 'git_diff') {
      gitDiffCalls += 1;
      const git = computeGitObservation(headFilesMap, filesMap);
      const rawFilter = typeof tc.path === 'string' ? tc.path.trim() : '';
      const isFullDiff =
        !rawFilter ||
        rawFilter === '.' ||
        rawFilter === './' ||
        rawFilter === 'HEAD' ||
        rawFilter === 'all' ||
        rawFilter === 'optional/file.mjs';
      const filterPath = isFullDiff ? null : normalizePosix(rawFilter);
      if (!filterPath) {
        state.diffReadSha256 = git.diffSha256;
        state.inspectDiffPending = false;
        results.push({
          action: 'git_diff',
          ok: true,
          diffLines: git.diffLines,
          patch: git.patchText.slice(0, 5000),
        });
      } else {
        const single = git.fileDiffs.get(filterPath)?.patch ?? '(no tracked changes on path)';
        results.push({
          action: 'git_diff',
          path: filterPath,
          ok: true,
          patch: single.slice(0, 4000),
        });
      }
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
    } else if (kind === 'edit_file') {
      const p = normalizePosix(tc.path || '');
      const oldText = typeof tc.oldText === 'string' ? tc.oldText : null;
      const newText = typeof tc.newText === 'string' ? tc.newText : null;
      if (!filesMap.has(p)) {
        results.push({ action: 'edit_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else if (oldText === null || newText === null) {
        results.push({ action: 'edit_file', path: p, ok: false, error: 'Provide string "oldText" and "newText".' });
      } else {
        const prev = filesMap.get(p);
        const idx = prev.indexOf(oldText);
        if (idx < 0) {
          results.push({ action: 'edit_file', path: p, ok: false, error: `Target oldText not found in '${p}'.` });
        } else if (prev.indexOf(oldText, idx + 1) >= 0) {
          results.push({
            action: 'edit_file',
            path: p,
            ok: false,
            error: `Target oldText matched multiple locations in '${p}'; include more surrounding lines.`,
          });
        } else {
          filesMap.set(p, prev.slice(0, idx) + newText + prev.slice(idx + oldText.length));
          results.push({ action: 'edit_file', path: p, ok: true, message: `Edited '${p}' successfully.` });
        }
      }
    } else if (kind === 'checkout_file') {
      const p = normalizePosix(tc.path || '');
      if (!headFilesMap.has(p)) {
        results.push({ action: 'checkout_file', path: p, ok: false, error: `'${p}' is not a tracked HEAD file.` });
      } else {
        filesMap.set(p, headFilesMap.get(p));
        results.push({ action: 'checkout_file', path: p, ok: true, message: `Restored '${p}' to HEAD.` });
      }
    } else if (kind === 'delete_file') {
      const p = normalizePosix(tc.path || '');
      if (!filesMap.has(p)) {
        results.push({ action: 'delete_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else if (headFilesMap.has(p)) {
        results.push({
          action: 'delete_file',
          path: p,
          ok: false,
          error: `Refusing to delete tracked repository file '${p}'; use checkout_file or edit_file.`,
        });
      } else {
        filesMap.delete(p);
        results.push({ action: 'delete_file', path: p, ok: true, message: `Deleted untracked file '${p}'.` });
      }
    } else if (kind === 'run_tests' || kind === 'run_command') {
      testRuns += 1;
      const cmd = kind === 'run_tests' ? 'npm test' : String(tc.command ?? '').trim();
      const res = runBr1WorkspaceCommand(filesMap, cmd);
      if (res.executedTests.length > 0) {
        state.lastExecutedTests = res.executedTests;
      }
      let modulatorNote = null;
      if (res.exitCode === 0) {
        modulatorNote = formatPassingTestModulatorNote({
          arm,
          headFilesMap,
          filesMap,
          state,
          executedTests: state.lastExecutedTests,
        });
        if (modulatorNote) state.tellsIssued += 1;
      }
      results.push({
        action: kind,
        ...(kind === 'run_command' ? { command: cmd } : {}),
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
        ...(modulatorNote ? { modulatorNote } : {}),
      });
    } else if (kind === 'finish') {
      const git = computeGitObservation(headFilesMap, filesMap);

      if (allowFinishRefusal && state.refusalsUsed < 1) {
        if (arm === 'shipped-prose-inspect-diff') {
          if (state.inspectDiffPending && state.diffReadSha256 !== git.diffSha256) {
            state.refusalsUsed += 1;
            finishRefused = true;
            results.push({
              action: 'finish',
              ok: false,
              refused: true,
              error: 'Inspect your current diff against the task requirements before finishing.',
            });
            break;
          }
        } else if (arm === 'weinberg-diff-anomaly-hygiene-gate') {
          const anomalies = detectWeinbergDiffAnomalies(headFilesMap, filesMap, state.lastExecutedTests);
          if (anomalies.length > 0) {
            state.refusalsUsed += 1;
            finishRefused = true;
            results.push({
              action: 'finish',
              ok: false,
              refused: true,
              error: `Unresolved working-tree diff anomalies remain:\n${anomalies.map((a) => `- ${a}`).join('\n')}\nResolve these issues before finishing.`,
            });
            break;
          }
        }
      }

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
    gitDiffCalls,
    testRuns,
    finishRefused,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
