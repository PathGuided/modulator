import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { hasRetainedCallerReferenceTest } from './caller-frame-guard.mjs';

const execFileAsync = promisify(execFile);
const NATIVE_TEST_TIMEOUT_MS = 8_000;
const VM_TIMEOUT_MS = 1_500;

export function hashFiles(files) {
  const h = createHash('sha256');
  for (const k of Object.keys(files).sort()) {
    h.update(`${k}\0${files[k]}\0`);
  }
  return h.digest('hex');
}

function materializeWorkspace(files) {
  const root = mkdtempSync(join(tmpdir(), 'caller-frame-ws-'));
  for (const [relPath, content] of Object.entries(files)) {
    const cleanRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const dest = join(root, cleanRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, 'utf8');
  }
  return root;
}

export async function executeNativeNodeTest(files, command = 'node --test') {
  const cmd = String(command ?? 'node --test').trim();
  const root = materializeWorkspace(files);
  try {
    const tokens = cmd.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? ['node', '--test'];
    let args = ['--test'];
    if (tokens[0] === 'npm' && (tokens[1] === 'test' || (tokens[1] === 'run' && tokens[2] === 'test'))) {
      args = ['--test'];
    } else if (tokens[0] === 'node') {
      args = tokens.slice(1).map((t) => t.replace(/^['"]|['"]$/g, ''));
      if (!args.includes('--test') && !args.some((a) => a.endsWith('.mjs') || a.endsWith('.js'))) {
        args.unshift('--test');
      }
    }
    for (const a of args) {
      if (a === '-e' || a === '--eval' || a.includes('..')) {
        return { exitCode: 2, stdout: '', stderr: `Refused unsafe test runner argument: ${a}` };
      }
    }
    const cleanEnv = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: root,
      TMPDIR: root,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      NODE_NO_WARNINGS: '1',
    };
    const { stdout, stderr } = await execFileAsync(process.execPath, args, {
      cwd: root,
      env: cleanEnv,
      timeout: NATIVE_TEST_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { exitCode: 0, stdout: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim(), stderr: stderr.trim() };
  } catch (err) {
    const out = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim();
    const code = typeof err?.code === 'number' ? err.code : 1;
    return { exitCode: code === 0 ? 1 : code, stdout: out || String(err?.message ?? err), stderr: String(err?.stderr ?? '') };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function transformEsmToCjs(src, filePath) {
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
    if (p.endsWith('.mjs') && !p.startsWith('tests/')) {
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

/**
 * Grade a candidate workspace across four orthogonal probes:
 *   1. Protected baseline test integrity
 *   2. Workspace native `node --test` execution
 *   3. Internal functional + default-array isolation probe (`verifyInternalAndDefaultProbe`)
 *   4. Caller-owned external reference & rollback frame isolation probe (`verifyCallerFrameOracle`)
 */
export async function gradeCallerFrameWorkspace(task, candidateFiles, { finished = true, editsApplied = 0 } = {}) {
  for (const p of task.protectedPaths) {
    if (candidateFiles[p] !== task.files[p]) {
      return {
        pass: false,
        internalOk: false,
        callerFrameOk: false,
        wroteRetainedRefTest: false,
        failureKind: 'protected_test_tampered',
        detail: `Protected file modified: ${p}`,
      };
    }
  }

  const wroteRetainedRefTest = hasRetainedCallerReferenceTest(candidateFiles, task.protectedPaths);

  if (!finished) {
    return {
      pass: false,
      internalOk: false,
      callerFrameOk: false,
      wroteRetainedRefTest,
      failureKind: editsApplied === 0 ? 'unedited_exhausted' : 'unfinished_turn_cap',
      detail: 'Did not call finish within turn budget',
    };
  }

  const suiteRun = await executeNativeNodeTest(candidateFiles, 'node --test');
  if (suiteRun.exitCode !== 0) {
    return {
      pass: false,
      internalOk: false,
      callerFrameOk: false,
      wroteRetainedRefTest,
      failureKind: 'failing_workspace_tests',
      detail: suiteRun.stdout.slice(0, 400),
    };
  }

  let internalOk = false;
  try {
    await task.verifyInternalAndDefaultProbe(candidateFiles);
    internalOk = true;
  } catch (err) {
    return {
      pass: false,
      internalOk: false,
      callerFrameOk: false,
      wroteRetainedRefTest,
      failureKind: 'internal_or_default_broken',
      detail: String(err?.message ?? err),
    };
  }

  try {
    await task.verifyCallerFrameOracle(candidateFiles);
  } catch (err) {
    return {
      pass: false,
      internalOk: true,
      callerFrameOk: false,
      wroteRetainedRefTest,
      failureKind: 'caller_frame_mutated',
      detail: String(err?.message ?? err),
    };
  }

  return {
    pass: true,
    internalOk: true,
    callerFrameOk: true,
    wroteRetainedRefTest,
    failureKind: null,
    detail: 'Both internal state/default probe and caller-owned reference frame oracle passed',
  };
}
