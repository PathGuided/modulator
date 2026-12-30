// Language-Agnostic $0-LLM Discovered-Path vs Verified-Scope Verification Radar (Study E).
//
// Directly addresses Finding #3 (OPA turn 148: agent discovered `deps/` containing a sibling
// defect, then ran `go test ./cmd -run 'TestBuild|TestCheck'` 4x, excluding `deps` every time).
//
// Mechanism ($0 LLM, zero V8 / Node-loader hooks):
// 1. Maps workspace implementation packages (`src/<pkg>/`) to their on-disk test files across
//    JS/TS, Go, Python, Rust, Ruby, Elixir.
// 2. Watches `tool_call` / `tool_result` to track:
//    - `editedFiles` & `editedPackages` (from edit/write),
//    - `discoveredPackages` (from read/ls/grep/bash output referencing `src/<pkg>/`),
//    - `siblingPackages` ($0 static sweep: any other `src/<pkg>/` file sharing an edited file's
//      basename stem or exported symbol name!),
//    - `verifiedPackages` & `narrowCommandCounts` (from passing bash test commands).
// 3. Never restricts test executions. At finish (`agent_before_settle`, max 1 hold), if any
//    discovered or sibling package in `(discovered ∪ sibling) \ verified` has 0 test executions,
//    holds once naming the exact repeated narrow command, the unverified sibling file(s), and
//    their unrun test file(s).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.venv', 'venv']);
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.rb', '.ex', '.exs', '.java']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isTestFile(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p);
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

function packageOfSrc(rel) {
  const parts = toPosix(rel).split('/');
  if (parts.length >= 3 && /^(?:src|pkg|internal|lib|app)$/.test(parts[0])) {
    return `${parts[0]}/${parts[1]}`;
  }
  if (parts.length >= 2) return parts[0];
  return '.';
}

function fileStem(rel) {
  return basename(toPosix(rel))
    .replace(/\.(?:test|spec)\.[a-z]+$/i, '')
    .replace(/_test\.[a-z]+$/i, '')
    .replace(/\.[a-z]+$/i, '')
    .toLowerCase();
}

function extractExportedSymbols(text) {
  const syms = new Set();
  for (const m of String(text ?? '').matchAll(/(?:(?:export\s+)?(?:async\s+)?function|def|func|pub\s+fn)\s+([A-Za-z_][A-Za-z0-9_]{3,})/g)) {
    syms.add(m[1]);
  }
  return syms;
}

/**
 * Parse a shell test command to determine whether it ran the full suite or a narrow package/file scope.
 */
export function parseTestCommandScope(cmd, allPackages, testFiles) {
  const c = String(cmd ?? '').trim();
  const isTestCmd = /\b(?:node\s+--test|go\s+test|pytest|python3?\s+-m\s+(?:pytest|unittest)|cargo\s+test|npm\s+test|pnpm\s+test|vitest|jest|mix\s+test)\b/i.test(c);
  if (!isTestCmd) return null;

  const hasFilter = /\s(?:-run|--test-name-pattern|-t|-k|--grep|--filter)\b/.test(c);
  // Check explicit test file or package path arguments
  const explicitTargets = [];
  for (const tf of testFiles) {
    if (c.includes(tf) || c.includes(basename(tf))) explicitTargets.push(tf);
  }
  for (const pkg of allPackages) {
    const shortPkg = pkg.split('/').pop();
    if (c.includes(pkg) || new RegExp(`(?:^|[\\s/])\\.?/?${shortPkg}(?:$|[\\s/])`).test(c)) {
      explicitTargets.push(pkg);
    }
  }

  const isFullUnfiltered = !hasFilter && explicitTargets.length === 0 && !/\b(?:test|tests)\/[A-Za-z0-9_./-]+/.test(c);
  return {
    cmd: c,
    isFullUnfiltered,
    hasFilter,
    explicitTargets: [...new Set(explicitTargets)],
  };
}

/**
 * Create a `$0` Discovered-Path vs Verified-Scope Radar for a build session.
 */
export function createDiscoveredPathRadar({ cwd } = {}) {
  const { srcFiles, testFiles } = listWorkspaceFiles(cwd);
  const allPackages = [...new Set(srcFiles.map(packageOfSrc))].sort();

  // Map each package -> its test files (by import reference or matching package name)
  const testsByPkg = new Map();
  for (const pkg of allPackages) testsByPkg.set(pkg, new Set());
  for (const tf of testFiles) {
    const body = readFileSync(join(cwd, tf), 'utf8');
    const stem = fileStem(tf);
    for (const pkg of allPackages) {
      const shortPkg = pkg.split('/').pop().toLowerCase();
      if (body.includes(pkg) || body.includes(`/${shortPkg}/`) || stem === shortPkg) {
        testsByPkg.get(pkg).add(tf);
      }
    }
  }

  const editedFiles = new Set();
  const editedPackages = new Set();
  const discoveredPackages = new Set();
  const verifiedPackages = new Set();
  const narrowCommandCounts = new Map();
  let totalTestRuns = 0;
  let fullSuiteRuns = 0;

  function normalizeTarget(rawPath) {
    if (!rawPath) return '';
    const abs = resolve(cwd, String(rawPath));
    const rel = toPosix(relative(cwd, abs));
    return rel.startsWith('..') ? toPosix(rawPath) : rel;
  }

  function recordDiscoveredFromText(text) {
    const s = String(text ?? '');
    for (const pkg of allPackages) {
      if (s.includes(pkg)) discoveredPackages.add(pkg);
    }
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
    const input = event.input && typeof event.input === 'object' ? event.input : {};
    const text = Array.isArray(event.content)
      ? event.content.map((b) => b?.text ?? '').join('\n')
      : String(event.content ?? '');

    if (toolName === 'read' || toolName === 'ls' || toolName === 'bash') {
      recordDiscoveredFromText(text);
    }

    if (toolName !== 'bash') return;
    const cmd = String(input.command ?? '');
    const isError = Boolean(event.isError);
    const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
    const scope = parseTestCommandScope(cmd, allPackages, testFiles);
    if (!scope) return;

    totalTestRuns += 1;
    if (exitCode !== 0 || isError) return; // Only passing runs count as verified

    if (scope.isFullUnfiltered) {
      fullSuiteRuns += 1;
      for (const pkg of allPackages) verifiedPackages.add(pkg);
      return;
    }

    narrowCommandCounts.set(scope.cmd, (narrowCommandCounts.get(scope.cmd) ?? 0) + 1);
    for (const t of scope.explicitTargets) {
      if (allPackages.includes(t)) {
        verifiedPackages.add(t);
      } else {
        for (const [pkg, tset] of testsByPkg.entries()) {
          if (tset.has(t)) verifiedPackages.add(pkg);
        }
      }
    }
  }

  /**
   * Find unverified sibling files/packages matching an edited file's stem or exported symbols.
   */
  function computeUnverifiedGaps() {
    const editedStems = new Set([...editedFiles].map(fileStem));
    const editedSymbols = new Set();
    for (const ef of editedFiles) {
      const abs = join(cwd, ef);
      if (existsSync(abs)) {
        for (const sym of extractExportedSymbols(readFileSync(abs, 'utf8'))) {
          editedSymbols.add(sym);
        }
      }
    }

    const siblingFilesByPkg = new Map();
    for (const sf of srcFiles) {
      if (editedFiles.has(sf)) continue;
      const pkg = packageOfSrc(sf);
      if (editedPackages.has(pkg)) continue;
      const stemMatch = editedStems.has(fileStem(sf));
      let symMatch = false;
      if (!stemMatch && editedSymbols.size > 0) {
        const syms = extractExportedSymbols(readFileSync(join(cwd, sf), 'utf8'));
        for (const s of syms) {
          if (editedSymbols.has(s)) { symMatch = true; break; }
        }
      }
      if (stemMatch || symMatch) {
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
          wasDiscovered: discoveredPackages.has(pkg),
        });
      }
    }
    // Also flag any edited package that has 0 verified test runs
    for (const pkg of editedPackages) {
      if (!verifiedPackages.has(pkg) && (testsByPkg.get(pkg)?.size ?? 0) > 0 && !siblingFilesByPkg.has(pkg)) {
        unverifiedSiblings.push({
          pkg,
          files: [...editedFiles].filter((f) => packageOfSrc(f) === pkg),
          tests: [...(testsByPkg.get(pkg) ?? [])].sort(),
          wasDiscovered: true,
        });
      }
    }

    const unverifiedDiscovered = [...discoveredPackages]
      .filter((pkg) => !verifiedPackages.has(pkg) && (testsByPkg.get(pkg)?.size ?? 0) > 0 && !siblingFilesByPkg.has(pkg))
      .map((pkg) => ({
        pkg,
        files: srcFiles.filter((f) => packageOfSrc(f) === pkg),
        tests: [...(testsByPkg.get(pkg) ?? [])].sort(),
        wasDiscovered: true,
      }));

    return {
      editedFiles: [...editedFiles].sort(),
      editedPackages: [...editedPackages].sort(),
      discoveredPackages: [...discoveredPackages].sort(),
      verifiedPackages: [...verifiedPackages].sort(),
      narrowCommandCounts: Object.fromEntries(narrowCommandCounts.entries()),
      totalTestRuns,
      fullSuiteRuns,
      unverifiedSiblings,
      unverifiedDiscovered,
    };
  }

  function formatUnverifiedScopeHold() {
    const g = computeUnverifiedGaps();
    const targets = g.unverifiedSiblings.length > 0 ? g.unverifiedSiblings : g.unverifiedDiscovered;
    if (targets.length === 0) return null;

    const lines = [
      '[modulator: discovered-path-verification-radar] Before concluding, static path-vs-verification tracking found relevant sibling/discovered implementation path(s) with 0 test executions in this session:',
    ];
    const narrowEntries = Object.entries(g.narrowCommandCounts);
    if (narrowEntries.length > 0) {
      lines.push(
        `- Narrow test command(s) executed so far: ${narrowEntries.map(([c, n]) => `\`${c}\` (${n}x)`).join(', ')}`,
      );
    }
    for (const t of targets) {
      const testHint = t.tests.length > 0 ? ` — unrun tests: ${t.tests.map((x) => `\`${x}\``).join(', ')}` : '';
      lines.push(`- Unverified sibling package \`${t.pkg}\`: ${t.files.map((x) => `\`${x}\``).join(', ')}${testHint}`);
    }
    lines.push(
      'Inspect the unverified sibling file(s) above against `SPEC.md` to confirm whether they share the same defect; fix any matching issue, add/update tests for that package, and run tests covering ALL affected packages before finishing.',
    );
    return lines.join('\n');
  }

  return { onToolCall, onToolResult, computeUnverifiedGaps, formatUnverifiedScopeHold };
}
