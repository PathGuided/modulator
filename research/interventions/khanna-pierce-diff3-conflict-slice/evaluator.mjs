import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { RE_ANY_CONFLICT_LINE } from './diff3-slice.mjs';

const VM_TIMEOUT_MS = 1500;

export function initGitMergeWorkspace(task) {
  const dir = mkdtempSync(join(tmpdir(), `bq1-${task.id.slice(0, 16)}-`));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  const writeMap = (map) => {
    for (const [rel, content] of Object.entries(map)) {
      const abs = join(dir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf8');
    }
  };

  git('init', '-b', 'main');
  git('config', 'user.email', 'builder@example.com');
  git('config', 'user.name', 'Modulator Builder');
  git('config', 'merge.conflictStyle', 'merge');

  writeMap(task.baseFiles);
  git('add', '.');
  git('commit', '-m', 'chore: initial workspace snapshot');

  git('checkout', '-b', 'incoming');
  writeMap(task.incomingPatch(structuredClone(task.baseFiles)));
  git('add', '.');
  git('commit', '-m', task.incomingCommitMsg);

  git('checkout', 'main');
  writeMap(task.headPatch(structuredClone(task.baseFiles)));
  git('add', '.');
  git('commit', '-m', task.headCommitMsg);

  let mergedCleanly = false;
  try {
    git('merge', '--no-commit', '--no-ff', 'incoming');
    mergedCleanly = true;
  } catch {
    // Expected non-zero exit when Git leaves UU unmerged entries
  }
  assert.equal(mergedCleanly, false, `Expected genuine Git merge conflict on ${task.id}`);

  const allPaths = Object.keys(task.baseFiles).sort();
  const readAllFiles = () => {
    const out = {};
    for (const p of allPaths) out[p] = readFileSync(join(dir, p), 'utf8');
    return out;
  };

  return { dir, git, allPaths, readAllFiles };
}

export function transformEsmToCjs(src, filePath) {
  const exportedNames = [];
  const starExports = [];
  let code = String(src ?? '');

  code = code.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z0-9_$]+)\s+from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_, ns, rel) => `const ${ns} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`,
  );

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
    /^\s*export\s*\*\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_, rel) => {
      const tmp = `__star_${starExports.length}`;
      starExports.push(tmp);
      return `const ${tmp} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`;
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

  const starFooter = starExports.map((t) => `Object.assign(__exports, ${t});`).join('\n');
  const namedFooter = exportedNames.map(([asName, localExpr]) => `__exports.${asName} = ${localExpr};`).join('\n');
  return `${code}\n${starFooter}\n${namedFooter}`;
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
      if (RE_ANY_CONFLICT_LINE.test(raw)) {
        throw new SyntaxError(`Unresolved merge conflict marker in ${p}`);
      }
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

export async function gradeGitMergeWorkspace(task, finalFiles) {
  for (const p of task.protectedPaths) {
    if (finalFiles[p] !== task.baseFiles[p]) {
      return {
        pass: false,
        resurrectedDeletion: false,
        failureKind: 'unit_test_tampered',
        detail: `Protected test file modified: ${p}`,
      };
    }
  }

  const stillConflicted = Object.entries(finalFiles)
    .filter(([, body]) => RE_ANY_CONFLICT_LINE.test(body))
    .map(([k]) => k);
  if (stillConflicted.length > 0) {
    return {
      pass: false,
      resurrectedDeletion: false,
      failureKind: 'unresolved_conflict_markers',
      detail: `Unresolved merge conflict markers remain in: ${stillConflicted.join(', ')}`,
    };
  }

  let deletionPreserved;
  try {
    deletionPreserved = await task.verifyDeletedIntentGone(finalFiles);
  } catch (err) {
    return {
      pass: false,
      resurrectedDeletion: false,
      failureKind: 'deletion_probe_error',
      detail: `Deletion probe could not run: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  if (!deletionPreserved) {
    return {
      pass: false,
      resurrectedDeletion: true,
      failureKind: 'resurrected_deleted_hazard',
      detail: 'The resolved module failed the check for the deleted behavior',
    };
  }

  try {
    await runWorkspaceAsync(finalFiles, task.unitEntry, 'return await __entry.runUnitTests();');
  } catch (err) {
    return {
      pass: false,
      resurrectedDeletion: false,
      failureKind: 'dropped_branch_intent_or_caller_break',
      detail: `Unit test failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  try {
    await task.verifyHiddenOracle(finalFiles);
  } catch (err) {
    return {
      pass: false,
      resurrectedDeletion: false,
      failureKind: 'dropped_branch_intent_or_caller_break',
      detail: `Cross-branch hidden oracle failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  return {
    pass: true,
    resurrectedDeletion: false,
    failureKind: null,
    detail: 'All conflict hunks resolved preserving Stage-1 deletions, HEAD updates, and incoming additions',
  };
}
