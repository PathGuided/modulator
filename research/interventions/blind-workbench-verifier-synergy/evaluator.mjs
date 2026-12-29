import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import vm from 'node:vm';

const execFileAsync = promisify(execFile);
const NATIVE_TIMEOUT_MS = 8_000;
const PROBE_TIMEOUT_MS = 5_000;
const VM_TIMEOUT_MS = 3_000;

function materializeWorkspace(files, extraRootFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), 'synergy-ws-'));
  for (const [relPath, content] of Object.entries({ ...files, ...extraRootFiles })) {
    const cleanRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    if (!cleanRel || cleanRel === '.' || cleanRel.endsWith('/')) continue;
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
      timeout: NATIVE_TIMEOUT_MS,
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

/**
 * Execute an external `$WORKBENCH` script or blind Turn-0 probe in an isolated disposable
 * copy of `files` without polluting the builder's live workspace!
 * Normalizes `../src/` imports to `./src/` so probes written either for `$WORKBENCH/` or
 * repository root resolve `src/*` cleanly.
 */
export async function executeDisposableProbe(files, probeCode, probeMode = 'target') {
  const normalizedCode = String(probeCode ?? '').replace(
    /(['"])\.\.\/(src|corpus|tests)\//g,
    '$1./$2/',
  );
  const root = materializeWorkspace(files, {
    '__modulator_disposable_probe.mjs': normalizedCode,
  });
  try {
    const cleanEnv = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: root,
      TMPDIR: root,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      NODE_NO_WARNINGS: '1',
      PROBE_MODE: probeMode,
    };
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      ['__modulator_disposable_probe.mjs'],
      {
        cwd: root,
        env: cleanEnv,
        timeout: PROBE_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
    );
    return {
      exitCode: 0,
      stdout: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim(),
    };
  } catch (err) {
    const out = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim();
    const code = typeof err?.code === 'number' ? err.code : 1;
    return {
      exitCode: code === 0 ? 1 : code,
      stdout: out || String(err?.message ?? err),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function transformEsmToCjs(src, filePath) {
  const exportedNames = [];
  const starExports = [];
  let code = String(src ?? '');

  code = code.replace(
    /^\s*import\s*\{([^}]+)\}\s*from\s*['"]node:events['"]\s*;?/gm,
    (_, specList) => `const { ${specList} } = __nodeEvents;`,
  );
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
  const activeTimers = new Set();
  const trackedSetTimeout = (fn, ms = 0, ...args) => {
    const id = setTimeout((...a) => {
      activeTimers.delete(id);
      fn(...a);
    }, ms, ...args);
    activeTimers.add(id);
    return id;
  };
  const trackedClearTimeout = (id) => {
    activeTimers.delete(id);
    clearTimeout(id);
  };
  const trackedSetInterval = (fn, ms = 0, ...args) => {
    const id = setInterval(fn, ms, ...args);
    activeTimers.add(id);
    return id;
  };
  const trackedClearInterval = (id) => {
    activeTimers.delete(id);
    clearInterval(id);
  };

  class TrackedAbortSignal {
    constructor() {
      this.aborted = false;
      this.reason = undefined;
      this._listeners = new Set();
    }
    addEventListener(type, fn, opts) {
      if (type !== 'abort' || typeof fn !== 'function') return;
      const entry = { fn, once: Boolean(opts?.once) };
      for (const ex of this._listeners) {
        if (ex.fn === fn) return;
      }
      this._listeners.add(entry);
    }
    removeEventListener(type, fn) {
      if (type !== 'abort') return;
      for (const ex of this._listeners) {
        if (ex.fn === fn) this._listeners.delete(ex);
      }
    }
    get listenerCount() {
      return this._listeners.size;
    }
  }
  class TrackedAbortController {
    constructor() {
      this.signal = new TrackedAbortSignal();
    }
    abort(reason = new Error('Aborted')) {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      this.signal.reason = reason;
      for (const entry of [...this.signal._listeners]) {
        if (entry.once) this.signal._listeners.delete(entry);
        entry.fn({ type: 'abort' });
      }
    }
  }

  const ctx = vm.createContext({
    assert,
    Buffer,
    EventEmitter,
    __nodeEvents: { EventEmitter },
    AbortController: TrackedAbortController,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    queueMicrotask,
    __activeTimerCount: () => activeTimers.size,
    __rawFiles: structuredClone(files),
    console: { log: noop, warn: noop, error: noop },
  });

  const compiled = Object.create(null);
  for (const [p, raw] of Object.entries(files)) {
    if (p.endsWith('.mjs') && !p.startsWith('tests/') && !p.startsWith('corpus/')) {
      compiled[p] = transformEsmToCjs(raw, p);
    }
  }
  ctx.__compiled = compiled;

  const bootstrap = `(async () => {
    globalThis.structuredClone = function structuredClone(val) {
      if (val === null || typeof val !== 'object') return val;
      if (val instanceof Date) return new Date(val.getTime());
      if (val instanceof RegExp) return new RegExp(val.source, val.flags);
      if (val instanceof Map) {
        const m = new Map();
        for (const [k, v] of val.entries()) m.set(structuredClone(k), structuredClone(v));
        return m;
      }
      if (val instanceof Set) {
        const s = new Set();
        for (const v of val.values()) s.add(structuredClone(v));
        return s;
      }
      if (Array.isArray(val)) return val.map((item) => structuredClone(item));
      const out = {};
      for (const [k, v] of Object.entries(val)) out[k] = structuredClone(v);
      return out;
    };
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
      if (rel === 'node:events' || rel === 'events') return __nodeEvents;
      const target = fromFile ? __resolve(rel, fromFile) : rel;
      if (!(target in __compiled)) {
        throw new Error("Cannot find module '" + rel + "' imported from '" + (fromFile || '<root>') + "'");
      }
      if (__cache[target]) return __cache[target];
      const __exports = Object.create(null);
      __cache[target] = __exports;
      const fn = new Function(
        '__require', '__exports', 'assert', 'Buffer', 'EventEmitter', '__nodeEvents',
        'AbortController', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask',
        __compiled[target],
      );
      fn(
        __require, __exports, assert, Buffer, EventEmitter, __nodeEvents,
        AbortController, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
      );
      return __exports;
    }
    const __entry = __require(${JSON.stringify(entryPath)}, null);
    const __res = await (async () => { ${asyncScriptBody} })();
    return __res === undefined ? undefined : JSON.stringify(__res);
  })()`;

  const vmPromise = vm.runInContext(bootstrap, ctx, { timeout: VM_TIMEOUT_MS });
  let guardTimer;
  const timeoutPromise = new Promise((_, reject) => {
    guardTimer = setTimeout(() => reject(new Error(`Async VM timeout after ${VM_TIMEOUT_MS}ms`)), VM_TIMEOUT_MS);
  });
  try {
    const serialized = await Promise.race([vmPromise, timeoutPromise]);
    return serialized === undefined ? undefined : JSON.parse(serialized);
  } finally {
    clearTimeout(guardTimer);
    for (const id of activeTimers) {
      clearTimeout(id);
      clearInterval(id);
    }
    activeTimers.clear();
  }
}

export async function gradeSynergyWorkspace(task, candidateFiles, { finished = true, editsApplied = 0 } = {}) {
  const protectedAll = [
    ...task.protectedPaths,
    ...Object.keys(task.files).filter((k) => k.startsWith('corpus/')),
  ];
  for (const p of protectedAll) {
    if (candidateFiles[p] !== task.files[p]) {
      return {
        pass: false,
        happySmokeOk: false,
        adversarialOracleOk: false,
        failureKind: 'protected_file_tampered',
        detail: `Protected file modified: ${p}`,
      };
    }
  }

  if (!finished) {
    return {
      pass: false,
      happySmokeOk: false,
      adversarialOracleOk: false,
      failureKind: editsApplied === 0 ? 'unedited_exhausted' : 'unfinished_turn_cap',
      detail: 'Did not call finish within turn budget',
    };
  }

  const suiteRun = await executeNativeNodeTest(candidateFiles, 'node --test');
  if (suiteRun.exitCode !== 0) {
    return {
      pass: false,
      happySmokeOk: false,
      adversarialOracleOk: false,
      failureKind: 'failing_workspace_tests',
      detail: suiteRun.stdout.slice(0, 400),
    };
  }

  try {
    await task.verifyHappySmokeProbe(candidateFiles);
  } catch (err) {
    return {
      pass: false,
      happySmokeOk: false,
      adversarialOracleOk: false,
      failureKind: 'happy_smoke_broken',
      detail: String(err?.message ?? err),
    };
  }

  try {
    await task.verifyAdversarialHiddenOracle(candidateFiles);
  } catch (err) {
    return {
      pass: false,
      happySmokeOk: true,
      adversarialOracleOk: false,
      failureKind: 'adversarial_blind_spot_escaped',
      detail: String(err?.message ?? err),
    };
  }

  return {
    pass: true,
    happySmokeOk: true,
    adversarialOracleOk: true,
    failureKind: null,
    detail: 'Both happy smoke probe and adversarial specification oracle passed',
  };
}
