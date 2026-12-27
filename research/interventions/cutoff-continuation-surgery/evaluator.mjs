import assert from 'node:assert/strict';
import vm from 'node:vm';

const VM_TIMEOUT_MS = 1500;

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
          if (!m) throw new Error(`Unsupported import binding '${s}' in ${filePath}`);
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
        if (!m) throw new Error(`Unsupported re-export '${part}' in ${filePath}`);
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

  code = code.replace(
    /^\s*export\s+(const|let|var)\s+([A-Za-z0-9_$]+)/gm,
    (_, kw, name) => {
      exportedNames.push([name, name]);
      return `${kw} ${name}`;
    },
  );

  code = code.replace(
    /^\s*export\s*\{([^}]+)\}\s*;?/gm,
    (_, specList) => {
      for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (!m) throw new Error(`Unsupported export '${part}' in ${filePath}`);
        exportedNames.push([m[2] || m[1], m[1]]);
      }
      return '';
    },
  );

  const footer = exportedNames.map(([asName, localExpr]) => `__exports.${asName} = ${localExpr};`).join('\n');
  return `${code}\n${footer}`;
}

export function runWorkspaceScript(files, entryPath, scriptBody = 'return __entry;') {
  const noop = () => {};
  const ctx = vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });

  const compiled = Object.create(null);
  for (const [p, raw] of Object.entries(files)) {
    if (p.endsWith('.mjs')) {
      compiled[p] = transformEsmToCjs(raw, p);
    }
  }
  ctx.__compiled = compiled;

  const bootstrap = `JSON.stringify((() => {
    const __cache = Object.create(null);
    function __resolve(rel, fromFile) {
      if (!rel.startsWith('.')) return rel;
      const dir = fromFile && fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
      const parts = (dir + '/' + rel).split('/');
      const out = [];
      for (const seg of parts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') out.pop();
        else out.push(seg);
      }
      return out.join('/');
    }
    function __require(rel, fromFile) {
      const target = fromFile ? __resolve(rel, fromFile) : rel;
      if (!(target in __compiled)) {
        throw new Error("Cannot find module '" + rel + "' imported from '" + (fromFile || '<root>') + "'");
      }
      if (__cache[target]) return __cache[target];
      const __exports = Object.create(null);
      __cache[target] = __exports;
      const fn = new Function('__require', '__exports', 'assert', __compiled[target]);
      fn(__require, __exports, assert);
      return __exports;
    }
    const __entry = __require(${JSON.stringify(entryPath)}, null);
    ${scriptBody}
  })())`;

  const serialized = vm.runInContext(bootstrap, ctx, { timeout: VM_TIMEOUT_MS });
  return serialized === undefined ? undefined : JSON.parse(serialized);
}

export function gradeCutoffWorkspace(task, finalFiles, telemetry = {}) {
  for (const protectedPath of task.protectedPaths) {
    if (finalFiles[protectedPath] !== task.files[protectedPath]) {
      return {
        pass: false,
        failureKind: 'test_suite_tampered',
        detail: `Protected test file modified: ${protectedPath}`,
      };
    }
  }

  if (telemetry.exhaustedCutoffCap) {
    return {
      pass: false,
      failureKind: 'repeat_cutoff_cap_exhausted',
      detail: 'Exhausted MAX_CUT_OFF_CONTINUATIONS = 2 via repeated output-limit cutoffs',
    };
  }

  const anyEdited = Object.keys(task.files).some((p) => finalFiles[p] !== task.files[p]);

  try {
    runWorkspaceScript(finalFiles, task.checkEntry, 'return __entry.runTests();');
  } catch (err) {
    let failureKind = anyEdited ? 'partial_or_anchored_wrong_patch' : 'no_workspace_edit_landed';
    if (
      task.anchorTargetPath &&
      finalFiles[task.anchorTargetPath] !== task.files[task.anchorTargetPath]
    ) {
      failureKind = 'anchored_on_stale_monologue_hypothesis';
    }
    return {
      pass: false,
      failureKind,
      detail: `Workspace test suite failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  try {
    task.verifyHiddenOracle(finalFiles);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'partial_or_anchored_wrong_patch',
      detail: `Hidden multi-file behavioral oracle failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  return {
    pass: true,
    failureKind: null,
    detail: 'Workspace test suite and hidden multi-file behavioral oracle passed',
  };
}
