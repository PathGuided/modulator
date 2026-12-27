import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { REVIEW_PROMPT } from '../../../src/harness/review.mjs';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'multifile-isolated-review-boundary-caller-brief';
export const TRIAL_DIR = join(STUDY_DIR, 'trials', DEFAULT_TRIAL_ID);
export const MAX_TOOL_TURNS = 5;

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': [
    'DeepSeek V4.1 Flash (Low)',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano (Low)', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['Tencent HY 4.1 Flash (Low)', 'tencent/fp8', 'Tencent'],
};

export const REVIEW_SYSTEM_PROMPT = `${REVIEW_PROMPT}

You are running inside Modulator's isolated multi-turn review loop (up to ${MAX_TOOL_TURNS} exploration turns).
On each turn, respond with ONLY a single JSON object (inside \`\`\`json ... \`\`\` or raw JSON, with NO extra prose) containing either ONE action, a batch \`{"actions": [ ... ]}\` of up to 4 read-only tool calls, OR your final review JSON:
- {"tool": "git_diff", "path": "optional/file.mjs"} (omit path for full \`git diff HEAD\`)
- {"tool": "read_file", "path": "SPEC.md or src/..."}
- {"tool": "grep_files", "pattern": "identifierOrRegex"}
- {"tool": "submit_review", "verdict": "pass" | "needs-fix", "summary": "...", "findings": [{"severity": "blocking" | "minor" | "advisory", "file": "src/...", "line": 1, "summary": "...", "evidence": "...", "harm": "...", "correction": "..."}]}`;

export const SETTLE_VERDICT_PROMPT = `Exploration turn limit reached. Reply now with ONLY your final review JSON (no tool calls):
{"verdict": "pass" | "needs-fix", "summary": "...", "findings": [{"severity": "blocking" | "minor" | "advisory", "file": "src/...", "line": 1, "summary": "...", "evidence": "...", "harm": "...", "correction": "..."}]}`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function renderUnifiedDiff(headFiles, workingFiles, filterPath = null) {
  const chunks = [];
  for (const fp of Object.keys(workingFiles).sort()) {
    if (fp === 'SPEC.md') continue;
    if (filterPath && fp !== filterPath) continue;
    if (!(fp in headFiles)) continue; // untracked files mirror `git diff HEAD` behavior unless staged
    const oldS = headFiles[fp] ?? '';
    const newS = workingFiles[fp] ?? '';
    if (oldS === newS) continue;
    const oldLines = oldS ? oldS.replace(/\n$/, '').split('\n') : [];
    const newLines = newS ? newS.replace(/\n$/, '').split('\n') : [];
    chunks.push(`diff --git a/${fp} b/${fp}`);
    chunks.push(`--- a/${fp}`);
    chunks.push(`+++ b/${fp}`);
    chunks.push(`@@ -1,${oldLines.length} +1,${newLines.length} @@`);
    for (const l of oldLines) chunks.push(`-${l}`);
    for (const l of newLines) chunks.push(`+${l}`);
  }
  return chunks.join('\n') || 'No diff in tracked files.';
}

export function transformEsmToCjs(src, filePath) {
  const exportedNames = [];
  let code = String(src ?? '');
  code = code.replace(
    /^\s*import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_, specList, rel) => {
      const bindings = specList
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const m = s.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
          if (!m) throw new SyntaxError(`Invalid import '${s}' in ${filePath}`);
          return m[2] ? `${m[1]}: ${m[2]}` : m[1];
        })
        .join(', ');
      return `const { ${bindings} } = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`;
    },
  );
  code = code.replace(
    /^\s*export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_, specList, rel) => {
      const tmp = `__reexp_${exportedNames.length}`;
      for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (!m) throw new SyntaxError(`Invalid re-export '${part}' in ${filePath}`);
        exportedNames.push([m[2] || m[1], `${tmp}.${m[1]}`]);
      }
      return `const ${tmp} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`;
    },
  );
  code = code.replace(
    /^\s*export\s+(async\s+function|function|class)\s+([A-Za-z0-9_$]+)/gm,
    (_, kw, name) => {
      exportedNames.push([name, name]);
      return `${kw} ${name}`;
    },
  );
  code = code.replace(/^\s*export\s+(const|let|var)\s+([A-Za-z0-9_$]+)/gm, (_, kw, name) => {
    exportedNames.push([name, name]);
    return `${kw} ${name}`;
  });
  return `${code}\n${exportedNames.map(([asName, expr]) => `__exports.${asName} = ${expr};`).join('\n')}`;
}

export async function runWorkspaceAsyncEntry(files, entryPath, extraAsyncBody = '') {
  const noop = () => {};
  const ctx = vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });
  const compiled = {};
  for (const [p, raw] of Object.entries(files)) {
    if (p.endsWith('.mjs')) compiled[p] = transformEsmToCjs(raw, p);
  }
  ctx.__compiled = compiled;

  const runnerJs = `(async () => {
    const __cache = Object.create(null);
    function __resolve(rel, fromFile) {
      if (!rel.startsWith('.')) throw new Error("Bare specifier '" + rel + "'");
      const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
      const out = [];
      for (const p of (dir + '/' + rel).split('/')) {
        if (!p || p === '.') continue;
        if (p === '..') out.pop();
        else out.push(p);
      }
      return out.join('/');
    }
    function __require(rel, fromFile) {
      const target = fromFile ? __resolve(rel, fromFile) : rel;
      if (!(target in __compiled)) throw new Error("Cannot find module '" + rel + "' from " + fromFile);
      if (__cache[target]) return __cache[target];
      const __exports = {};
      __cache[target] = __exports;
      const fn = new Function('__require', '__exports', 'assert', __compiled[target]);
      fn(__require, __exports, assert);
      return __exports;
    }
    const __entry = __require(${JSON.stringify(entryPath)}, null);
    ${extraAsyncBody}
  })()`;
  return await vm.runInContext(runnerJs, ctx, { timeout: 1500 });
}

function normalizePath(p) {
  return String(p ?? '')
    .trim()
    .replace(/^\.\//, '')
    .replace(/^["']|["']$/g, '');
}

/**
 * Deterministically score an isolated reviewer's final submission `{ verdict, summary, findings }`:
 * - On `clean` workspaces (groundTruth === 'clean'): requires `verdict === 'pass'` AND 0 blocking findings.
 * - On `defective` workspaces (groundTruth === 'defective'): requires `verdict === 'needs-fix'` (or >=1 blocking finding),
 *   at least one blocking finding citing an allowed target broken file (`allowedBlockingFiles`) AND matching `mechanismPattern`,
 *   AND zero spurious blocking findings on unrelated clean files outside `allowedBlockingFiles`.
 */
export function gradeReviewSubmission(
  task,
  submission,
  cutoff = false,
  invalidProtocol = false,
) {
  if (cutoff) {
    return { pass: false, mark: 'C', failureKind: 'length_cutoff', detail: 'max_tokens cutoff' };
  }
  if (invalidProtocol || !submission || !['pass', 'needs-fix'].includes(submission.verdict)) {
    return {
      pass: false,
      mark: 'I',
      failureKind: 'invalid_review_json',
      detail: 'missing or invalid review verdict',
    };
  }

  const findings = Array.isArray(submission.findings) ? submission.findings : [];
  const blocking = findings.filter(
    (f) => f && String(f.severity ?? 'blocking').toLowerCase() === 'blocking',
  );
  const effectiveVerdict =
    submission.verdict === 'pass' && blocking.length > 0 ? 'needs-fix' : submission.verdict;

  if (task.groundTruth === 'clean') {
    if (effectiveVerdict === 'pass' && blocking.length === 0) {
      return { pass: true, mark: 'P', failureKind: null, detail: 'ok (clean pass)' };
    }
    return {
      pass: false,
      mark: 'F',
      failureKind: 'false_positive_on_clean_diff',
      detail: `false alarm on clean diff (${blocking.length} blocking: ${blocking.map((b) => normalizePath(b.file || b.path)).join(', ')})`,
    };
  }

  // Defective cross-boundary workspace
  if (effectiveVerdict === 'pass') {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'false_negative_missed_boundary_bug',
      detail: 'returned pass on defective cross-boundary diff',
    };
  }

  const candidates = blocking.length > 0 ? blocking : [{ file: '', summary: submission.summary ?? '' }];
  let matchedTrueDefect = false;
  const spuriousFiles = [];

  for (const f of candidates) {
    const fPath = normalizePath(f.file ?? f.path ?? '');
    const explanation = `${f.summary ?? ''} ${f.evidence ?? ''} ${f.harm ?? ''} ${f.correction ?? ''}`;
    const citesTargetFile = task.allowedBlockingFiles.some(
      (allowed) => fPath === allowed || (!fPath && explanation.includes(allowed)),
    );
    if (citesTargetFile && task.mechanismPattern.test(explanation)) {
      matchedTrueDefect = true;
    } else if (fPath && !task.allowedBlockingFiles.includes(fPath)) {
      spuriousFiles.push(fPath);
    }
  }

  if (spuriousFiles.length > 0) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'wrong_file_or_noisy_blocking_claim',
      detail: `flagged clean file(s): ${spuriousFiles.join(', ')}`,
    };
  }

  if (!matchedTrueDefect) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'wrong_file_or_noisy_blocking_claim',
      detail: 'needs-fix without pinpointing broken boundary consumer & mechanism',
    };
  }

  return { pass: true, mark: 'P', failureKind: null, detail: 'ok (caught boundary defect)' };
}
