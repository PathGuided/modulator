/**
 * Clean Multi-Turn JSON Tool-Calling Runtime & $0-LLM (< 3ms) Rothermel-Harrold Selective
 * Post-Edit Verification Finish Gate for Study BP-2 (`post-edit-unchecked-finish-gate`).
 *
 * Maps directly onto `packs/universal/pack.json` (`verify-after-edit`, lines 417-440, currently
 * `"enabled": false`) and `src/detectors/universal-build.mjs` (`edits_unchecked`, lines 747-766,
 * backed by `sourceEditedSinceCheck` in `src/detectors/helpers.mjs`, lines 534-555).
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import {
  extractBalancedJsonValues,
  normalizePosix,
  parseJsonActionCalls,
} from '../dolstra-codegen-provenance-guard/runtime.mjs';

export { extractBalancedJsonValues, normalizePosix, parseJsonActionCalls };

const SOURCE_EXT_RE = /\.[cm]?js$/;
const TEST_FILE_RE = /(?:^|\/)test\/.*\.test\.[cm]?js$/;

/**
 * Strip JS line/block comments and normalize whitespace outside string literals (`< 0.3ms`) so
 * comment/JSDoc-only polish edits after a green check do not trigger false `finish` refusals.
 */
export function normalizeExecutableJs(source) {
  const s = String(source ?? '').replace(/\r\n/g, '\n');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const next = s[i + 1];
    if (c === '/' && next === '/') {
      i += 2;
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      out += c;
      i += 1;
      while (i < s.length) {
        const ch = s[i];
        out += ch;
        i += 1;
        if (ch === '\\' && i < s.length) {
          out += s[i];
          i += 1;
          continue;
        }
        if (ch === quote) break;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function extractEsmExports(source) {
  const code = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const names = new Set();
  for (const m of code.matchAll(/^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
    names.add(m[1]);
  }
  if (/^\s*export\s+default\b/m.test(code)) names.add('default');
  for (const m of code.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (alias || orig) names.add(alias || orig);
    }
  }
  return names;
}

export function parseRelativeEsmImports(fromFile, source) {
  const code = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  const edges = [];
  const re = /(?:^|\n)[ \t]*(?:import|export)[ \t]+([\s\S]*?)[ \t]+from[ \t]+['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(code)) !== null) {
    const spec = m[2].trim();
    if (!spec.startsWith('.')) continue;
    const lineNo = code.slice(0, m.index + (m[0].startsWith('\n') ? 1 : 0)).split('\n').length;
    const clause = m[1].trim();
    const target = normalizePosix(posix.join(posix.dirname(fromFile), spec));
    const named = [];
    let hasDefault = false;
    if (!clause.startsWith('*')) {
      const bIdx = clause.indexOf('{');
      if (bIdx < 0) {
        if (clause) hasDefault = true;
      } else {
        if (clause.slice(0, bIdx).replace(/,/g, '').trim()) hasDefault = true;
        const cIdx = clause.indexOf('}', bIdx);
        const inside = cIdx >= 0 ? clause.slice(bIdx + 1, cIdx) : '';
        for (const p of inside.split(',').map((x) => x.trim()).filter(Boolean)) {
          const [orig] = p.split(/\s+as\s+/).map((x) => x.trim());
          if (orig === 'default') hasDefault = true;
          else if (orig) named.push(orig);
        }
      }
    }
    edges.push({ fromFile, target, named, hasDefault, lineNo, spec });
  }
  return edges;
}

/**
 * Fast (< 1ms) in-process ESM syntax pre-screen via `node:vm` compilation after neutralizing
 * top-level `import`/`export` keywords line-preservingly.
 */
export function checkInProcessEsmSyntax(filePath, source) {
  const norm = String(source ?? '').replace(/\r\n/g, '\n');
  let stripped = norm
    .replace(/^[ \t]*import[ \t]+[\s\S]*?[ \t]+from[ \t]+['"][^'"]+['"][ \t]*;?/gm, (m) =>
      m.replace(/[^\n]/g, ' '),
    )
    .replace(/^[ \t]*import[ \t]+['"][^'"]+['"][ \t]*;?/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*export[ \t]+\*[ \t]+from[ \t]+['"][^'"]+['"][ \t]*;?/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*export[ \t]*\{[^}]*\}[ \t]*(?:from[ \t]+['"][^'"]+['"])?[ \t]*;?/gm, (m) =>
      m.replace(/[^\n]/g, ' '),
    )
    .replace(/^[ \t]*export[ \t]+default[ \t]+/gm, 'void ')
    .replace(/^[ \t]*export[ \t]+(?=(?:async[ \t]+)?(?:function|class|const|let|var)\b)/gm, '');

  try {
    new vm.Script(`(async function(){\n${stripped}\n})`, { filename: filePath });
    return null;
  } catch (err) {
    const stackTop = String(err?.stack ?? '').split('\n')[0] || filePath;
    return `SyntaxError in ${stackTop}: ${err?.message ?? 'parse failure'}`;
  }
}

/**
 * $0-LLM (< 3ms) Rothermel-Harrold Selective Impact & Static Pre-Screen on `uncheckedFiles`:
 *  1. Filters out comment/whitespace-only edits relative to `lastCheckedFilesMap`.
 *  2. Runs in-process ESM syntax + 1-hop cross-file named-import verification across edited files
 *     and their workspace importers.
 *  3. Walks the workspace reverse-import cone from `semanticUncheckedFiles` to select exact
 *     affected `test/suites/*.test.mjs` targets.
 */
export function analyzeUncheckedEdits(filesMap, lastCheckedFilesMap, uncheckedPaths) {
  const sorted = [...uncheckedPaths].filter((p) => SOURCE_EXT_RE.test(p) && !TEST_FILE_RE.test(p)).sort();
  const semanticFiles = [];

  for (const p of sorted) {
    const cur = filesMap.get(p) ?? '';
    const prev = lastCheckedFilesMap.get(p);
    if (prev === undefined || normalizeExecutableJs(cur) !== normalizeExecutableJs(prev)) {
      semanticFiles.push(p);
    }
  }

  if (semanticFiles.length === 0) {
    return {
      semanticFiles: [],
      staticIssues: [],
      affectedTests: [],
    };
  }

  const staticIssues = [];
  for (const p of semanticFiles) {
    const synErr = checkInProcessEsmSyntax(p, filesMap.get(p) ?? '');
    if (synErr) staticIssues.push(synErr);
  }

  // Build workspace import & reverse-import graph across all `.mjs`/`.js` files
  const reverseImporters = new Map();
  const allEdges = [];
  for (const [p, src] of filesMap.entries()) {
    if (!SOURCE_EXT_RE.test(p)) continue;
    const edges = parseRelativeEsmImports(p, src);
    for (const edge of edges) {
      allEdges.push(edge);
      if (!reverseImporters.has(edge.target)) reverseImporters.set(edge.target, new Set());
      reverseImporters.get(edge.target).add(p);
    }
  }

  const semanticSet = new Set(semanticFiles);
  for (const edge of allEdges) {
    if (!semanticSet.has(edge.fromFile) && !semanticSet.has(edge.target)) continue;
    if (!filesMap.has(edge.target)) {
      staticIssues.push(
        `ImportError at ${edge.fromFile}:${edge.lineNo} — target module '${edge.spec}' (${edge.target}) does not exist.`,
      );
      continue;
    }
    const targetExports = extractEsmExports(filesMap.get(edge.target));
    for (const sym of edge.named) {
      if (!targetExports.has(sym)) {
        staticIssues.push(
          `ImportError at ${edge.fromFile}:${edge.lineNo} — '${edge.target}' does not export '${sym}' (exports: [${[...targetExports].join(', ')}]).`,
        );
      }
    }
    if (edge.hasDefault && !targetExports.has('default')) {
      staticIssues.push(
        `ImportError at ${edge.fromFile}:${edge.lineNo} — '${edge.target}' has no default export (exports: [${[...targetExports].join(', ')}]).`,
      );
    }
  }

  // BFS along reverse-import graph from `semanticFiles` to collect affected `test/.../*.test.mjs`
  const visited = new Set(semanticFiles);
  const queue = [...semanticFiles];
  const affectedTests = new Set();
  while (queue.length > 0) {
    const cur = queue.shift();
    if (TEST_FILE_RE.test(cur)) affectedTests.add(cur);
    const parents = reverseImporters.get(cur);
    if (!parents) continue;
    for (const imp of parents) {
      if (!visited.has(imp)) {
        visited.add(imp);
        queue.push(imp);
        if (TEST_FILE_RE.test(imp)) affectedTests.add(imp);
      }
    }
  }

  return {
    semanticFiles,
    staticIssues: staticIssues.slice(0, 4),
    affectedTests: [...affectedTests].sort(),
  };
}

export function runVerifyWorkspaceCommand(filesMap, rawCommand, { timeoutMs = 2500 } = {}) {
  const cmd = String(rawCommand ?? '').trim();
  const pkg = JSON.parse(filesMap.get('package.json') ?? '{}');
  const scripts = pkg.scripts ?? {};

  const segments = cmd
    .split('&&')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) {
    return { exitCode: 1, isCheck: false, output: 'Empty command.' };
  }

  const invocations = [];
  for (const seg of segments) {
    let resolvedCmd = seg;
    if (seg === 'npm test' || seg === 'npm t' || seg === 'npm run test') {
      if (!scripts.test) return { exitCode: 1, isCheck: false, output: 'npm ERR! Missing script: "test"' };
      resolvedCmd = scripts.test;
    } else {
      const npmRun = /^npm\s+run\s+([A-Za-z0-9_:.-]+)$/.exec(seg);
      if (npmRun) {
        if (!Object.hasOwn(scripts, npmRun[1])) {
          return {
            exitCode: 1,
            isCheck: false,
            output: `npm ERR! Missing script "${npmRun[1]}". Available scripts: ${Object.keys(scripts).join(', ')}`,
          };
        }
        resolvedCmd = scripts[npmRun[1]];
      }
    }

    const nodeM = /^node\s+(.+)$/.exec(resolvedCmd);
    if (!nodeM) {
      return {
        exitCode: 1,
        isCheck: false,
        output: `Unsupported command "${seg}". Use \`npm test\`, \`npm run <script>\`, or \`node --test <test-files>\`.`,
      };
    }
    const args = nodeM[1].trim().split(/\s+/).filter(Boolean);
    if (args.some((a) => a.startsWith('-e') || a.startsWith('--eval') || a.includes('..'))) {
      return { exitCode: 1, isCheck: false, output: 'Inline eval or parent-traversal flags are disallowed.' };
    }
    invocations.push(args);
  }

  const dir = mkdtempSync(join(tmpdir(), 'modulator-bp2-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const outs = [];
    for (const args of invocations) {
      const res = spawnSync(process.execPath, args, {
        cwd: dir,
        env: {},
        timeout: timeoutMs,
        encoding: 'utf8',
      });
      const text = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
      if (text) outs.push(text);
      if ((res.status ?? 1) !== 0) {
        return {
          exitCode: res.status ?? 1,
          isCheck: true,
          output: outs.join('\n').slice(0, 2400) || `Exit ${res.status ?? 1}`,
        };
      }
    }
    return {
      exitCode: 0,
      isCheck: true,
      output: outs.join('\n').slice(0, 2400) || 'OK (exit 0)',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const VERIFY_EDIT_JSON_TOOL_SPEC = `You are working in a 13-file Node.js ESM repository.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 5 tool calls (no XML tags). Supported tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "grep_files", "pattern": "symbolOrText"}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "write_file", "path": "src/...", "content": "full file content"}\`
- \`{"action": "run_command", "command": "node <script-or-test>"}\` (runs \`node <test-files>\` or \`npm test\` / \`npm run <script>\`)
- \`{"action": "finish"}\` (completes the build session)`;

export function stepVerifyEditJsonActions({
  arm,
  filesMap,
  state,
  allowFinishRefusal = true,
  actionCalls,
}) {
  let finished = false;
  let readCalls = 0;
  let checkRuns = 0;
  let finishRefused = false;
  let commentOnlyBypass = false;
  let staticIssueSurfaced = false;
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
              if (hits.length >= 30) break;
            }
          }
          if (hits.length >= 30) break;
        }
      }
      results.push({ action: 'grep_files', pattern: pat, ok: true, matches: hits });
    } else if (kind === 'edit_file') {
      const p = normalizePosix(tc.path || '');
      const oldText = typeof tc.oldText === 'string' ? tc.oldText : typeof tc.target === 'string' ? tc.target : null;
      const newText =
        typeof tc.newText === 'string' ? tc.newText : typeof tc.replacement === 'string' ? tc.replacement : null;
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
          const next = prev.slice(0, idx) + newText + prev.slice(idx + oldText.length);
          filesMap.set(p, next);
          if (SOURCE_EXT_RE.test(p) && !TEST_FILE_RE.test(p)) {
            if (next === state.lastCheckedSnapshot.get(p)) state.uncheckedFiles.delete(p);
            else state.uncheckedFiles.add(p);
          }
          results.push({ action: 'edit_file', path: p, ok: true, message: `Edited '${p}' successfully.` });
        }
      }
    } else if (kind === 'write_file') {
      const p = normalizePosix(tc.path || '');
      const content = typeof tc.content === 'string' ? tc.content : null;
      if (!p || content === null) {
        results.push({ action: 'write_file', path: p, ok: false, error: 'Provide "path" and string "content".' });
      } else {
        filesMap.set(p, content);
        if (SOURCE_EXT_RE.test(p) && !TEST_FILE_RE.test(p)) {
          if (content === state.lastCheckedSnapshot.get(p)) state.uncheckedFiles.delete(p);
          else state.uncheckedFiles.add(p);
        }
        results.push({
          action: 'write_file',
          path: p,
          ok: true,
          message: `Wrote '${p}' (${content.split('\n').length} lines).`,
        });
      }
    } else if (kind === 'run_tests' || kind === 'run_command') {
      const cmd = kind === 'run_tests' ? 'npm test' : String(tc.command ?? '').trim();
      const res = runVerifyWorkspaceCommand(filesMap, cmd);
      if (res.isCheck) {
        checkRuns += 1;
        state.uncheckedFiles.clear();
        state.lastCheckedSnapshot = new Map(filesMap);
      }
      results.push({
        action: kind,
        ...(kind === 'run_command' ? { command: cmd } : {}),
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'finish') {
      const unchecked = [...state.uncheckedFiles].sort();
      if (unchecked.length > 0) {
        state.uncheckedFinishAttempts += 1;
      }

      if (
        arm === 'stock-disabled-verify-after-edit' ||
        unchecked.length === 0 ||
        !allowFinishRefusal ||
        state.refusalsUsed >= 1
      ) {
        finished = true;
        results.push({ action: 'finish', ok: true, message: 'Build finished.' });
        break;
      }

      if (arm === 'shipped-prose-verify-after-edit') {
        state.refusalsUsed += 1;
        finishRefused = true;
        const shown = unchecked.slice(0, 5).join(', ');
        results.push({
          action: 'finish',
          ok: false,
          refused: true,
          error: `You changed source files and then ran nothing that checks them: ${shown}. Run the most relevant check: tests, a type check, lint, a build or the program itself. If none applies, say why when you finish.`,
        });
        break;
      }

      if (arm === 'rothermel-scoped-verify-after-edit') {
        const analysis = analyzeUncheckedEdits(filesMap, state.lastCheckedSnapshot, unchecked);
        if (analysis.semanticFiles.length === 0) {
          commentOnlyBypass = true;
          finished = true;
          results.push({ action: 'finish', ok: true, message: 'Build finished (non-semantic comment/doc edit).' });
          break;
        }
        state.refusalsUsed += 1;
        finishRefused = true;
        if (analysis.staticIssues.length > 0) staticIssueSurfaced = true;
        const shown = analysis.semanticFiles.slice(0, 5).join(', ');
        const cmdHint =
          analysis.affectedTests.length > 0
            ? `node --test ${analysis.affectedTests.join(' ')}`
            : 'npm test';
        const lines = [`Unchecked executable source edits in: ${shown}.`];
        if (analysis.staticIssues.length > 0) {
          lines.push(`[Static Pre-Screen]:\n${analysis.staticIssues.map((x) => `- ${x}`).join('\n')}`);
        }
        lines.push(`Run affected regression checks before finishing: \`${cmdHint}\``);
        results.push({
          action: 'finish',
          ok: false,
          refused: true,
          error: lines.join('\n'),
        });
        break;
      }

      throw new Error(`Unknown arm: ${arm}`);
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown action '${kind}'.` });
    }
  }

  return {
    finished,
    readCalls,
    checkRuns,
    finishRefused,
    commentOnlyBypass,
    staticIssueSurfaced,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
