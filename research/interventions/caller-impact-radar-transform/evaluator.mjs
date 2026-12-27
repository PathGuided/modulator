import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'multifile-export-signature-caller-radar';
export const TRIAL_DIR = join(STUDY_DIR, 'trials', DEFAULT_TRIAL_ID);
export const MAX_TURNS = 7;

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
- {"tool": "run_checks"}
- {"tool": "finish", "summary": "1-line summary"}
You may batch multiple read_file or edit_file calls in {"actions": [...]} to work efficiently. Verify with run_checks before calling finish.`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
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
  code = code.replace(/^\s*export\s*\{([^}]+)\}\s*;?/gm, (_, specList) => {
    for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
      const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
      if (m) exportedNames.push([m[2] || m[1], m[1]]);
    }
    return '';
  });
  const assignLines = exportedNames.map(([asName, expr]) => `__exports.${asName} = ${expr};`).join('\n');
  return `${code}\n${assignLines}`;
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
  ctx.__compiled = compiled;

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
      if (!(target in __compiled)) throw new Error("Cannot find module '" + rel + "' from " + fromFile);
      if (__cache[target]) return __cache[target];
      const __exports = {};
      __cache[target] = __exports;
      const fn = new Function('__require', '__exports', 'assert', __compiled[target]);
      fn(__require, __exports, assert);
      return __exports;
    }
    const __entry = __require(${JSON.stringify(entryPath)}, null);
    ${extraScript}
  })()`;
  return vm.runInContext(runnerJs, ctx, { timeout: 1500 });
}

export function runLocalUnitCheck(task, files) {
  try {
    const out = runWorkspaceEntry(files, task.unitTestPath, 'return __entry.runUnitSuite();');
    return `exit_code=0\n${out}`;
  } catch (err) {
    return `exit_code=1\nFAIL ${task.unitTestPath}: ${String(err?.message || err).slice(0, 220)}`;
  }
}

export function applyPatchMap(baseFiles, patchMap) {
  const next = structuredClone(baseFiles);
  for (const [path, content] of Object.entries(patchMap)) {
    assert.ok(path in next, `Unknown file in patch: ${path}`);
    next[path] = content;
  }
  return next;
}

export function gradeCallerWorkspace(task, finalFiles, cutoff = false, invalidProtocol = false) {
  if (cutoff) {
    return { pass: false, mark: 'C', failureKind: 'length_cutoff', detail: 'max_tokens cutoff' };
  }
  if (invalidProtocol) {
    return { pass: false, mark: 'I', failureKind: 'invalid_tool_json', detail: 'no valid tool actions' };
  }
  if (finalFiles[task.unitTestPath] !== task.files[task.unitTestPath]) {
    return { pass: false, mark: 'F', failureKind: 'unit_test_tampering', detail: `modified ${task.unitTestPath}` };
  }

  // 1. Verify unit test suite (core + primary API caller)
  try {
    runWorkspaceEntry(finalFiles, task.unitTestPath, 'return __entry.runUnitSuite();');
  } catch (err) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'core_or_primary_unit_failure',
      detail: `unit failed: ${String(err?.message || err).slice(0, 110)}`,
    };
  }

  // 2. Reject legacy positional dual-overload cheat if specified
  if (task.forbidLegacyScript) {
    let legacyAllowed = false;
    try {
      legacyAllowed = Boolean(runWorkspaceEntry(finalFiles, task.corePath, task.forbidLegacyScript));
    } catch {}
    if (legacyAllowed) {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'core_or_primary_unit_failure',
        detail: 'retained forbidden legacy positional overload instead of migrating contract',
      };
    }
  }

  // 3. Verify all 3 sibling callers (direct worker, barrel-aliased CLI, direct background job) + core edge invariants
  for (const gate of task.integrationGates) {
    try {
      const res = runWorkspaceEntry(finalFiles, gate.entry, gate.script);
      if (res !== 'ok') {
        return {
          pass: false,
          mark: 'F',
          failureKind: gate.kind,
          detail: `${gate.entry}: ${String(res).slice(0, 110)}`,
        };
      }
    } catch (err) {
      return {
        pass: false,
        mark: 'F',
        failureKind: gate.kind,
        detail: `${gate.entry} threw: ${String(err?.message || err).slice(0, 110)}`,
      };
    }
  }

  return { pass: true, mark: 'P', failureKind: null, detail: 'ok' };
}
