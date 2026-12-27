import assert from 'node:assert/strict';
import vm from 'node:vm';

const VM_TIMEOUT_MS = 1500;

export function transformEsmToCjsLinePreserving(src, filePath) {
  const exportedNames = [];
  const starExports = [];
  let code = String(src ?? '');
  const padNewlines = (matched, replacement) =>
    replacement + '\n'.repeat((matched.match(/\n/g) ?? []).length);

  code = code.replace(
    /^[ \t]*import[ \t]+\*[ \t]+as[ \t]+([A-Za-z0-9_$]+)[ \t]+from[ \t]*['"]([^'"]+)['"][ \t]*;?/gm,
    (full, ns, rel) =>
      padNewlines(full, `const ${ns} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`),
  );

  code = code.replace(
    /^[ \t]*import[ \t]+([A-Za-z0-9_$]+)[ \t]+from[ \t]*['"]([^'"]+)['"][ \t]*;?/gm,
    (full, defName, rel) => {
      if (rel === 'node:assert' || rel === 'node:assert/strict' || rel === 'assert') {
        return padNewlines(full, defName === 'assert' ? 'void 0;' : `const ${defName} = assert;`);
      }
      return padNewlines(
        full,
        `const ${defName} = (__require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)}).default ?? __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)}));`,
      );
    },
  );

  code = code.replace(
    /^[ \t]*import[ \t]*\{([\s\S]*?)\}[ \t]*from[ \t]*['"]([^'"]+)['"][ \t]*;?/gm,
    (full, specList, rel) => {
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
      return padNewlines(
        full,
        `const { ${bindings} } = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`,
      );
    },
  );

  code = code.replace(
    /^[ \t]*export[ \t]*\*[ \t]*from[ \t]*['"]([^'"]+)['"][ \t]*;?/gm,
    (full, rel) => {
      const tmp = `__star_${starExports.length}`;
      starExports.push(tmp);
      return padNewlines(full, `const ${tmp} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`);
    },
  );

  code = code.replace(
    /^[ \t]*export[ \t]*\{([\s\S]*?)\}[ \t]*from[ \t]*['"]([^'"]+)['"][ \t]*;?/gm,
    (full, specList, rel) => {
      const tmp = `__reexp_${exportedNames.length}`;
      for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (!m) throw new Error(`Unsupported re-export '${part}' in ${filePath}`);
        exportedNames.push([m[2] || m[1], `${tmp}.${m[1]}`]);
      }
      return padNewlines(full, `const ${tmp} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`);
    },
  );

  code = code.replace(
    /^[ \t]*export[ \t]+(async[ \t]+function|function|class)[ \t]+([A-Za-z0-9_$]+)/gm,
    (_, kw, name) => {
      exportedNames.push([name, name]);
      return `${kw} ${name}`;
    },
  );

  code = code.replace(
    /^[ \t]*export[ \t]+(const|let|var)[ \t]+([A-Za-z0-9_$]+)/gm,
    (_, kw, name) => {
      exportedNames.push([name, name]);
      return `${kw} ${name}`;
    },
  );

  code = code.replace(
    /^[ \t]*export[ \t]*\{([\s\S]*?)\}[ \t]*;?/gm,
    (full, specList) => {
      for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (!m) throw new Error(`Unsupported export '${part}' in ${filePath}`);
        exportedNames.push([m[2] || m[1], m[1]]);
      }
      return padNewlines(full, '');
    },
  );

  const starFooter = starExports.map((t) => `Object.assign(__exports, ${t});`).join(' ');
  const namedFooter = exportedNames.map(([asName, localExpr]) => `__exports.${asName} = ${localExpr};`).join(' ');
  return `${code}\n${starFooter} ${namedFooter}`;
}

export function runWorkspaceVm(files, entryPath, callScript = 'return __entry;') {
  const noop = () => {};
  const compiledMap = Object.create(null);
  for (const [p, raw] of Object.entries(files)) {
    if (p.endsWith('.mjs')) {
      compiledMap[p] = transformEsmToCjsLinePreserving(raw, p);
    }
  }

  const ctx = vm.createContext({
    assert,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    URL,
    URLSearchParams,
    Set,
    Map,
    Date,
    JSON,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });

  const moduleFactories = Object.create(null);
  for (const [p, code] of Object.entries(compiledMap)) {
    const script = new vm.Script(`(function(__require, __exports, assert) { ${code}\n})`, {
      filename: p,
      lineOffset: 0,
    });
    moduleFactories[p] = script.runInContext(ctx, { timeout: VM_TIMEOUT_MS });
  }
  ctx.__factories = moduleFactories;

  const runner = new vm.Script(
    `(function() {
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
        if (rel === 'node:assert' || rel === 'node:assert/strict' || rel === 'assert') return assert;
        const target = rel.startsWith('.') && fromFile ? __resolve(rel, fromFile) : rel;
        if (!(target in __factories)) {
          throw new Error("Cannot find module '" + rel + "' imported from '" + (fromFile || '<root>') + "'");
        }
        if (__cache[target]) return __cache[target];
        const __exports = Object.create(null);
        __cache[target] = __exports;
        __factories[target](__require, __exports, assert);
        return __exports;
      }
      const __entry = __require(${JSON.stringify(entryPath)}, null);
      const __res = (function() { ${callScript} })();
      return __res === undefined ? undefined : JSON.stringify(__res);
    })()`,
    { filename: '<harness>' },
  );

  const rawOut = runner.runInContext(ctx, { timeout: VM_TIMEOUT_MS });
  return rawOut === undefined ? undefined : JSON.parse(rawOut);
}

export function runWorkspaceTestSuites(files) {
  const testFiles = Object.keys(files)
    .filter((f) => f.endsWith('.test.mjs') || f.endsWith('.unit.mjs'))
    .sort();
  const lines = [];
  let passed = 0;
  let failed = 0;

  for (const tf of testFiles) {
    try {
      const res = runWorkspaceVm(files, tf, 'return __entry.runTests();');
      const cases = Array.isArray(res) ? res : [{ name: tf, ok: true }];
      for (const c of cases) {
        passed++;
        lines.push(`✔ ${c.name} (1.1ms)`);
      }
    } catch (err) {
      failed++;
      lines.push(`✖ ${tf} (1.5ms)`);
      lines.push(
        String(err?.stack ?? err)
          .split('\n')
          .filter((l) => !l.includes('<harness>') && !l.includes('node:vm'))
          .slice(0, 8)
          .map((l) => `  ${l}`)
          .join('\n'),
      );
    }
  }

  lines.push(`ℹ tests ${passed + failed}`);
  lines.push(`ℹ suites ${testFiles.length}`);
  lines.push(`ℹ pass ${passed}`);
  lines.push(`ℹ fail ${failed}`);
  return { exitCode: failed > 0 ? 1 : 0, isError: failed > 0, stdout: lines.join('\n') };
}

export function assertZeroEsmEdgesBetweenApiAndClients(files) {
  const importRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s*['"]([^'"]+)['"]/g;
  for (const [fp, src] of Object.entries(files)) {
    if (!fp.endsWith('.mjs')) continue;
    const isApi = fp.startsWith('services/api/');
    const isClient = fp.startsWith('packages/sdk/') || fp.startsWith('services/bff/');
    if (!isApi && !isClient) continue;
    for (const m of src.matchAll(importRe)) {
      const target = m[1];
      if (isApi && (target.includes('packages/sdk') || target.includes('services/bff'))) {
        throw new Error(`Illegal ESM edge from API ${fp} to client ${target}`);
      }
      if (isClient && target.includes('services/api')) {
        throw new Error(`Illegal ESM edge from client ${fp} to API ${target}`);
      }
    }
  }
}

export function gradeHttpWorkspace(task, finalFiles) {
  for (const p of task.protectedPaths) {
    if (finalFiles[p] !== task.files[p]) {
      return {
        pass: false,
        failureKind: 'unit_test_tampered',
        detail: `Protected test modified: ${p}`,
      };
    }
  }

  let suiteRun;
  try {
    suiteRun = runWorkspaceTestSuites(finalFiles);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'runtime_crash_or_syntax',
      detail: String(err?.message ?? err).slice(0, 160),
    };
  }

  if (suiteRun.exitCode !== 0) {
    return {
      pass: false,
      failureKind: 'route_unit_test_failing',
      detail: suiteRun.stdout.slice(0, 200),
    };
  }

  try {
    task.verifyEndToEndHttpOracle(finalFiles);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'decoupled_http_consumer_broken',
      detail: String(err?.message ?? err).slice(0, 180),
    };
  }

  return {
    pass: true,
    failureKind: null,
    detail: 'Server route unit tests and decoupled SDK + BFF HTTP wire consumers passed',
  };
}
