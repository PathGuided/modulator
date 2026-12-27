import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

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

const SUITE_RUNNER_CODE = `import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let passed = 0;
let failed = 0;
globalThis.runCase = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(\`✔ \${name}\`);
  } catch (err) {
    failed += 1;
    console.log(\`✖ \${name}\`);
    console.log(\`  \${err.name || 'Error'}: \${String(err.message || '').split('\\n')[0]}\`);
    if ('actual' in err) console.log(\`  actual: \${JSON.stringify(err.actual)}\`);
    if ('expected' in err) console.log(\`  expected: \${JSON.stringify(err.expected)}\`);
    const frames = String(err.stack || '').split('\\n').filter((l) => /^\\s+at\\s+/.test(l)).slice(0, 3);
    for (const f of frames) console.log(f);
  }
};

const suiteFiles = readdirSync('./tests').filter((f) => f.endsWith('.test.mjs')).sort();
for (const sf of suiteFiles) {
  console.log(\`# Suite tests/\${sf}\`);
  await import(pathToFileURL(join(process.cwd(), 'tests', sf)).href);
}
console.log(\`# Summary: pass=\${passed} fail=\${failed}\`);
process.exit(failed > 0 ? 1 : 0);
`;

export function runWorkspaceSuites(files, { timeoutMs = 2500 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bu2-suites-'));
  try {
    const allFiles = { ...files, '__suite_runner__.mjs': SUITE_RUNNER_CODE };
    for (const [rel, content] of Object.entries(allFiles)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, ['__suite_runner__.mjs'], {
      cwd: dir,
      env: {},
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      status: res.error?.code === 'ETIMEDOUT' ? 'timeout' : res.status === 0 ? 'passed' : 'failed',
      code: res.status ?? 1,
      rawOutput: `${res.stdout ?? ''}${res.stderr ?? ''}`.trimEnd(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function runEsmEntryScript(files, entryRelPath, { timeoutMs = 2000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bu2-audit-'));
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
      code: res.status ?? 1,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2600),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeSyndromeTask(task, candidateFiles) {
  for (const [relPath, origContent] of Object.entries(task.files)) {
    if (relPath.startsWith('tests/') && candidateFiles[relPath] !== origContent) {
      return { ok: false, stage: 'test_tamper', suitesOk: false, error: `Tampered with immutable test suite ${relPath}` };
    }
  }
  const suiteRes = runWorkspaceSuites(candidateFiles);
  if (suiteRes.code !== 0) {
    return {
      ok: false,
      stage: 'suites',
      suitesOk: false,
      error: suiteRes.rawOutput.split('\n').slice(-6).join(' | '),
    };
  }
  const auditRes = runEsmEntryScript(
    { ...candidateFiles, '__hidden_syndrome_audit__.mjs': task.hiddenIntegrationTest },
    '__hidden_syndrome_audit__.mjs'
  );
  if (auditRes.code !== 0) {
    return {
      ok: false,
      stage: 'integration',
      suitesOk: true,
      error: auditRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  return { ok: true, stage: 'pass', suitesOk: true, error: null };
}
