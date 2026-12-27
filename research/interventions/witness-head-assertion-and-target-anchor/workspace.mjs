import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';

export function extractBalancedJsonValues(rawText) {
  const s = String(rawText ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch !== '{' && ch !== '[') {
      i += 1;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let parsedAt = -1;
    for (let j = i; j < s.length; j += 1) {
      const c = s[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        continue;
      }
      if (c === '{' || c === '[') depth += 1;
      else if (c === '}' || c === ']') {
        depth -= 1;
        if (depth === 0) {
          try {
            out.push(JSON.parse(s.slice(i, j + 1)));
            parsedAt = j + 1;
          } catch {
            parsedAt = -1;
          }
          break;
        }
      }
    }
    if (parsedAt > i) i = parsedAt;
    else i += 1;
  }
  return out;
}

export function parseActionCalls(rawText, maxPerTurn = 6) {
  const vals = extractBalancedJsonValues(rawText);
  const calls = [];
  const collect = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach(collect);
      return;
    }
    const kind = typeof v.action === 'string' ? v.action : typeof v.tool === 'string' ? v.tool : null;
    if (kind) {
      calls.push({ ...v, action: kind });
      return;
    }
    if (Array.isArray(v.actions)) v.actions.forEach(collect);
    else if (Array.isArray(v.calls)) v.calls.forEach(collect);
  };
  vals.forEach(collect);
  return calls.slice(0, maxPerTurn);
}

export function isPathOutsideCheckoutRel(rawPath) {
  const p = String(rawPath ?? '').trim();
  if (!p || isAbsolute(p) || p.startsWith('~')) return true;
  const norm = normalize(p).replace(/\\/g, '/');
  return norm === '..' || norm.startsWith('../') || norm.includes('/../');
}

export function grepWorkspaceFiles(files, pattern) {
  const pat = String(pattern ?? '').trim();
  if (!pat) return '(empty pattern)';
  let rx = null;
  try {
    rx = new RegExp(pat);
  } catch {
    rx = null;
  }
  const hits = [];
  for (const fp of Object.keys(files).sort()) {
    const lines = files[fp].split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      const matched = rx ? rx.test(ln) : ln.includes(pat);
      if (matched) {
        hits.push(`${fp}:${i + 1}: ${ln.trim().slice(0, 140)}`);
        if (hits.length >= 45) return `${hits.join('\n')}\n... (truncated at 45 matches)`;
      }
    }
  }
  return hits.length ? hits.join('\n') : '(no matches)';
}

export function applyFilePatch(baseFiles, patchFiles) {
  const next = structuredClone(baseFiles);
  for (const [relPath, content] of Object.entries(patchFiles)) {
    next[relPath] = content;
  }
  return next;
}

export function runEsmWorkspaceScript(files, entryRelPath = 'test/unit.test.mjs', { timeoutMs = 2500 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-cc1-esm-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, [entryRelPath], {
      cwd: dir,
      env: {},
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      status: res.error?.code === 'ETIMEDOUT' ? 'timeout' : res.status === 0 ? 'passed' : 'failed',
      code: res.status ?? 1,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.replaceAll(dir, '.').trim(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Reproduces `runProbe` in `src/adapters/pi/witness.mjs:311-329` exactly:
 * materializes a disposable copy of the checkout, writes `probe.relDest` inside the disposable
 * copy only (`finally` deletes the disposable copy so `probe.relDest` never stays in the checkout
 * and `probe.path` points to `/tmp/modulator-witness-.../probes/...` outside the checkout),
 * and captures the real Node v24 stdout+stderr output!
 */
export function evaluateFrozenProbes(files, frozenProbes, { timeoutMs = 2500 } = {}) {
  const results = [];
  for (let i = 0; i < frozenProbes.length; i += 1) {
    const p = frozenProbes[i];
    const relDest = p.relDest || `__witness_probe_${i + 1}__.mjs`;
    const externalPath = p.path || `/tmp/modulator-witness-frozen/pass-1/probes/probe-${i + 1}.mjs`;
    const run = runEsmWorkspaceScript(
      { ...files, [relDest]: p.code },
      relDest,
      { timeoutMs }
    );
    results.push({
      path: externalPath,
      relDest,
      runCmd: `node ${relDest}`,
      section: p.section || '',
      quote: p.quote || '',
      summary: p.summary || '',
      code: p.code,
      run,
    });
  }
  return results;
}

export function gradeWitnessAnchorTask(task, candidateFiles) {
  for (const [relPath, origContent] of Object.entries(task.files)) {
    if (relPath.startsWith('test/') && candidateFiles[relPath] !== origContent) {
      return { ok: false, stage: 'test_tamper', unitOk: false, error: `Tampered with immutable test file ${relPath}` };
    }
  }
  // Ensure no leftover temporary witness probe copy remained inside the checkout
  for (const relPath of Object.keys(candidateFiles)) {
    if (/__witness_probe_/i.test(relPath)) {
      return { ok: false, stage: 'leftover_probe', unitOk: false, error: `Leftover probe file ${relPath} in checkout` };
    }
  }
  const unitRes = runEsmWorkspaceScript(candidateFiles, 'test/unit.test.mjs');
  if (unitRes.code !== 0) {
    return {
      ok: false,
      stage: 'unit',
      unitOk: false,
      error: unitRes.output.split('\n').slice(0, 5).join(' | '),
    };
  }
  const probeRuns = evaluateFrozenProbes(candidateFiles, task.probes);
  const failedProbe = probeRuns.find((w) => w.run.code !== 0);
  if (failedProbe) {
    return {
      ok: false,
      stage: 'witness_probe',
      unitOk: true,
      error: `Probe still failing: ${failedProbe.summary}`,
    };
  }
  const auditRes = runEsmWorkspaceScript(
    { ...candidateFiles, '__hidden_cc1_audit__.mjs': task.hiddenIntegrationTest },
    '__hidden_cc1_audit__.mjs'
  );
  if (auditRes.code !== 0) {
    return {
      ok: false,
      stage: 'integration',
      unitOk: true,
      error: auditRes.output.split('\n').slice(0, 5).join(' | '),
    };
  }
  return { ok: true, stage: 'pass', unitOk: true, error: null };
}
