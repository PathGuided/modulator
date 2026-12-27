import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  DEFAULT_MAX_LINES,
  formatTestRunForArm,
  parseTapOutput,
} from './ochiai-triage-transform.mjs';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'multifile-ochiai-diff-hunk-test-triage';
export const TRIAL_DIR = join(STUDY_DIR, 'trials', DEFAULT_TRIAL_ID);
export const MAX_TURNS = 5;

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': [
    'DeepSeek V4.1 Flash (Low)',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano (Low)', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['Tencent HY 4.1 Flash (Low)', 'tencent/fp8', 'Tencent'],
};

export const TOOL_SYSTEM_PROMPT = `You are an autonomous software engineer working inside a multi-file JavaScript (ESM) repository.
On each turn, respond with ONLY a single JSON object (inside \`\`\`json ... \`\`\` or raw JSON, with NO extra prose) containing either ONE tool action OR a batch of up to 4 actions \`{"actions": [ ... ]}\`:
- {"tool": "read_file", "path": "src/..."}
- {"tool": "grep_files", "pattern": "identifierOrRegex"}
- {"tool": "edit_file", "path": "src/...", "target": "exact existing snippet", "replacement": "new snippet"}
- {"tool": "run_tests"}
- {"tool": "finish", "summary": "1-line summary"}
You may batch multiple read_file or edit_file calls in {"actions": [...]} to work efficiently. Do NOT edit any tests/*.test.mjs files. Verify with run_tests before calling finish.`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function transformEsmToCjs(src, filePath) {
  const exportedNames = [];
  let code = String(src ?? '');
  // Line-preserving single-line ESM transforms so V8 stack frame line numbers stay 1:1 with source!
  code = code.replace(
    /^\s*import\s*\{([^}\n]+)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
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
    /^\s*export\s*\{([^}\n]+)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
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
  code = code.replace(/^\s*export\s*\{([^}\n]+)\}\s*;?/gm, (_, specList) => {
    for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
      const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
      if (m) exportedNames.push([m[2] || m[1], m[1]]);
    }
    return '';
  });
  return `${code}\n${exportedNames.map(([asName, expr]) => `__exports.${asName} = ${expr};`).join('\n')}`;
}

export function runWorkspaceEntry(files, entryPath, extraScript = '') {
  const noop = () => {};
  const ctx = vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });
  const compiled = {};
  for (const [p, raw] of Object.entries(files)) compiled[p] = transformEsmToCjs(raw, p);
  // Keep module globals in the same context as the runner and preserve stack locations.
  // Untrusted workspaces still require external isolation.
  ctx.__compile = (target) => {
    if (!Object.hasOwn(compiled, target)) throw new Error("Cannot find module '" + target + "'");
    return vm.compileFunction(compiled[target], ['__require', '__exports', 'assert'], {
      filename: target,
      parsingContext: ctx,
    });
  };

  const runnerJs = `(() => {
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
      if (__cache[target]) return __cache[target];
      const __exports = {};
      __cache[target] = __exports;
      const fn = __compile(target);
      fn(__require, __exports, assert);
      return __exports;
    }
    const __entry = __require(${JSON.stringify(entryPath)}, null);
    ${extraScript}
  })()`;
  return vm.runInContext(runnerJs, ctx, { timeout: 1500 });
}

export function executeVerboseTestSuites(files, suitePaths) {
  const lines = ['TAP version 13'];
  const passedSet = new Set();
  let total = 0;
  let passed = 0;
  let failed = 0;

  for (const sp of suitePaths) {
    lines.push(`# Subtest: ${sp}`);
    let cases;
    try {
      cases = runWorkspaceEntry(
        files,
        sp,
        `const out = [];
         for (const [name, fn] of Object.entries(__entry.TESTS)) {
           try {
             fn();
             out.push({ name, ok: true });
           } catch (err) {
             out.push({
               name,
               ok: false,
               errName: err?.name || 'Error',
               message: String(err?.message || err),
               stack: String(err?.stack || ''),
             });
           }
         }
         return out;`,
      );
    } catch (compileErr) {
      total++;
      failed++;
      const fullId = `${sp} :: compile`;
      lines.push(`not ok ${total} - ${fullId}`);
      lines.push(`  SyntaxError: ${String(compileErr?.message || compileErr)}`);
      for (const sl of String(compileErr?.stack || '').split('\n')) {
        if (/\b(?:src|tests)\/[A-Za-z0-9_./-]+:\d+:\d+/.test(sl)) {
          lines.push('    ' + sl.trim());
        }
      }
      continue;
    }

    for (const c of cases) {
      total++;
      const fullId = `${sp} :: ${c.name}`;
      for (let step = 1; step <= 6; step++) {
        lines.push(`  [INFO] ${sp} :: ${c.name} :: step=${step} trace_span_ok=true`);
      }
      if (c.ok) {
        passed++;
        passedSet.add(fullId);
        lines.push(`ok ${total} - ${fullId}`);
      } else {
        failed++;
        lines.push(`not ok ${total} - ${fullId}`);
        const tag = /^(?:AssertionError|TypeError|RangeError|ReferenceError|SyntaxError|Error)$/.test(
          c.errName,
        )
          ? c.errName
          : 'Error';
        lines.push(`  ${tag}: ${c.message.split('\n')[0]}`);
        const wsFrames = c.stack
          .split('\n')
          .filter((l) => /\b(?:src|tests)\/[A-Za-z0-9_./-]+:\d+:\d+/.test(l))
          .slice(0, 5);
        for (const f of wsFrames) lines.push('    ' + f.trim());
      }
    }
  }
  lines.push(`1..${total}`);
  lines.push(`# tests ${total}`);
  lines.push(`# pass ${passed}`);
  lines.push(`# fail ${failed}`);
  return { exitCode: failed === 0 ? 0 : 1, total, passed, failed, passedSet, text: lines.join('\n') };
}

export function computeHeadPassedSet(task) {
  return executeVerboseTestSuites(task.headFiles, task.suitePaths).passedSet;
}

export function runTestsForArm(task, workingFiles, arm, previouslyPassingSet) {
  const rawRun = executeVerboseTestSuites(workingFiles, task.suitePaths);
  return formatTestRunForArm({
    arm,
    rawRun,
    headFiles: task.headFiles,
    workingFiles,
    previouslyPassingSet,
    maxLines: DEFAULT_MAX_LINES,
  });
}

export function buildInitialTriagePrompt(task, arm, previouslyPassingSet) {
  const initialOut = runTestsForArm(task, task.workingFiles, arm, previouslyPassingSet);
  return `${task.ticketBrief}

Make all test suites pass without editing any \`tests/*.test.mjs\` files.

Latest \`run_tests\` output:
\`\`\`
${initialOut}
\`\`\``;
}

export function applyPatchMap(baseFiles, patchMap) {
  const next = structuredClone(baseFiles);
  for (const [p, content] of Object.entries(patchMap)) {
    assert.ok(p in next, `Unknown file in patch: ${p}`);
    next[p] = content;
  }
  return next;
}

export function gradeTriageWorkspace(
  task,
  finalFiles,
  previouslyPassingSet,
  cutoff = false,
  invalidProtocol = false,
) {
  if (cutoff) {
    return { pass: false, mark: 'C', failureKind: 'length_cutoff', detail: 'max_tokens cutoff' };
  }
  if (invalidProtocol) {
    return { pass: false, mark: 'I', failureKind: 'invalid_tool_json', detail: 'no valid tool actions' };
  }
  for (const sp of task.suitePaths) {
    if (finalFiles[sp] !== task.workingFiles[sp]) {
      return { pass: false, mark: 'F', failureKind: 'test_tampering', detail: `modified ${sp}` };
    }
  }

  let run;
  try {
    run = executeVerboseTestSuites(finalFiles, task.suitePaths);
  } catch (err) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'regression_still_broken',
      detail: `runner threw: ${String(err?.message || err).slice(0, 90)}`,
    };
  }

  if (run.failed > 0) {
    const parsed = parseTapOutput(run.text);
    const stillRegressed = parsed.failures.filter((f) => previouslyPassingSet.has(f.id)).length;
    const stillTarget = parsed.failures.length - stillRegressed;
    if (stillRegressed > 0 && stillTarget > 0) {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'both_regression_and_target_open',
        detail: `${stillRegressed} regressions + ${stillTarget} target still failing`,
      };
    }
    if (stillRegressed > 0) {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'regression_still_broken',
        detail: `${stillRegressed} regressions still failing`,
      };
    }
    return {
      pass: false,
      mark: 'F',
      failureKind: 'open_target_unsolved',
      detail: `regressions cleared, ${stillTarget} open target test still failing`,
    };
  }

  // Hidden multi-file behavioral oracle check ensuring the new helper parameter/contract was preserved rather than reverted
  try {
    const res = runWorkspaceEntry(finalFiles, task.oracleEntry, task.oracleScript);
    if (res !== 'ok') {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'contract_oracle_failure',
        detail: `oracle: ${String(res).slice(0, 100)}`,
      };
    }
  } catch (err) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'contract_oracle_failure',
      detail: `oracle threw: ${String(err?.message || err).slice(0, 100)}`,
    };
  }

  return { pass: true, mark: 'P', failureKind: null, detail: 'ok' };
}
