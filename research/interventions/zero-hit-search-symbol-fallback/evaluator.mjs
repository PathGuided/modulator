import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'multifile-idf-subtoken-zero-hit-grep-recovery';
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
On each turn, respond with ONLY a single JSON object (inside \`\`\`json ... \`\`\` or raw JSON, with NO extra prose) containing either ONE tool action OR a batch \`{"actions": [ ... ]}\` of up to 4 actions:
- {"tool": "grep_files", "pattern": "identifierOrRegex"} (case-sensitive regex search across workspace files, like ripgrep \`rg\`)
- {"tool": "read_file", "path": "src/..."}
- {"tool": "edit_file", "path": "src/...", "target": "exact existing snippet", "replacement": "new snippet"}
- {"tool": "run_tests"}
- {"tool": "finish", "summary": "1-line summary"}
You may batch multiple tool calls in {"actions": [...]} to work efficiently. Verify with run_tests before calling finish.`;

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

export function applyPatchMap(baseFiles, patchMap) {
  const next = structuredClone(baseFiles);
  for (const [p, content] of Object.entries(patchMap)) {
    assert.ok(p in next, `Unknown file in patch: ${p}`);
    next[p] = content;
  }
  return next;
}

export function runBlackBoxIntegrationCheck(task, files) {
  for (const [idx, chk] of task.publicScenarios.entries()) {
    try {
      const res = runWorkspaceEntry(files, 'src/handlers/ingress.mjs', chk.script);
      if (res !== 'ok') {
        return `exit_code=1\nFAIL scenario_${idx + 1} (${chk.name}): ${res}`;
      }
    } catch (err) {
      return `exit_code=1\nERROR scenario_${idx + 1} (${chk.name}): ${String(err?.message || err).slice(0, 160)}`;
    }
  }
  return `exit_code=0\nPASS: all ${task.publicScenarios.length} integration scenarios green`;
}

export function gradeSearchFallbackWorkspace(
  task,
  finalFiles,
  cutoff = false,
  invalidProtocol = false,
) {
  if (cutoff) {
    return { pass: false, mark: 'C', failureKind: 'length_cutoff', detail: 'max_tokens cutoff' };
  }
  if (invalidProtocol) {
    return { pass: false, mark: 'I', failureKind: 'invalid_tool_json', detail: 'no valid tool actions' };
  }

  const serviceEdited = finalFiles[task.servicePath] !== task.files[task.servicePath];
  const domainEdited = finalFiles[task.domainPath] !== task.files[task.domainPath];

  // Check public scenarios + exhaustive edge oracle
  for (const chk of [...task.publicScenarios, ...task.oracleScenarios]) {
    let res;
    try {
      res = runWorkspaceEntry(finalFiles, chk.entry ?? 'src/handlers/ingress.mjs', chk.script);
    } catch (err) {
      return {
        pass: false,
        mark: 'F',
        failureKind: !serviceEdited && !domainEdited ? 'unlocated_targets' : 'partial_or_edge_defect',
        detail: `${chk.name} threw: ${String(err?.message || err).slice(0, 100)}`,
      };
    }
    if (res !== 'ok') {
      if (!serviceEdited && !domainEdited) {
        return {
          pass: false,
          mark: 'F',
          failureKind: 'unlocated_targets',
          detail: `neither target file edited (${chk.name}: ${res})`,
        };
      }
      if (!serviceEdited || !domainEdited) {
        return {
          pass: false,
          mark: 'F',
          failureKind: 'single_module_partial_fix',
          detail: `partial 1-of-2 module fix (${chk.name}: ${res})`,
        };
      }
      return {
        pass: false,
        mark: 'F',
        failureKind: 'partial_or_edge_defect',
        detail: `${chk.name}: ${res}`,
      };
    }
  }

  return { pass: true, mark: 'P', failureKind: null, detail: 'ok' };
}
