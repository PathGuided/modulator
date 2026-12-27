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

export function computeUnifiedGitDiff(baseFiles, currentFiles) {
  const chunks = [];
  const allPaths = [...new Set([...Object.keys(baseFiles), ...Object.keys(currentFiles)])].sort();
  for (const p of allPaths) {
    const a = baseFiles[p] ?? '';
    const b = currentFiles[p] ?? '';
    if (a === b) continue;
    chunks.push(`diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}`);
    const aLines = a ? a.replace(/\n$/, '').split('\n') : [];
    const bLines = b ? b.replace(/\n$/, '').split('\n') : [];
    chunks.push(`@@ -1,${aLines.length} +1,${bLines.length} @@`);
    for (const ln of aLines) chunks.push(`-${ln}`);
    for (const ln of bLines) chunks.push(`+${ln}`);
  }
  return chunks.join('\n');
}

export function computeGitStatusShort(baseFiles, currentFiles) {
  const lines = [];
  const allPaths = [...new Set([...Object.keys(baseFiles), ...Object.keys(currentFiles)])].sort();
  for (const p of allPaths) {
    const hasA = Object.hasOwn(baseFiles, p);
    const hasB = Object.hasOwn(currentFiles, p);
    if (hasA && hasB && baseFiles[p] !== currentFiles[p]) lines.push(` M ${p}`);
    else if (!hasA && hasB) lines.push(`?? ${p}`);
    else if (hasA && !hasB) lines.push(` D ${p}`);
  }
  return lines.join('\n');
}

export function runEsmWorkspaceScript(files, entryRelPath, { timeoutMs = 2000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bm2-ws-'));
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

export function runDisposableReviewerBash(files, command, { timeoutMs = 2500 } = {}) {
  const cmd = String(command ?? '').trim();
  if (!cmd) return { code: 1, output: '(empty command)' };
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bm2-rev-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync('/bin/zsh', ['-c', cmd], {
      cwd: dir,
      env: { PATH: process.env.PATH },
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      code: res.status ?? 1,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2600),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeReviewBuildTask(task, candidateFiles) {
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
    { ...candidateFiles, '__hidden_popper_audit__.mjs': task.hiddenIntegrationTest },
    '__hidden_popper_audit__.mjs'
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
