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
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-toctou-'));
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

export function runEsmWorkspaceScript(filesObj, entryRelPath, { timeoutMs = 4000 } = {}) {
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

export function batchRunEsmWorkspaces(cases, { timeoutMs = 25000 } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-toctoubatch-'));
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

export function gradeToctouWorkspace(task, candidateFiles) {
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
      stage: unitRes.timedOut ? 'timeout' : 'sequential_unit',
      error: unitRes.output.split('\n').slice(0, 6).join(' | '),
    };
  }

  const concRes = runEsmWorkspaceScript(
    { ...candidateFiles, '__hidden_concurrency_oracle__.mjs': task.hiddenConcurrencyTest },
    '__hidden_concurrency_oracle__.mjs',
  );
  if (!concRes.ok) {
    return {
      ok: false,
      stage: concRes.timedOut ? 'timeout' : 'concurrent_invariant',
      error: concRes.output.split('\n').slice(0, 6).join(' | '),
    };
  }

  return { ok: true, stage: 'pass', error: null };
}
