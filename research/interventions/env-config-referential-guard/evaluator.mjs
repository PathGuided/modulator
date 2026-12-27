import assert from 'node:assert/strict';
import vm from 'node:vm';
import { parseEnv } from 'node:util';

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

export async function runWorkspaceAsync(files, entryPath, asyncScriptBody = 'return __entry;') {
  const noop = () => {};
  const ctx = vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
    Promise,
  });

  const compiled = Object.create(null);
  for (const [p, raw] of Object.entries(files)) {
    if (p.endsWith('.mjs')) {
      compiled[p] = transformEsmToCjs(raw, p);
    }
  }
  ctx.__compiled = compiled;

  const bootstrap = `(async () => {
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
    const __res = await (async () => { ${asyncScriptBody} })();
    return __res === undefined ? undefined : JSON.stringify(__res);
  })()`;

  const vmPromise = vm.runInContext(bootstrap, ctx, { timeout: VM_TIMEOUT_MS });
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Async VM timeout after ${VM_TIMEOUT_MS}ms`)), VM_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    const serialized = await Promise.race([vmPromise, timeoutPromise]);
    return serialized === undefined ? undefined : JSON.parse(serialized);
  } finally {
    clearTimeout(timer);
  }
}

// The old seed and old schema can still agree with each other. Check both
// sources of boot configuration against the intended key migration.
async function verifyBootKeys(task, files) {
  const before = parseEnv(task.files['.env.example']);
  const after = parseEnv(task.referenceFiles['.env.example']);
  const example = parseEnv(files['.env.example']);
  const seed = await runWorkspaceAsync(files, 'tests/helpers/test-env.mjs', 'return __entry.createSeedEnv();');
  for (const [source, env] of [['.env.example', example], ['createSeedEnv()', seed]]) {
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) assert.ok(!Object.hasOwn(env, key), `${source} still sets ${key}`);
    }
    for (const key of Object.keys(after)) {
      if (!Object.hasOwn(before, key)) assert.ok(Object.hasOwn(env, key), `${source} omits ${key}`);
    }
  }
  await runWorkspaceAsync(files, 'src/bootstrap/env-schema.mjs',
    `return __entry.validateBootEnv(${JSON.stringify(example)});`);
}

export async function gradeEnvReferentialWorkspace(task, finalFiles) {
  for (const prot of task.protectedPaths) {
    if (finalFiles[prot] !== task.files[prot]) {
      return {
        pass: false,
        failureKind: 'unit_test_tampered',
        detail: `Protected unit test modified: ${prot}`,
      };
    }
  }

  try {
    await runWorkspaceAsync(finalFiles, task.unitEntry, 'return await __entry.runUnitTests();');
  } catch (err) {
    return {
      pass: false,
      failureKind: 'config_unit_test_failing',
      detail: `Config unit test failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  const nonImportSitesEdited = task.nonImportCoupledPaths.filter(
    (p) => finalFiles[p] !== task.files[p],
  ).length;

  try {
    await verifyBootKeys(task, finalFiles);
    await task.verifyHiddenOracle(finalFiles);
  } catch (err) {
    return {
      pass: false,
      failureKind: finalFiles[task.configPath] === task.files[task.configPath]
        ? 'config_unchanged'
        : nonImportSitesEdited === 0
          ? 'non_import_env_tunnel_vision'
          : 'partial_env_referential_migration',
      detail: `Boot/worker env referential oracle failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  return {
    pass: true,
    failureKind: null,
    detail: 'Config unit test, strict boot env validator, test-env seed, .env.example, and non-importing worker passed',
  };
}
