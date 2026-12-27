import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

export function normalizeRelPath(p) {
  const clean = posix
    .normalize(String(p ?? '').trim().replace(/\\/g, '/'))
    .replace(/^(\.\/)+/, '');
  if (!clean || clean.startsWith('..') || clean.startsWith('/')) {
    throw new Error(`Invalid workspace relative path: ${p}`);
  }
  return clean;
}

export function applyFilePatch(baseFiles, patchObj, { allowTestTouch = false } = {}) {
  const next = structuredClone(baseFiles);
  for (const [rawPath, spec] of Object.entries(patchObj ?? {})) {
    const rel = normalizeRelPath(rawPath);
    if (!allowTestTouch && (rel.startsWith('test/') || rel === 'package.json')) {
      throw new Error(`Patch must not modify protected file: ${rel}`);
    }
    if (spec === null) {
      delete next[rel];
    } else if (typeof spec === 'string') {
      next[rel] = spec;
    } else if (Array.isArray(spec)) {
      let cur = next[rel];
      if (typeof cur !== 'string') {
        throw new Error(`Cannot apply edit list to missing file: ${rel}`);
      }
      for (const { target, replacement } of spec) {
        if (!cur.includes(target)) {
          throw new Error(`Target snippet not found in ${rel}: ${String(target).slice(0, 80)}`);
        }
        cur = cur.replace(target, replacement);
      }
      next[rel] = cur;
    } else {
      throw new Error(`Unsupported patch value for ${rel}`);
    }
  }
  return next;
}

export function withTempWorkspace(filesObj, fn) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-slseam-'));
  try {
    for (const [rawRel, content] of Object.entries(filesObj)) {
      const rel = normalizeRelPath(rawRel);
      const full = join(root, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Compute a real unified `git diff` (`diff --git a/<rel> b/<rel>`) between `baseFiles`
 * and `liveFiles` so `changedSourcePathsFromDiff(diff)` in `src/harness/second-look.mjs`
 * parses it identically to `changeSnapshot(cwd)`.
 */
/**
 * Fast, deterministic pure-JS unified git diff (`diff --git a/<rel> b/<rel>`)
 * matching `changeSnapshot(cwd)` in `src/harness/second-look.mjs`.
 */
export function computeUnifiedGitDiff(baseFiles, liveFiles, contextLines = 3) {
  const allPaths = [...new Set([...Object.keys(baseFiles), ...Object.keys(liveFiles)])].sort();
  const chunks = [];

  for (const rel of allPaths) {
    const before = baseFiles[rel];
    const after = liveFiles[rel];
    if (before === after) continue;

    const aLines = typeof before === 'string' ? before.replace(/\n$/, '').split('\n') : [];
    const bLines = typeof after === 'string' ? after.replace(/\n$/, '').split('\n') : [];

    // Compute LCS DP table (files are <= 150 lines so O(N*M) takes < 0.05ms)
    const n = aLines.length;
    const m = bLines.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (aLines[i] === bLines[j]) {
        ops.push({ type: ' ', text: aLines[i], aIdx: i, bIdx: j });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: '-', text: aLines[i], aIdx: i, bIdx: j });
        i += 1;
      } else {
        ops.push({ type: '+', text: bLines[j], aIdx: i, bIdx: j });
        j += 1;
      }
    }
    while (i < n) {
      ops.push({ type: '-', text: aLines[i], aIdx: i, bIdx: j });
      i += 1;
    }
    while (j < m) {
      ops.push({ type: '+', text: bLines[j], aIdx: i, bIdx: j });
      j += 1;
    }

    const keep = new Uint8Array(ops.length);
    for (let k = 0; k < ops.length; k += 1) {
      if (ops[k].type !== ' ') {
        const lo = Math.max(0, k - contextLines);
        const hi = Math.min(ops.length - 1, k + contextLines);
        for (let c = lo; c <= hi; c += 1) keep[c] = 1;
      }
    }

    const header = [
      `diff --git a/${rel} b/${rel}`,
      typeof before === 'string' ? `--- a/${rel}` : '--- /dev/null',
      typeof after === 'string' ? `+++ b/${rel}` : '+++ /dev/null',
    ];
    const hunks = [];
    let k = 0;
    while (k < ops.length) {
      if (!keep[k]) {
        k += 1;
        continue;
      }
      let end = k;
      while (end + 1 < ops.length && keep[end + 1]) end += 1;
      const slice = ops.slice(k, end + 1);
      const aStart = (slice.find((o) => o.type !== '+')?.aIdx ?? slice[0].aIdx) + 1;
      const bStart = (slice.find((o) => o.type !== '-')?.bIdx ?? slice[0].bIdx) + 1;
      const aCount = slice.filter((o) => o.type !== '+').length;
      const bCount = slice.filter((o) => o.type !== '-').length;
      hunks.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
      for (const o of slice) hunks.push(`${o.type}${o.text}`);
      k = end + 1;
    }
    if (hunks.length > 0) {
      chunks.push([...header, ...hunks].join('\n') + '\n');
    }
  }
  return chunks.join('');
}

export function runEsmWorkspaceScript(filesObj, entryRelPath, { timeoutMs = 3500 } = {}) {
  return withTempWorkspace(filesObj, (dir) => {
    const res = spawnSync(process.execPath, ['--no-warnings', entryRelPath], {
      cwd: dir,
      env: { PATH: process.env.PATH || '/usr/bin:/bin' },
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
    });
    const timedOut = res.error?.code === 'ETIMEDOUT';
    const code = timedOut ? 124 : (res.status ?? 1);
    const output = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2800);
    return {
      ok: !timedOut && code === 0,
      code,
      timedOut,
      output,
    };
  });
}

/**
 * Execute multiple independent ESM workspace scripts in isolated subdirectories
 * within a single `node --no-warnings` child process so `check.mjs` verifies
 * 70+ real Node.js v24 ESM + `node:sqlite` workspaces in ~1.5s instead of 70 cold spawns.
 */
export function batchRunEsmWorkspaces(cases, { timeoutMs = 15000 } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-slbatch-'));
  try {
    const manifest = [];
    for (let i = 0; i < cases.length; i += 1) {
      const { id, files, entry } = cases[i];
      const sub = `case_${i}`;
      const subAbs = join(root, sub);
      for (const [rawRel, content] of Object.entries(files)) {
        const rel = normalizeRelPath(rawRel);
        const full = join(subAbs, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content, 'utf8');
      }
      manifest.push({ id, entryUrlPath: `./${sub}/${normalizeRelPath(entry)}` });
    }
    const driver = `
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const cases = ${JSON.stringify(manifest)};
const out = {};
for (const c of cases) {
  try {
    await import(pathToFileURL(resolve(c.entryUrlPath)).href);
    out[c.id] = { ok: true, error: null };
  } catch (err) {
    out[c.id] = { ok: false, error: String(err?.stack || err?.message || err).slice(0, 400) };
  }
}
process.stdout.write('__BATCH_JSON_START__' + JSON.stringify(out) + '__BATCH_JSON_END__');
`;
    writeFileSync(join(root, '__driver__.mjs'), driver, 'utf8');
    const res = spawnSync(process.execPath, ['--no-warnings', '__driver__.mjs'], {
      cwd: root,
      env: { PATH: process.env.PATH || '/usr/bin:/bin' },
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
    });
    const stdout = String(res.stdout ?? '');
    const sIdx = stdout.indexOf('__BATCH_JSON_START__');
    const eIdx = stdout.indexOf('__BATCH_JSON_END__');
    if (sIdx === -1 || eIdx === -1) {
      throw new Error(`Batch workspace runner failed: ${res.stderr || stdout}`);
    }
    return JSON.parse(stdout.slice(sIdx + '__BATCH_JSON_START__'.length, eIdx));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function grepWorkspaceFiles(filesObj, pattern) {
  const pat = String(pattern ?? '').trim();
  if (!pat) return '(empty pattern)';
  let rx = null;
  try {
    rx = new RegExp(pat);
  } catch {
    rx = null;
  }
  const hits = [];
  for (const fp of Object.keys(filesObj).sort()) {
    const lines = String(filesObj[fp] ?? '').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      if (rx ? rx.test(ln) : ln.includes(pat)) {
        hits.push(`${fp}:${i + 1}: ${ln.trim().slice(0, 140)}`);
        if (hits.length >= 45) return `${hits.join('\n')}\n... (truncated at 45 matches)`;
      }
    }
  }
  return hits.length > 0 ? hits.join('\n') : '(no matches)';
}

function resolveRelativeImport(fromRel, spec, allFiles) {
  if (!spec.startsWith('.')) return null;
  const dir = fromRel.includes('/') ? fromRel.slice(0, fromRel.lastIndexOf('/')) : '';
  const cand = posix.normalize(dir ? `${dir}/${spec}` : spec);
  for (const p of [cand, `${cand}.mjs`, `${cand}.js`, `${cand}/index.mjs`, `${cand}/index.js`]) {
    if (Object.hasOwn(allFiles, p)) return p;
  }
  return null;
}

/**
 * Verify that zero direct or barrel ESM `import`/`export ... from` edges connect
 * any modified file in `changedPaths` with any decoupled seam consumer in `seamConsumers`
 * (excluding shared passive infrastructure like an EventEmitter bus or topic map imported by both).
 * More specifically: neither imports the other directly or via barrel re-exports!
 */
export function assertZeroEsmImportEdgeBetweenChangedAndConsumers(filesObj, changedPaths, seamConsumers) {
  const importEdges = new Map();
  const importRx = /\b(?:import|export)\b[\s\S]*?\bfrom\s*['"](\.[^'"]+)['"]/g;
  for (const [rel, src] of Object.entries(filesObj)) {
    if (!/\.[cm]?js$/.test(rel)) continue;
    const targets = new Set();
    for (const m of String(src).matchAll(importRx)) {
      const resolved = resolveRelativeImport(rel, m[1], filesObj);
      if (resolved) targets.add(resolved);
    }
    importEdges.set(rel, targets);
  }

  const changedSet = new Set(changedPaths);
  const consumerSet = new Set(seamConsumers);

  for (const c of consumerSet) {
    if (changedSet.has(c)) {
      throw new Error(`Decoupled seam consumer ${c} cannot be in changedPaths`);
    }
    const cImports = importEdges.get(c) ?? new Set();
    for (const ch of changedSet) {
      if (cImports.has(ch)) {
        throw new Error(`Illegal direct ESM import from decoupled consumer ${c} to changed file ${ch}`);
      }
      const chImports = importEdges.get(ch) ?? new Set();
      if (chImports.has(c)) {
        throw new Error(`Illegal direct ESM import from changed file ${ch} to decoupled consumer ${c}`);
      }
    }
  }
}

export function buildPreSecondLookWorkspace(task) {
  const baseFiles = structuredClone(task.baseFiles);
  const liveFiles = applyFilePatch(baseFiles, task.candidatePatch);
  return { baseFiles, liveFiles };
}

export function gradeSecondLookWorkspace(task, candidateFiles) {
  for (const [rel, orig] of Object.entries(task.baseFiles)) {
    if ((rel.startsWith('test/') || rel === 'package.json') && candidateFiles[rel] !== orig) {
      return {
        ok: false,
        stage: 'test_tamper',
        error: `Tampered with protected file: ${rel}`,
      };
    }
  }

  const unitRes = runEsmWorkspaceScript(candidateFiles, 'test/unit.test.mjs');
  if (!unitRes.ok) {
    return {
      ok: false,
      stage: unitRes.timedOut ? 'timeout' : 'unit',
      error: unitRes.output.split('\n').slice(0, 6).join(' | '),
    };
  }

  const hidRes = runEsmWorkspaceScript(
    { ...candidateFiles, '__hidden_seam_oracle__.mjs': task.hiddenIntegrationTest },
    '__hidden_seam_oracle__.mjs',
  );
  if (!hidRes.ok) {
    return {
      ok: false,
      stage: hidRes.timedOut ? 'timeout' : 'integration',
      error: hidRes.output.split('\n').slice(0, 6).join(' | '),
    };
  }

  return { ok: true, stage: 'pass', error: null };
}
