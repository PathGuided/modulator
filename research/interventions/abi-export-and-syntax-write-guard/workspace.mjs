import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Balanced JSON value scanner capable of extracting single JSON objects, arrays,
 * `{"actions":[...]}`, `{"calls":[...]}`, or multi-fenced JSON blocks without breaking
 * on prose prefixes or string literals containing braces.
 */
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
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bh1-ws-'));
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
      exitCode: res.status ?? 1,
      timedOut: Boolean(res.error && res.error.code === 'ETIMEDOUT'),
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2600),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeWorkspaceTask(task, candidateFiles) {
  const unitRes = runEsmWorkspaceScript(candidateFiles, 'test/unit.test.mjs');
  if (unitRes.exitCode !== 0) {
    return {
      ok: false,
      stage: 'unit',
      unitOk: false,
      error: unitRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  const withHidden = {
    ...candidateFiles,
    '__hidden_integration_audit__.mjs': task.hiddenIntegrationTest,
  };
  const hiddenRes = runEsmWorkspaceScript(withHidden, '__hidden_integration_audit__.mjs');
  if (hiddenRes.exitCode !== 0) {
    return {
      ok: false,
      stage: 'integration',
      unitOk: true,
      error: hiddenRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  return {
    ok: true,
    stage: 'pass',
    unitOk: true,
    error: null,
  };
}
