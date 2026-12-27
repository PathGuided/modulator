/**
 * Two-Stage Multi-Turn JSON Tool-Calling Isolated Review -> Builder Repair Runtime &
 * $0-LLM (< 2ms) Weiser Unread 1-Hop Diff Seam Tracer for Study BR-2
 * (`weiser-review-unread-seam-tracer`).
 *
 * Targets shipped universal review rule `"trace-callers"` (`packs/universal/pack.json`,
 * lines 477-501), `calls_made` & `read_outside_diff` (`src/detectors/universal-review.mjs`,
 * lines 30-86), and `DEFAULT_SEAM_AUDIT_NUDGE` (`src/review-gates.mjs`, lines 59-60 & 252-261).
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  computeGitObservation,
  extractBalancedJsonValues,
  normalizePosix,
  parseJsonActionCalls,
} from '../weinberg-inspect-diff-anomaly-gate/runtime.mjs';

export { computeGitObservation, extractBalancedJsonValues, normalizePosix, parseJsonActionCalls };

const SOURCE_EXT_RE = /\.[cm]?[jt]s$/i;
const TEST_PATH_RE = /(?:^|\/)test\/|\.test\.[cm]?[jt]s$/i;

export function extractExportedSymbols(source) {
  const code = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const syms = new Map(); // name -> { line, header }
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const m =
      /^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(ln);
    if (m) {
      syms.set(m[1], { line: i + 1, header: ln.trim().slice(0, 95) });
    }
  }
  for (const bm of code.matchAll(/(?:^|\n)[ \t]*export[ \t]*\{([^}]*)\}/g)) {
    for (const part of bm[1].split(',').map((x) => x.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      const name = alias || orig;
      if (name && !syms.has(name)) {
        syms.set(name, { line: 1, header: `export { ${part} }` });
      }
    }
  }
  return syms;
}

export function extractRelativeImportEdges(fromFile, source) {
  const clean = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const re = /(?:^|\n)[ \t]*(import|export)[ \t]+([\s\S]*?)[ \t]+from[ \t]+['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    const spec = m[3].trim();
    if (!spec.startsWith('.')) continue;
    const kind = m[1];
    const clause = m[2].trim();
    const target = normalizePosix(posix.join(posix.dirname(fromFile), spec));
    const line = clean.slice(0, m.index + (m[0].startsWith('\n') ? 1 : 0)).split('\n').length;
    const localNames = [];
    const importedNames = [];
    const isStarReexport = kind === 'export' && clause.startsWith('*');
    const nsMatch = /^\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    const braceMatch = /\{([^}]*)\}/.exec(clause);
    if (nsMatch) {
      importedNames.push('*');
      localNames.push(nsMatch[1]);
    } else if (braceMatch) {
      for (const p of braceMatch[1].split(',').map((x) => x.trim()).filter(Boolean)) {
        const [orig, alias] = p.split(/\s+as\s+/).map((x) => x.trim());
        if (orig) {
          importedNames.push(orig);
          localNames.push(alias || orig);
        }
      }
    } else if (clause && !clause.startsWith('*')) {
      const defName = clause.split(',')[0].trim();
      if (defName) {
        importedNames.push('default');
        localNames.push(defName);
      }
    }
    out.push({ fromFile, target, kind, isStarReexport, importedNames, localNames, line });
  }
  return out;
}

function findFirstCallOrUsageLine(source, localSymbols, importLine) {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (i + 1 === importLine) continue;
    const ln = lines[i].trim();
    if (!ln || ln.startsWith('//') || ln.startsWith('*') || ln.startsWith('import ')) continue;
    for (const sym of localSymbols) {
      if (new RegExp(`\\b${sym}\\b`).test(ln)) {
        return { line: i + 1, snippet: ln.slice(0, 95) };
      }
    }
  }
  return { line: importLine, snippet: (lines[importLine - 1] ?? '').trim().slice(0, 95) };
}

/**
 * $0-LLM (< 2ms) Weiser Unread 1-Hop Diff Seam Tracer:
 * Resolves 1-hop outside-diff callers, wrappers (including via 1-hop barrel `index.mjs` re-exports),
 * and direct upstream producers of the changed source modules in `git diff HEAD`, subtracting
 * files already read by the reviewer (`readFilesSet`).
 */
export function computeWeiserUnreadDiffSeams(headFilesMap, filesMap, readFilesSet = new Set()) {
  const git = computeGitObservation(headFilesMap, filesMap);
  const changedSet = new Set([...git.modified, ...git.untracked]);
  const changedSources = [...changedSet].filter((p) => SOURCE_EXT_RE.test(p) && !TEST_PATH_RE.test(p));

  if (changedSources.length === 0) {
    return { changedSet, allSeamFiles: new Set(), unreadSeams: [], formattedSlice: '' };
  }

  // Also include 1-hop pure barrel re-exporters of `changedSources` so callers via `index.mjs` resolve cleanly
  const targetModules = new Set(changedSources);
  const edgesByFile = new Map();
  for (const [p, src] of filesMap.entries()) {
    if (!SOURCE_EXT_RE.test(p)) continue;
    const edges = extractRelativeImportEdges(p, src).filter((e) => filesMap.has(e.target));
    edgesByFile.set(p, edges);
    for (const e of edges) {
      if (e.kind === 'export' && changedSources.includes(e.target)) {
        targetModules.add(p);
      }
    }
  }

  const seamByFile = new Map(); // file -> { kind, file, line, snippet }

  // 1. Upstream producers directly imported by `changedSources` (outside `changedSet`)
  for (const chPath of changedSources) {
    for (const edge of edgesByFile.get(chPath) ?? []) {
      const prodPath = edge.target;
      if (changedSet.has(prodPath) || TEST_PATH_RE.test(prodPath) || targetModules.has(prodPath)) continue;
      const exportsMap = extractExportedSymbols(filesMap.get(prodPath) ?? '');
      let best = { line: 1, header: 'exported producer module' };
      for (const impSym of edge.importedNames) {
        if (exportsMap.has(impSym)) {
          best = exportsMap.get(impSym);
          break;
        }
      }
      if (!seamByFile.has(prodPath)) {
        seamByFile.set(prodPath, {
          kind: 'producer',
          file: prodPath,
          line: best.line,
          snippet: best.header,
        });
      }
    }
  }

  // 2. Outside-diff 1-hop callers & wrappers importing `targetModules`
  for (const [p, edges] of edgesByFile.entries()) {
    if (changedSet.has(p) || TEST_PATH_RE.test(p) || targetModules.has(p)) continue;
    for (const edge of edges) {
      if (!targetModules.has(edge.target)) continue;
      const usage = findFirstCallOrUsageLine(filesMap.get(p) ?? '', edge.localNames, edge.line);
      if (!seamByFile.has(p)) {
        seamByFile.set(p, {
          kind: 'caller/wrapper',
          file: p,
          line: usage.line,
          snippet: usage.snippet,
        });
      }
    }
  }

  const allSeams = [...seamByFile.values()].sort((a, b) => a.file.localeCompare(b.file));
  const allSeamFiles = new Set(allSeams.map((s) => s.file));
  const unreadSeams = allSeams.filter((s) => !readFilesSet.has(s.file));

  if (unreadSeams.length === 0) {
    return { changedSet, allSeamFiles, unreadSeams: [], formattedSlice: '' };
  }

  const shown = unreadSeams.slice(0, 6);
  const formattedSlice = [
    '[Unread 1-Hop Diff Seams outside git diff HEAD]:',
    ...shown.map((s) => `- ${s.kind} ${s.file}:L${s.line}: ${s.snippet}`),
    'Inspect the unread 1-hop seam file(s) above via `read_file` to verify cross-file interfaces before submitting your verdict.',
  ].join('\n');

  return { changedSet, allSeamFiles, unreadSeams, formattedSlice };
}

export function runBr2WorkspaceCommand(filesMap, rawCommand, { timeoutMs = 2500 } = {}) {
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
      output: `Unsupported command "${cmd}". Use \`npm test\`, \`node <test-file>.mjs\`, or \`node -e "..."\`.`,
    };
  }

  // Tokenize respecting single/double quotes so `node -e "import('./src/...').then(...)"` works cleanly for reviewer live probes!
  const argStr = nodeM[1].trim();
  const args = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < argStr.length; i++) {
    const c = argStr[i];
    if (quote) {
      if (c === '\\' && i + 1 < argStr.length && argStr[i + 1] === quote) {
        cur += quote;
        i += 1;
      } else if (c === quote) {
        quote = null;
      } else {
        cur += c;
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (/\s/.test(c)) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += c;
    }
  }
  if (cur.length > 0) args.push(cur);

  if (args.some((a) => a.includes('..') && !a.includes('import('))) {
    return { exitCode: 1, output: 'Parent directory traversal outside checkout is disallowed.' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'modulator-br2-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, args, {
      cwd: dir,
      env: {},
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      exitCode: res.status ?? 1,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2400) || 'OK (exit 0)',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const BR2_REVIEWER_JSON_TOOL_SPEC = `You are an isolated code reviewer auditing uncommitted changes against HEAD in a 14-file Node.js ESM repository.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 3 tool calls (no XML tags). Supported reviewer tool objects:
- \`{"action": "git_diff"}\` (inspects unified \`git diff HEAD\`)
- \`{"action": "list_files"}\` (lists all 14 repository files)
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\` (reads a repository file)
- \`{"action": "grep_files", "pattern": "symbolOrText"}\` (searches across repository files)
- \`{"action": "run_probe", "command": "npm test"}\` (runs \`npm test\` or a read-only \`node -e "..."\` probe)
- \`{"action": "submit_verdict", "verdict": "pass" | "needs-fix", "findings": [{"file": "src/...", "summary": "concrete cross-file defect and required fix"}]}\` (use \`"findings": []\` when \`"verdict": "pass"\`; use \`"verdict": "needs-fix"\` ONLY when a concrete spec or cross-file contract defect exists in the repository)`;

export const BR2_BUILDER_REPAIR_JSON_TOOL_SPEC = `You are the builder repairing actionable code-review findings in a 14-file Node.js ESM repository.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 5 tool calls (no XML tags). Supported builder tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "grep_files", "pattern": "symbolOrText"}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "write_file", "path": "src/...", "content": "full file content"}\`
- \`{"action": "run_tests"}\` (runs \`npm test\`)
- \`{"action": "run_command", "command": "node -e \\"...\\""}\` (runs a verification probe or test script)
- \`{"action": "finish"}\` (completes repair; do not modify \`package.json\` or \`test/changed.test.mjs\`)`;

export function stepReviewerJsonActions({
  arm,
  headFilesMap,
  filesMap,
  reviewState,
  allowVerdictHold = true,
  actionCalls,
}) {
  let submittedVerdict = null;
  let submittedFindings = [];
  let seamReads = 0;
  let outsideDiffReads = 0;
  const results = [];

  const seamInfoBefore = computeWeiserUnreadDiffSeams(headFilesMap, filesMap, reviewState.readFiles);

  for (const tc of actionCalls.slice(0, 3)) {
    const kind = tc.action;
    if (kind === 'git_diff') {
      reviewState.totalCalls += 1;
      const git = computeGitObservation(headFilesMap, filesMap);
      results.push({
        action: 'git_diff',
        ok: true,
        changedFiles: [...git.modified, ...git.untracked],
        patch: git.patchText.slice(0, 4500),
      });
    } else if (kind === 'list_files') {
      reviewState.totalCalls += 1;
      const files = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`);
      results.push({ action: 'list_files', ok: true, files });
    } else if (kind === 'read_file') {
      reviewState.totalCalls += 1;
      reviewState.readCalls += 1;
      const p = normalizePosix(tc.path || '');
      if (!filesMap.has(p)) {
        results.push({ action: 'read_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else {
        reviewState.readFiles.add(p);
        if (!seamInfoBefore.changedSet.has(p)) outsideDiffReads += 1;
        if (seamInfoBefore.allSeamFiles.has(p)) seamReads += 1;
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
      reviewState.totalCalls += 1;
      const pat = String(tc.pattern ?? tc.query ?? '').trim();
      const hits = [];
      if (pat) {
        let rx = null;
        try {
          rx = new RegExp(pat);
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
    } else if (kind === 'run_probe') {
      reviewState.totalCalls += 1;
      reviewState.probeCalls += 1;
      const cmd = String(tc.command ?? 'npm test').trim();
      const res = runBr2WorkspaceCommand(filesMap, cmd);
      results.push({
        action: 'run_probe',
        command: cmd,
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'submit_verdict') {
      const v = String(tc.verdict ?? '').trim().toLowerCase();
      if (v !== 'pass' && v !== 'needs-fix') {
        results.push({
          action: 'submit_verdict',
          ok: false,
          error: 'verdict must be "pass" or "needs-fix".',
        });
        continue;
      }

      const postSeam = computeWeiserUnreadDiffSeams(headFilesMap, filesMap, reviewState.readFiles);
      const hasAnyOutsideRead = [...reviewState.readFiles].some((p) => !postSeam.changedSet.has(p));

      if (allowVerdictHold && reviewState.verdictHolds < 1) {
        if (arm === 'shipped-prose-trace-callers' && reviewState.traceCallersFired && !hasAnyOutsideRead) {
          reviewState.verdictHolds += 1;
          results.push({
            action: 'submit_verdict',
            ok: false,
            held: true,
            error:
              'Read at least one caller, wrapper, or producer file outside the diff via `read_file` before submitting your verdict.',
          });
          break;
        }
        if (arm === 'weiser-unread-seam-cone-tracer' && v === 'pass' && postSeam.unreadSeams.length > 0) {
          reviewState.verdictHolds += 1;
          results.push({
            action: 'submit_verdict',
            ok: false,
            held: true,
            error: `Unread 1-hop diff seams remain:\n${postSeam.formattedSlice}`,
          });
          break;
        }
      }

      const findings = Array.isArray(tc.findings) ? tc.findings : [];
      if (v === 'needs-fix' && findings.length === 0) {
        results.push({
          action: 'submit_verdict',
          ok: false,
          error: 'Provide at least one concrete finding in "findings" when submitting "needs-fix".',
        });
        continue;
      }

      submittedVerdict = v;
      submittedFindings = findings;
      results.push({ action: 'submit_verdict', ok: true, verdict: v });
      break;
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown reviewer action '${kind}'.` });
    }
  }

  // Evaluate `trace-callers` (`calls_made >= 2`, `limit.per_session: 1`) on tool_result
  let modulatorNote = null;
  if (!submittedVerdict && !reviewState.traceCallersFired && reviewState.totalCalls >= 2) {
    if (arm === 'shipped-prose-trace-callers') {
      reviewState.traceCallersFired = true;
      modulatorNote =
        'Inspect callers, wrappers, and producers outside the diff to verify interfaces and edge cases.';
    } else if (arm === 'weiser-unread-seam-cone-tracer') {
      reviewState.traceCallersFired = true;
      const postSeam = computeWeiserUnreadDiffSeams(headFilesMap, filesMap, reviewState.readFiles);
      if (postSeam.formattedSlice) {
        reviewState.weiserSliceEmitted = true;
        modulatorNote = postSeam.formattedSlice;
      }
    }
  }

  const payload = modulatorNote ? { results, modulatorNote } : { results };
  return {
    submittedVerdict,
    submittedFindings,
    seamReads,
    outsideDiffReads,
    observationJson: JSON.stringify(payload, null, 2),
  };
}

export function stepBuilderRepairJsonActions({ filesMap, actionCalls }) {
  let finished = false;
  let readCalls = 0;
  let editCalls = 0;
  let testRuns = 0;
  const results = [];

  for (const tc of actionCalls.slice(0, 5)) {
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
      const pat = String(tc.pattern ?? tc.query ?? '').trim();
      const hits = [];
      if (pat) {
        for (const [p, content] of [...filesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes(pat)) {
              hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
              if (hits.length >= 25) break;
            }
          }
          if (hits.length >= 25) break;
        }
      }
      results.push({ action: 'grep_files', pattern: pat, ok: true, matches: hits });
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
            error: `Target oldText matched multiple locations in '${p}'; include more context.`,
          });
        } else {
          editCalls += 1;
          filesMap.set(p, prev.slice(0, idx) + newText + prev.slice(idx + oldText.length));
          results.push({ action: 'edit_file', path: p, ok: true, message: `Edited '${p}' successfully.` });
        }
      }
    } else if (kind === 'write_file') {
      const p = normalizePosix(tc.path || '');
      const content = typeof tc.content === 'string' ? tc.content : null;
      if (!p || content === null) {
        results.push({ action: 'write_file', path: p, ok: false, error: 'Provide "path" and string "content".' });
      } else {
        editCalls += 1;
        filesMap.set(p, content);
        results.push({ action: 'write_file', path: p, ok: true, message: `Wrote '${p}'.` });
      }
    } else if (kind === 'run_tests' || kind === 'run_command') {
      testRuns += 1;
      const cmd = kind === 'run_tests' ? 'npm test' : String(tc.command ?? '').trim();
      const res = runBr2WorkspaceCommand(filesMap, cmd);
      results.push({
        action: kind,
        ...(kind === 'run_command' ? { command: cmd } : {}),
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'finish') {
      finished = true;
      results.push({ action: 'finish', ok: true, message: 'Repair finished.' });
      break;
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown builder action '${kind}'.` });
    }
  }

  return {
    finished,
    readCalls,
    editCalls,
    testRuns,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
