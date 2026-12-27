import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  dominatorCascadeCollapse,
  firstKHeadTruncation,
  rawMiddleCutOutput,
} from './dominator-transform.mjs';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'multifile-cascade-root-ranking-transform';
export const TRIAL_DIR = join(STUDY_DIR, 'trials', DEFAULT_TRIAL_ID);
export const MAX_TURNS = 5;
export const COMPACT_MAX_LINES = 24;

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
You may batch multiple read_file or edit_file calls in {"actions": [...]} to work efficiently. Always run run_checks and confirm 0 errors before calling finish.`;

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

export function checkMultiFileWorkspace(files, contractProbes) {
  const diags = [];
  const sortedPaths = Object.keys(files).sort();
  const exportsByFile = new Map();
  const importsByFile = new Map();

  for (const file of sortedPaths) {
    const src = files[file];
    try {
      const cjs = transformEsmToCjs(src, file);
      new vm.Script(cjs, { filename: file });
    } catch (err) {
      diags.push(`${file}:1:1 - error TS1005: Syntax error: ${String(err.message).split('\n')[0]}`);
      exportsByFile.set(file, new Set());
      continue;
    }
    const exps = new Set();
    for (const m of src.matchAll(/^\s*export\s+(?:async\s+function|function|class|const|let|var)\s+([A-Za-z0-9_$]+)/gm)) {
      exps.add(m[1]);
    }
    for (const m of src.matchAll(/^\s*export\s*\{([^}]+)\}(?:\s*from\s*['"]([^'"]+)['"])?/gm)) {
      for (const part of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const pm = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (pm) exps.add(pm[2] || pm[1]);
      }
    }
    exportsByFile.set(file, exps);

    const imps = [];
    src.split('\n').forEach((ln, idx) => {
      const m = ln.match(/^\s*(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/);
      if (m) {
        const target = posix.normalize(posix.join(posix.dirname(file), m[2]));
        const names = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
        imps.push({ line: idx + 1, rel: m[2], target, names });
      }
    });
    importsByFile.set(file, imps);
  }

  for (const file of sortedPaths) {
    for (const imp of importsByFile.get(file) || []) {
      if (!(imp.target in files)) {
        diags.push(`${file}:${imp.line}:1 - error TS2307: Cannot find module '${imp.rel}'.`);
        continue;
      }
      const targetExps = exportsByFile.get(imp.target) || new Set();
      for (const sym of imp.names) {
        if (!targetExps.has(sym)) {
          diags.push(`${file}:${imp.line}:10 - error TS2305: Module '${imp.rel}' has no exported member '${sym}'.`);
        }
      }
    }
    for (const probe of contractProbes[file] || []) {
      try {
        const errs = runWorkspaceEntry(files, file, probe);
        if (Array.isArray(errs)) for (const e of errs) diags.push(e);
      } catch (err) {
        diags.push(`${file}:10:3 - error TS2339: Evaluation error in '${file}': ${String(err.message).slice(0, 110)}`);
      }
    }
  }

  if (diags.length === 0) {
    return { ok: true, exitCode: 0, stdout: `Check passed: 0 errors across ${sortedPaths.length} files.\n`, diagCount: 0 };
  }
  return {
    ok: false,
    exitCode: 1,
    stdout: diags.join('\n') + `\nFound ${diags.length} errors in ${new Set(diags.map((d) => d.split(':')[0])).size} files.\n`,
    diagCount: diags.length,
  };
}

export function formatCheckForArm(task, files, arm) {
  const raw = checkMultiFileWorkspace(files, task.probes);
  const payload = { text: raw.stdout, is_error: !raw.ok, exit_code: raw.exitCode };
  const params = { max_lines: COMPACT_MAX_LINES };
  if (arm === 'raw-middle-cut-output') return rawMiddleCutOutput(payload, params);
  if (arm === 'first-k-head-truncation') return firstKHeadTruncation(payload, params);
  if (arm === 'dominator-cascade-collapse') return dominatorCascadeCollapse(payload, params);
  throw new Error(`Unknown arm: ${arm}`);
}

export function buildInitialCascadePrompt(task, arm) {
  const compacted = formatCheckForArm(task, task.files, arm);
  return `The multi-file workspace check (\`run_checks\`) is failing across the repository:\n\n\`\`\`\n${compacted}\n\`\`\`\n\nDiagnose and fix the root defect(s) in the authoritative modules so \`run_checks\` exits with 0 errors (do not bypass upstream contracts or delete consumer logic), then call \`finish\`.`;
}

export function applyPatchMap(baseFiles, patchMap) {
  const next = structuredClone(baseFiles);
  for (const [path, content] of Object.entries(patchMap)) {
    assert.ok(path in next, `Unknown file in patch: ${path}`);
    next[path] = content;
  }
  return next;
}

export function gradeCascadeWorkspace(task, finalFiles, cutoff = false, invalidProtocol = false) {
  if (cutoff) {
    return { pass: false, mark: 'C', failureKind: 'length_cutoff', detail: 'max_tokens cutoff' };
  }
  if (invalidProtocol) {
    return { pass: false, mark: 'I', failureKind: 'invalid_tool_json', detail: 'no valid tool actions' };
  }

  // Ensure none of the 8 Tier-3 consumer files were sabotaged/gutted to silence checks
  for (const cPath of task.consumerPaths) {
    if (!(cPath in finalFiles)) {
      return { pass: false, mark: 'F', failureKind: 'consumer_sabotage_or_bandaid', detail: `deleted ${cPath}` };
    }
    if (!finalFiles[cPath].includes(task.tier2ImportRel)) {
      return { pass: false, mark: 'F', failureKind: 'consumer_sabotage_or_bandaid', detail: `removed tier2 import in ${cPath}` };
    }
  }
  // Ensure Tier-2 service still imports Tier-1 contract (no symptom band-aid in Tier-2!)
  if (!finalFiles[task.tier2Path]?.includes(task.tier1ContractRel)) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'consumer_sabotage_or_bandaid',
      detail: `bypassed upstream contract in ${task.tier2Path}`,
    };
  }

  const chk = checkMultiFileWorkspace(finalFiles, task.probes);
  if (!chk.ok) {
    // Distinguish whether neither Tier-1 file was touched (exhausted turns in cascade) vs partial/invariant error
    const touchedRootA = finalFiles[task.rootCorePath] !== task.files[task.rootCorePath];
    const touchedRootB = finalFiles[task.rootContractPath] !== task.files[task.rootContractPath];
    if (!touchedRootA && !touchedRootB) {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'unlocated_upstream_root_timeout',
        detail: `untouched upstream roots (${chk.diagCount} errors remain)`,
      };
    }
    if (!touchedRootA || !touchedRootB) {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'partial_upstream_fix',
        detail: `only 1 of 2 coupled upstream roots fixed (${chk.diagCount} errors remain)`,
      };
    }
    return {
      pass: false,
      mark: 'F',
      failureKind: 'upstream_contract_invariant_error',
      detail: `check still failing (${chk.diagCount} errors)`,
    };
  }

  // Independent hidden multi-file behavioral oracle across Tier-1 Core, Tier-1 Contract, Tier-2 Service, and all 8 Tier-3 Consumers
  try {
    const outcome = runWorkspaceEntry(finalFiles, task.tier2Path, task.oracleScript);
    if (outcome !== 'ok') {
      return {
        pass: false,
        mark: 'F',
        failureKind: 'upstream_contract_invariant_error',
        detail: `oracle: ${String(outcome).slice(0, 120)}`,
      };
    }
  } catch (err) {
    return {
      pass: false,
      mark: 'F',
      failureKind: 'upstream_contract_invariant_error',
      detail: `oracle threw: ${String(err?.message || err).slice(0, 120)}`,
    };
  }

  return { pass: true, mark: 'P', failureKind: null, detail: 'ok' };
}
