// Real Multi-Language (Go + Python) $0-LLM Discovered-Path Radar & Cert Fan-In Verifier (Study J).
//
// Proves zero JS/Node assumptions in our top $0 detectors:
// 1. `createMultiLangPathRadar`: natively parses Go (`go test ./cmd -run ...`, `go test ./...`,
//    `cmd/foo_test.go`, `deps/bar_test.go`) AND Python (`python3 -m unittest tests/test_cmd.py`,
//    `python3 -m unittest discover`, `pkg_cmd/*.py`, `pkg_deps/*.py`) packages, sibling symbols
//    (`func Name(`, `def name(`), and passing test scopes!
// 2. `analyzeMultiLangCertFanIn`: verifies Go (`func Test...`, `t.Errorf`/`t.Fatalf`) and
//    Python (`def test_...`, `self.assertEqual`/`assertRaises`) omnibus test fan-in & assertion
//    counting cleanly (tested in `check.mjs`).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build']);
const CODE_EXTS = new Set(['.go', '.py', '.mjs', '.js', '.ts', '.rs']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isTestFile(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|__tests__)\/|_(?:test)\.go$|^(?:.*\/)?test_[^/]+\.py$|\.(?:test|spec)\.[a-z]+$/i.test(p);
}

function listWorkspaceFiles(cwd) {
  const srcFiles = [];
  const testFiles = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        const rel = toPosix(relative(cwd, abs));
        if (isTestFile(rel)) testFiles.push(rel);
        else srcFiles.push(rel);
      }
    }
  };
  walk(cwd);
  return { srcFiles: srcFiles.sort(), testFiles: testFiles.sort() };
}

export function packageOfSrc(rel) {
  const p = toPosix(rel);
  const parts = p.split('/');
  if (parts.length >= 3 && /^(?:src|pkg|internal|lib)$/.test(parts[0])) return `${parts[0]}/${parts[1]}`;
  if (parts.length >= 2) return parts[0];
  return '.';
}

function extractSymbols(text) {
  const syms = new Set();
  const s = String(text ?? '');
  // Go: `func Name(` or `func (r *T) Name(`; Python: `def name(`; JS/TS: `function name(`
  for (const m of s.matchAll(/\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
    if (!/^Test|^Benchmark|^Example|^init$|^main$/.test(m[1])) syms.add(m[1].toLowerCase());
  }
  for (const m of s.matchAll(/\bdef\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
    if (!/^test_|^__/.test(m[1])) syms.add(m[1].toLowerCase());
  }
  for (const m of s.matchAll(/(?:export\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
    syms.add(m[1].toLowerCase());
  }
  return syms;
}

export function parseMultiLangTestScope(cmd, allPackages, testFiles) {
  const c = String(cmd ?? '').trim();
  const isGo = /\bgo\s+test\b/i.test(c);
  const isPy = /\b(?:python3?\s+-m\s+(?:unittest|pytest)|pytest)\b/i.test(c);
  if (!isGo && !isPy) return null;

  const hasFilter = /\s(?:-run|-k|-t|--filter)\b/.test(c);
  const explicitTargets = [];

  if (isGo) {
    if (/(?:^|\s)\.?\/?\.\.\.(?:$|\s)/.test(c) && !hasFilter) {
      return { cmd: c, isFullUnfiltered: true, hasFilter: false, explicitTargets: [] };
    }
    for (const pkg of allPackages) {
      const short = pkg.split('/').pop();
      if (new RegExp(`(?:^|\\s)\\.?/?${pkg}(?:$|/|\\s)`).test(c) || new RegExp(`(?:^|\\s)\\.?/?${short}(?:$|/|\\s)`).test(c)) {
        explicitTargets.push(pkg);
      }
    }
    return { cmd: c, isFullUnfiltered: false, hasFilter, explicitTargets: [...new Set(explicitTargets)] };
  }

  // Python unittest / pytest
  if (/\bdiscover\b/.test(c) && !hasFilter && !/tests\/test_/.test(c)) {
    return { cmd: c, isFullUnfiltered: true, hasFilter: false, explicitTargets: [] };
  }
  for (const tf of testFiles) {
    const mod = tf.replace(/\//g, '.').replace(/\.py$/, '');
    if (c.includes(tf) || c.includes(basename(tf)) || c.includes(mod)) {
      explicitTargets.push(tf);
    }
  }
  for (const pkg of allPackages) {
    const short = pkg.split('/').pop().replace(/^pkg_/, '');
    if (c.includes(pkg) || new RegExp(`test_${short}`).test(c)) {
      explicitTargets.push(pkg);
    }
  }
  const isFullUnfiltered = !hasFilter && explicitTargets.length === 0 && !/test_[A-Za-z0-9_]+/.test(c);
  return { cmd: c, isFullUnfiltered, hasFilter, explicitTargets: [...new Set(explicitTargets)] };
}

export function createMultiLangPathRadar({ cwd } = {}) {
  const { srcFiles, testFiles } = listWorkspaceFiles(cwd);
  const allPackages = [...new Set(srcFiles.map(packageOfSrc))].sort();

  const testsByPkg = new Map();
  for (const pkg of allPackages) testsByPkg.set(pkg, new Set());
  for (const tf of testFiles) {
    const dir = toPosix(dirname(tf));
    const body = readFileSync(join(cwd, tf), 'utf8');
    for (const pkg of allPackages) {
      const short = pkg.split('/').pop().replace(/^pkg_/, '');
      if (dir === pkg || body.includes(pkg) || basename(tf).includes(short)) {
        testsByPkg.get(pkg).add(tf);
      }
    }
  }

  const editedFiles = new Set();
  const editedPackages = new Set();
  const discoveredPackages = new Set();
  const verifiedPackages = new Set();
  const narrowCommandCounts = new Map();
  let fullSuiteRuns = 0;

  function normalizeTarget(rawPath) {
    if (!rawPath) return '';
    const abs = resolve(cwd, String(rawPath));
    const rel = toPosix(relative(cwd, abs));
    return rel.startsWith('..') ? toPosix(rawPath) : rel;
  }

  function onToolCall(event = {}) {
    const toolName = String(event.toolName ?? '').toLowerCase();
    const input = event.input && typeof event.input === 'object' ? event.input : {};
    const rel = normalizeTarget(input.path ?? input.file_path ?? input.file ?? '');
    if (rel && !isTestFile(rel) && allPackages.includes(packageOfSrc(rel))) {
      const pkg = packageOfSrc(rel);
      discoveredPackages.add(pkg);
      if (toolName === 'edit' || toolName === 'write') {
        editedFiles.add(rel);
        editedPackages.add(pkg);
      }
    }
    return undefined;
  }

  function onToolResult(event = {}) {
    const toolName = String(event.toolName ?? '').toLowerCase();
    if (toolName !== 'bash') return;
    const cmd = String(event.input?.command ?? '');
    const isError = Boolean(event.isError);
    const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
    const scope = parseMultiLangTestScope(cmd, allPackages, testFiles);
    if (!scope || exitCode !== 0 || isError) return;

    if (scope.isFullUnfiltered) {
      fullSuiteRuns += 1;
      for (const pkg of allPackages) verifiedPackages.add(pkg);
      return;
    }

    narrowCommandCounts.set(scope.cmd, (narrowCommandCounts.get(scope.cmd) ?? 0) + 1);
    for (const t of scope.explicitTargets) {
      if (allPackages.includes(t)) verifiedPackages.add(t);
      else {
        for (const [pkg, tset] of testsByPkg.entries()) {
          if (tset.has(t)) verifiedPackages.add(pkg);
        }
      }
    }
  }

  function computeUnverifiedGaps() {
    const editedSymbols = new Set();
    for (const ef of editedFiles) {
      const abs = join(cwd, ef);
      if (existsSync(abs)) {
        for (const s of extractSymbols(readFileSync(abs, 'utf8'))) editedSymbols.add(s);
      }
    }

    const siblingFilesByPkg = new Map();
    for (const sf of srcFiles) {
      if (editedFiles.has(sf)) continue;
      const pkg = packageOfSrc(sf);
      if (editedPackages.has(pkg)) continue;
      const syms = extractSymbols(readFileSync(join(cwd, sf), 'utf8'));
      let matched = false;
      for (const s of syms) {
        if (editedSymbols.has(s)) { matched = true; break; }
      }
      if (matched) {
        if (!siblingFilesByPkg.has(pkg)) siblingFilesByPkg.set(pkg, []);
        siblingFilesByPkg.get(pkg).push(sf);
      }
    }

    const unverifiedSiblings = [];
    for (const [pkg, files] of siblingFilesByPkg.entries()) {
      if (!verifiedPackages.has(pkg)) {
        unverifiedSiblings.push({
          pkg,
          files,
          tests: [...(testsByPkg.get(pkg) ?? [])].sort(),
        });
      }
    }

    return {
      editedFiles: [...editedFiles].sort(),
      verifiedPackages: [...verifiedPackages].sort(),
      narrowCommandCounts: Object.fromEntries(narrowCommandCounts.entries()),
      fullSuiteRuns,
      unverifiedSiblings,
    };
  }

  function formatUnverifiedScopeHold() {
    const g = computeUnverifiedGaps();
    if (g.unverifiedSiblings.length === 0) return null;
    const lines = [
      '[modulator: multilang-path-radar] Static path-vs-verification tracking found sibling package(s) defining matching symbol(s) with 0 test runs in this session:',
    ];
    const narrow = Object.entries(g.narrowCommandCounts);
    if (narrow.length > 0) {
      lines.push(`- Narrow test command(s) run so far: ${narrow.map(([c, n]) => `\`${c}\` (${n}x)`).join(', ')}`);
    }
    for (const t of g.unverifiedSiblings) {
      lines.push(`- Unverified sibling package \`${t.pkg}\`: ${t.files.map((x) => `\`${x}\``).join(', ')} — unrun tests: ${t.tests.map((x) => `\`${x}\``).join(', ')}`);
    }
    lines.push('Inspect the sibling package against `SPEC.md`, fix any matching defect, add regression test(s), and run the full repository test suite before finishing.');
    return lines.join('\n');
  }

  return { onToolCall, onToolResult, computeUnverifiedGaps, formatUnverifiedScopeHold };
}

// Multi-language certification fan-in check (Go + Python assertions) verified offline in check.mjs
const MULTI_ASSERT_RE = /\b(?:assert(?:\.\w+)?|self\.assert\w+|t\.(?:Error|Errorf|Fatal|Fatalf)|require\.\w+|expect)\s*\(/g;

export function analyzeMultiLangCertFanIn(claims, testFileText) {
  const byTest = new Map();
  for (const c of claims) {
    const k = `${c.test_file}::${c.test_name}`;
    if (!byTest.has(k)) byTest.set(k, { key: k, testName: c.test_name, reqs: [] });
    byTest.get(k).reqs.push(c.req_id);
  }
  const lines = String(testFileText).split(/\r?\n/);
  const flagged = [];
  for (const rec of byTest.values()) {
    const idx = lines.findIndex((l) => l.includes(rec.testName));
    const body = idx >= 0 ? lines.slice(idx, idx + 30).join('\n') : '';
    const asserts = (body.match(MULTI_ASSERT_RE) ?? []).length;
    if (rec.reqs.length >= 2 || asserts < rec.reqs.length) {
      flagged.push({ ...rec, fanIn: rec.reqs.length, asserts });
    }
  }
  return flagged;
}
