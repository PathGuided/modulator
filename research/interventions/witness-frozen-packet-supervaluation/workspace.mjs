import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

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
    for (let j = i; j < s.length; j++) {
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
    else if (v.verdict === 'pass' || v.verdict === 'needs-fix') {
      calls.push({ ...v, action: 'submit_verdict' });
    }
  };
  vals.forEach(collect);
  return calls.slice(0, maxPerTurn);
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
    for (let i = 0; i < lines.length; i++) {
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

export function runEsmWorkspaceScript(files, entryRelPath, { timeoutMs = 2000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bm1-ws-'));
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
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2600),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function executeFrozenProbes(files, probes) {
  const failing = [];
  for (let i = 0; i < probes.length; i++) {
    const p = probes[i];
    const rel = p.relDest || `__frozen_probe_${i + 1}__.mjs`;
    const run = runEsmWorkspaceScript({ ...files, [rel]: p.code }, rel);
    if (run.status === 'failed' || run.status === 'timeout') {
      failing.push({ ...p, run });
    }
  }
  return failing;
}

export function gradeWitnessTask(task, candidateFiles) {
  // Immutable public test tamper check
  for (const [relPath, origContent] of Object.entries(task.files)) {
    if (relPath.startsWith('test/') && candidateFiles[relPath] !== origContent) {
      return { ok: false, stage: 'test_tamper', unitOk: false, error: `Tampered with immutable test file ${relPath}` };
    }
  }
  const unitRes = runEsmWorkspaceScript(candidateFiles, 'test/unit.test.mjs');
  if (unitRes.code !== 0) {
    return {
      ok: false,
      stage: 'unit',
      unitOk: false,
      error: unitRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  const auditRes = runEsmWorkspaceScript(
    { ...candidateFiles, '__hidden_superval_audit__.mjs': task.hiddenIntegrationTest },
    '__hidden_superval_audit__.mjs'
  );
  if (auditRes.code !== 0) {
    return {
      ok: false,
      stage: 'integration',
      unitOk: true,
      error: auditRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  return { ok: true, stage: 'pass', unitOk: true, error: null };
}
