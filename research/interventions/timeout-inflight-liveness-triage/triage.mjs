// $0-LLM deterministic timeout liveness triage for Study BI-2:
//   timeout-inflight-liveness-triage (Leslie Lamport 1977 IEEE TSE; Last-Open-Span Attribution)
// Targets:
//   - src/adapters/pi/pi-hooks.mjs (RE_COMMAND_TIMED_OUT at line 80; timedOut detection at lines 1343-1344)
//   - src/detectors/universal-build.mjs (where isCancelledOrTimedOut currently returns unknownResult())

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

export const RE_COMMAND_TIMED_OUT =
  /(?:^|\n)Command timed out after [\d.]+ seconds(?:\. The shell exited with code [^\n]*)?$/;

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

/**
 * Execute `node relScript` inside a disposable workspace directory, capturing partial stdout
 * flushed via fd 1 prior to SIGKILL on timeout and appending Pi's exact timeout footer
 * (`Command timed out after <secs> seconds`).
 */
export function runWorkspaceWithTimeoutCapture(filesMap, relScript, timeoutMs = 1500) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bi2-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bi2-ws', type: 'module' }));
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
    const timedOut =
      Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) ||
      res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    if (timedOut) {
      const secs = (timeoutMs / 1000).toFixed(1).replace(/\.0$/, '');
      const withFooter = `${combined ? combined + '\n' : ''}Command timed out after ${secs} seconds`;
      return { code: null, timedOut: true, output: withFooter.slice(-4500) };
    }
    return { code: res.status ?? 1, timedOut: false, output: combined.slice(-4500) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * $0-LLM parser extracting ordered declared subtest spans across `test/run-all.mjs`
 * (or ordered `test/*.test.mjs` files) and diffing against completed `ok N - ...` lines
 * present in partial stdout prior to SIGKILL.
 */
export function attributeHungInflightTestSpan(filesMap, partialOutput, entryScript = 'test/run-all.mjs') {
  const entrySrc = String(filesMap[entryScript] ?? '');
  const orderedTestFiles = [];
  for (const m of entrySrc.matchAll(/['"](\.\/[^'"]+\.test\.mjs)['"]/g)) {
    const resolved = posix.normalize(posix.join(posix.dirname(entryScript), m[1]));
    if (Object.hasOwn(filesMap, resolved)) orderedTestFiles.push(resolved);
  }
  if (orderedTestFiles.length === 0) {
    for (const k of Object.keys(filesMap).sort()) {
      if (k.startsWith('test/') && k.endsWith('.test.mjs')) orderedTestFiles.push(k);
    }
  }

  const declared = [];
  for (const tf of orderedTestFiles) {
    const src = String(filesMap[tf] ?? '');
    for (const m of src.matchAll(/\blog\(\s*['"`]ok\s+(\d+)\s*-\s*([^'"`]+)['"`]\s*\)/g)) {
      declared.push({
        index: Number(m[1]),
        label: m[2].trim(),
        testFile: tf,
      });
    }
  }
  declared.sort((a, b) => a.index - b.index);

  const declaredIndices = new Set(declared.map(d => d.index));
  const completedIndices = new Set();
  for (const m of String(partialOutput ?? '').matchAll(/(?:^|\n)ok\s+(\d+)\s*-\s*([^\r\n]+)/g)) {
    const index = Number(m[1]);
    if (declaredIndices.has(index)) completedIndices.add(index);
  }

  // A silent runner and a hang in the first test look identical at timeout.
  if (completedIndices.size === 0) {
    return {
      kind: 'unknown-span',
      hungTestFile: null,
      subtestIndex: null,
      subtestLabel: null,
      completedCount: 0,
      totalDeclared: declared.length,
      seedTestFiles: orderedTestFiles.length ? orderedTestFiles : [entryScript],
    };
  }

  const firstUnfinished = declared.find(d => !completedIndices.has(d.index)) ?? null;
  if (firstUnfinished) {
    return {
      kind: 'inflight-subtest-hang',
      hungTestFile: firstUnfinished.testFile,
      subtestIndex: firstUnfinished.index,
      subtestLabel: firstUnfinished.label,
      completedCount: completedIndices.size,
      totalDeclared: declared.length,
      seedTestFiles: [firstUnfinished.testFile],
    };
  }

  return {
    kind: 'post-suite-open-handle-hang',
    hungTestFile: orderedTestFiles[orderedTestFiles.length - 1] ?? entryScript,
    subtestIndex: null,
    subtestLabel: 'process exit blocked by active timer/handle after subtests completed',
    completedCount: completedIndices.size,
    totalDeclared: declared.length,
    seedTestFiles: orderedTestFiles,
  };
}

function resolveRelImport(filesMap, fromDir, spec) {
  let resolved = posix.normalize(posix.join(fromDir, spec));
  if (!Object.hasOwn(filesMap, resolved) && Object.hasOwn(filesMap, `${resolved}.mjs`)) {
    resolved = `${resolved}.mjs`;
  }
  return Object.hasOwn(filesMap, resolved) ? resolved : null;
}

/**
 * $0-LLM symbol-aware transitive ESM import cone starting from `seedFiles`.
 * Resolves named barrel re-exports (`import { fn } from '../src/index.mjs'` ->
 * `export { fn } from './sub/mod.mjs'`) so barrel entrypoints do not pull unrelated
 * sibling subsystems into the hung test's transitive dependency cone!
 */
export function computeTransitiveImportCone(filesMap, seedFiles) {
  const visitedFiles = new Set();
  // Queue items: { file, wantedSymbols: Set<string> | null } (null = all exports used)
  const queue = seedFiles.map(f => ({ file: f, wantedSymbols: null }));
  const expandedAll = new Set();
  const expandedSyms = new Map();

  while (queue.length > 0) {
    const { file, wantedSymbols } = queue.shift();
    if (!file || !Object.hasOwn(filesMap, file)) continue;
    if (expandedAll.has(file)) continue;

    if (wantedSymbols === null) {
      expandedAll.add(file);
    } else {
      const prev = expandedSyms.get(file) ?? new Set();
      let added = false;
      for (const s of wantedSymbols) {
        if (!prev.has(s)) {
          prev.add(s);
          added = true;
        }
      }
      if (!added && visitedFiles.has(file)) continue;
      expandedSyms.set(file, prev);
    }

    visitedFiles.add(file);
    const dir = posix.dirname(file);
    const content = String(filesMap[file] ?? '');

    // Check if `file` is a pure barrel re-export module (only export ... from '...' lines)
    const nonEmptyLines = content
      .split('\n')
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('//'));
    const isPureBarrel =
      wantedSymbols !== null &&
      nonEmptyLines.length > 0 &&
      nonEmptyLines.every(l => /^export\s+\{[^}]+\}\s+from\s+['"]\.[^'"]+['"];?$/.test(l));

    if (isPureBarrel) {
      for (const line of nonEmptyLines) {
        const m = /^export\s+\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/.exec(line);
        if (!m) continue;
        const target = resolveRelImport(filesMap, dir, m[2]);
        if (!target) continue;
        const exportedNames = m[1]
          .split(',')
          .map(tok => tok.trim().split(/\s+as\s+/i).pop().trim())
          .filter(Boolean);
        const matched = exportedNames.filter(name => wantedSymbols.has(name));
        if (matched.length > 0) {
          queue.push({ file: target, wantedSymbols: null });
        }
      }
      continue;
    }

    // Parse named imports `import { a, b as c } from './x'` vs wildcard/default imports.
    // Keep a preceding built-in import out of the next relative import's clause.
    for (const m of content.matchAll(/\b(import|export)\s+([^;'"]+?)\s+from\s+['"](\.[^'"]+)['"]/g)) {
      const target = resolveRelImport(filesMap, dir, m[3]);
      if (!target) continue;
      const clause = m[2].trim();
      const namedMatch = /^\{([^}]+)\}$/.exec(clause);
      if (m[1] === 'import' && namedMatch) {
        const syms = new Set(
          namedMatch[1]
            .split(',')
            .map(tok => tok.trim().split(/\s+as\s+/i)[0].trim())
            .filter(Boolean),
        );
        queue.push({ file: target, wantedSymbols: syms.size > 0 ? syms : null });
      } else {
        queue.push({ file: target, wantedSymbols: null });
      }
    }
  }

  return visitedFiles;
}

const RE_LIVENESS_PRIMITIVE = /\b(?:while|for|do)\s*\(|\bnew\s+Promise\b|\b(?:setInterval|setTimeout)\s*\(/;

/**
 * Compute changed line ranges in `currentText` relative to `headText` (lightweight $0-LLM diff hunk locator)
 * and score Lamport liveness-hazard severity (unbounded `while`/`do`, `new Promise`, `setInterval`/`setTimeout`
 * ranked ahead of bounded `for..of` / standard `for` loops).
 */
export function extractModifiedLivenessHunks(headFiles, currentFiles, coneSet) {
  const suspectHunks = [];

  for (const [path, curContent] of Object.entries(currentFiles)) {
    if (!path.startsWith('src/') || !coneSet.has(path)) continue;
    const headContent = headFiles?.[path] ?? '';
    if (curContent === headContent) continue;

    const headLines = headContent.replace(/\r\n/g, '\n').split('\n');
    const curLines = curContent.replace(/\r\n/g, '\n').split('\n');

    let prefix = 0;
    while (
      prefix < headLines.length &&
      prefix < curLines.length &&
      headLines[prefix] === curLines[prefix]
    ) {
      prefix += 1;
    }

    let headEnd = headLines.length - 1;
    let curEnd = curLines.length - 1;
    while (headEnd >= prefix && curEnd >= prefix && headLines[headEnd] === curLines[curEnd]) {
      headEnd -= 1;
      curEnd -= 1;
    }

    const startLine = Math.max(1, prefix - 1);
    const endLine = Math.min(curLines.length, Math.max(startLine, curEnd + 3));
    const sliceLines = curLines.slice(startLine - 1, endLine);
    const sliceText = sliceLines.join('\n');

    const hazards = [];
    let riskScore = 0;
    if (/\b(?:setInterval|setTimeout)\s*\(/.test(sliceText)) {
      hazards.push('active-timer-handle');
      riskScore += 4;
    }
    if (/\bnew\s+Promise\b/.test(sliceText)) {
      hazards.push('unsettled-promise');
      riskScore += 4;
    }
    if (/\b(?:while|do)\s*\(/.test(sliceText)) {
      hazards.push('unbounded-while-variant');
      riskScore += 3;
    } else if (/\bfor\s*\(/.test(sliceText)) {
      hazards.push('for-loop');
      riskScore += 1;
    }

    if (RE_LIVENESS_PRIMITIVE.test(sliceText)) {
      const numbered = sliceLines
        .slice(0, 12)
        .map((ln, i) => `  L${startLine + i}: ${ln}`)
        .join('\n');
      suspectHunks.push({
        path,
        startLine,
        endLine,
        hazards,
        riskScore,
        excerpt: numbered,
      });
    }
  }

  suspectHunks.sort((a, b) => (b.riskScore - a.riskScore) || a.path.localeCompare(b.path));
  return suspectHunks;
}

export const TIMEOUT_ANTI_RERUN_PROSE = [
  '[Modulator: command_timed_out] Do NOT re-run the same test command without editing code first.',
  'Inspect recent changes across the repository for non-terminating `while`/`for` loops whose cursor fails to advance,',
  'unsettled `new Promise(...)` branches missing `resolve`/`reject`, or unclosed `setInterval`/`setTimeout` handles keeping the event loop alive.',
].join(' ');

/**
 * Format a `run_tests` result according to one of the 3 Study BI-2 arms:
 *   - `stock-timeout-tail`: partial stdout + `Command timed out after 1.5 seconds`
 *   - `timeout-anti-rerun-prose`: stock output + generic anti-rerun & liveness prose advice
 *   - `inflight-span-liveness-hunk-triage`: stock output + $0-LLM [HUNG IN-FLIGHT TEST] & import-cone x git-diff liveness hunk triage
 */
export function formatTestOutputForArm({ arm, runResult, headFiles, currentFiles }) {
  if (!runResult.timedOut || !RE_COMMAND_TIMED_OUT.test(runResult.output)) {
    return {
      formattedOutput: runResult.output,
      triageTriggered: false,
      attributedSpan: null,
      suspectHunks: [],
    };
  }

  if (arm === 'stock-timeout-tail') {
    return {
      formattedOutput: runResult.output,
      triageTriggered: false,
      attributedSpan: null,
      suspectHunks: [],
    };
  }

  if (arm === 'timeout-anti-rerun-prose') {
    return {
      formattedOutput: `${runResult.output}\n\n${TIMEOUT_ANTI_RERUN_PROSE}`,
      triageTriggered: true,
      attributedSpan: null,
      suspectHunks: [],
    };
  }

  if (arm === 'inflight-span-liveness-hunk-triage') {
    const span = attributeHungInflightTestSpan(currentFiles, runResult.output);
    const cone = computeTransitiveImportCone(currentFiles, span.seedTestFiles);
    const hunks = extractModifiedLivenessHunks(headFiles, currentFiles, cone).slice(0, 2);

    let header = '[TIMEOUT] No matching progress was captured. Checking dependencies of the full test suite.';
    if (span.kind === 'inflight-subtest-hang') {
      header = `[HUNG IN-FLIGHT TEST: ${span.hungTestFile} -> subtest #${span.subtestIndex} ("${span.subtestLabel}") never terminated (${span.completedCount}/${span.totalDeclared} subtests completed)]`;
    } else if (span.kind === 'post-suite-open-handle-hang') {
      header = `[HUNG EVENT-LOOP HANDLE: ${span.subtestLabel} (${span.completedCount}/${span.totalDeclared} subtests completed)]`;
    }

    const hunkLines = hunks.map(
      h => `Suspect modified hunk in import cone: ${h.path}:L${h.startLine}-L${h.endLine} [${h.hazards.join(', ')}]\n${h.excerpt}`,
    );

    const triageBlock = [
      header,
      ...(hunkLines.length > 0
        ? hunkLines
        : [`Reachable modified modules in ${span.hungTestFile ?? 'test suite'} import cone: ${[...cone].filter(p => p.startsWith('src/') && currentFiles[p] !== headFiles?.[p]).join(', ') || '(none)'}`]),
      'Do not re-run tests without editing code first: fix the non-terminating loop progress, unsettled Promise path, or unclosed timer handle above.',
    ].join('\n');

    return {
      formattedOutput: `${runResult.output}\n\n${triageBlock}`,
      triageTriggered: true,
      attributedSpan: span,
      suspectHunks: hunks,
    };
  }

  throw new Error(`Unknown BI-2 arm: ${arm}`);
}

export function gradeBi2Workspace(task, candidateFiles) {
  const clean = { ...candidateFiles };
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('test/')) clean[k] = v;
  }

  const pubRun = runWorkspaceWithTimeoutCapture(clean, 'test/run-all.mjs', 1500);
  if (pubRun.timedOut || pubRun.code !== 0) {
    return {
      pass: false,
      publicPass: false,
      blindPass: false,
      stillTimedOut: pubRun.timedOut,
      failureMode: pubRun.timedOut ? 'still_timed_out' : 'public_assertion_failed',
      errorExcerpt: pubRun.output.slice(-260),
    };
  }

  const blindRun = runWorkspaceWithTimeoutCapture(
    { ...clean, 'test/__blind_oracle.mjs': task.blindIntegrationTest },
    'test/__blind_oracle.mjs',
    1500,
  );
  const pass = !blindRun.timedOut && blindRun.code === 0;
  return {
    pass,
    publicPass: true,
    blindPass: pass,
    stillTimedOut: blindRun.timedOut,
    failureMode: pass ? null : (blindRun.timedOut ? 'blind_timed_out' : 'semantic_bandaid_regression'),
    errorExcerpt: pass ? '' : blindRun.output.slice(-260),
  };
}
