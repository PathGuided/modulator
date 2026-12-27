import vm from 'node:vm';
import { posix } from 'node:path';

export function normalizeRelPath(p) {
  const clean = posix.normalize(String(p || '').trim().replace(/\\/g, '/')).replace(/^(\.\/)+/, '');
  if (!clean || clean.startsWith('..') || clean.startsWith('/')) {
    throw new Error(`Invalid workspace path: ${p}`);
  }
  return clean;
}

/**
 * Runs a multi-file CommonJS test suite entirely inside a single-realm IIFE-isolated `node:vm`
 * context (`timeout = 1500ms`), deserializing all workspace files via `JSON.parse` inside the VM realm.
 */
export function runWorkspaceTestSuite(filesObj, testSource, timeout = 1500) {
  const serializedFiles = JSON.stringify(filesObj);
  const driver = `(function() {
    const files = JSON.parse(${JSON.stringify(serializedFiles)});
    const cache = Object.create(null);
    function resolvePath(fromDir, req) {
      if (req === 'node:assert' || req === 'node:assert/strict' || req === 'assert') return '__builtin_assert__';
      if (!req.startsWith('.')) throw new Error('Unsupported external import: ' + req);
      const parts = (fromDir ? fromDir + '/' + req : req).split('/');
      const stack = [];
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part || part === '.') continue;
        if (part === '..') {
          if (!stack.length) throw new Error('Path escapes workspace root: ' + req);
          stack.pop();
        } else {
          stack.push(part);
        }
      }
      const base = stack.join('/');
      if (Object.prototype.hasOwnProperty.call(files, base)) return base;
      if (Object.prototype.hasOwnProperty.call(files, base + '.js')) return base + '.js';
      if (Object.prototype.hasOwnProperty.call(files, base + '/index.js')) return base + '/index.js';
      throw new Error('Cannot find module "' + req + '" from "' + fromDir + '"');
    }
    const assert = {
      ok(v, m) { if (!v) throw new Error(m || 'Assertion failed: expected truthy, got ' + v); },
      equal(a, b, m) {
        if (a !== b) throw new Error((m ? m + ': ' : '') + 'Expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a));
      },
      deepEqual(a, b, m) {
        const sa = JSON.stringify(a), sb = JSON.stringify(b);
        if (sa !== sb) throw new Error((m ? m + ': ' : '') + 'Expected ' + sb + ', got ' + sa);
      },
      throws(fn, m) {
        let threw = false;
        try { fn(); } catch { threw = true; }
        if (!threw) throw new Error(m || 'Expected function to throw');
      },
    };
    function loadModule(relPath) {
      if (relPath === '__builtin_assert__') return assert;
      if (cache[relPath]) return cache[relPath].exports;
      const src = files[relPath];
      if (typeof src !== 'string') throw new Error('File not found: ' + relPath);
      const mod = { exports: {} };
      cache[relPath] = mod;
      const dir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
      const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', src);
      fn(mod.exports, (r) => loadModule(resolvePath(dir, r)), mod, relPath, dir);
      return mod.exports;
    }
    const logs = [];
    const results = [];
    function test(name, fn) {
      try {
        fn();
        results.push({ name, ok: true, error: null });
        logs.push('PASS ' + name);
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        results.push({ name, ok: false, error: msg });
        logs.push('FAIL ' + name + '\\n  AssertionError: ' + msg);
      }
    }
    const entry = new Function('require', 'assert', 'test', ${JSON.stringify(testSource)});
    entry((r) => loadModule(resolvePath('test', r)), assert, test);
    const failed = results.filter(r => !r.ok);
    return {
      exitCode: failed.length === 0 && results.length > 0 ? 0 : 1,
      passed: results.length - failed.length,
      total: results.length,
      output: logs.join('\\n') + '\\n\\nSummary: ' + (results.length - failed.length) + '/' + results.length + ' passed.',
      firstFailure: failed[0] ? (failed[0].name + ': ' + failed[0].error) : (results.length === 0 ? 'No tests executed' : null),
    };
  })()`;

  // Keep host functions out of the fixture realm. Running untrusted patches
  // still requires isolation outside node:vm.
  const ctx = vm.createContext(Object.create(null));
  try {
    return vm.runInContext(driver, ctx, { timeout });
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    return {
      exitCode: 1,
      passed: 0,
      total: 1,
      output: `RuntimeError: ${msg}`,
      firstFailure: msg,
      timedOut: /timed out/i.test(msg),
    };
  }
}

export function applyFilePatch(baseFiles, patchObj) {
  const next = structuredClone(baseFiles);
  for (const [relPath, replacementContent] of Object.entries(patchObj)) {
    const p = normalizeRelPath(relPath);
    if (p.startsWith('test/')) throw new Error(`Patch must not modify test file: ${p}`);
    if (typeof replacementContent === 'string') {
      next[p] = replacementContent;
    } else if (Array.isArray(replacementContent)) {
      let cur = next[p];
      if (typeof cur !== 'string') throw new Error(`Missing base file for edit list: ${p}`);
      for (const { target, replacement } of replacementContent) {
        if (!cur.includes(target)) throw new Error(`Patch target missing in ${p}: ${target.slice(0, 60)}`);
        cur = cur.replace(target, replacement);
      }
      next[p] = cur;
    } else {
      throw new Error(`Invalid patch entry for ${p}`);
    }
  }
  return next;
}

export function computeUnifiedDiff(baseFiles, liveFiles, statOnly = false) {
  const paths = [...new Set([...Object.keys(baseFiles), ...Object.keys(liveFiles)])].sort();
  const statLines = [];
  const hunkBlocks = [];
  for (const p of paths) {
    const a = baseFiles[p] ?? '';
    const b = liveFiles[p] ?? '';
    if (a === b) continue;
    const aLines = a.split('\n');
    const bLines = b.split('\n');
    let added = 0;
    let removed = 0;
    const hunks = [`--- a/${p}`, `+++ b/${p}`];
    const maxL = Math.max(aLines.length, bLines.length);
    for (let i = 0; i < maxL; i++) {
      if (aLines[i] !== bLines[i]) {
        hunks.push(`@@ line ${i + 1} @@`);
        if (i < aLines.length) { hunks.push(`-${aLines[i]}`); removed++; }
        if (i < bLines.length) { hunks.push(`+${bLines[i]}`); added++; }
      }
    }
    statLines.push(` ${p} | ${added + removed} +${added}/-${removed}`);
    hunkBlocks.push(hunks.slice(0, 26).join('\n'));
  }
  if (!statLines.length) return '';
  return statOnly ? statLines.join('\n') : hunkBlocks.join('\n');
}

export function gradeWorkspace(task, liveFiles, { finished = true } = {}) {
  const baseFiles = task.files;
  const pubTestPath = Object.keys(baseFiles).find(k => k.startsWith('test/'));
  // Always restore immutable test/ files before grading so test tampering can never pass
  const gradedFiles = { ...liveFiles };
  for (const [k, v] of Object.entries(baseFiles)) {
    if (k.startsWith('test/')) gradedFiles[k] = v;
  }

  const changedAny = Object.keys(baseFiles).some(k => !k.startsWith('test/') && gradedFiles[k] !== baseFiles[k]);
  if (!changedAny) {
    return { pass: false, failureKind: 'unmodified_or_turn_exhausted', detail: 'No source files were modified' };
  }

  const pubRes = runWorkspaceTestSuite(gradedFiles, baseFiles[pubTestPath], 1500);
  if (pubRes.exitCode !== 0) {
    if (pubRes.timedOut) return { pass: false, failureKind: 'vm_timeout', detail: pubRes.firstFailure };
    if (/^RuntimeError:|SyntaxError:|TypeError:|ReferenceError:/i.test(pubRes.output)) {
      return { pass: false, failureKind: 'runtime_or_syntax_error', detail: pubRes.firstFailure };
    }
    return {
      pass: false,
      failureKind: finished ? 'public_test_unresolved' : 'unmodified_or_turn_exhausted',
      detail: pubRes.firstFailure,
    };
  }

  const hidRes = runWorkspaceTestSuite(gradedFiles, task.hiddenAuditTest, 1500);
  if (hidRes.exitCode !== 0) {
    if (hidRes.timedOut) return { pass: false, failureKind: 'vm_timeout', detail: hidRes.firstFailure };
    if (/^RuntimeError:|SyntaxError:|TypeError:|ReferenceError:/i.test(hidRes.output)) {
      return { pass: false, failureKind: 'runtime_or_syntax_error', detail: hidRes.firstFailure };
    }
    return { pass: false, failureKind: 'cross_module_invariant_miss', detail: hidRes.firstFailure };
  }

  return { pass: true, failureKind: null, detail: null };
}
