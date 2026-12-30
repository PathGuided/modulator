// Verification Integrity & Repetitive New-Test Breadth Tracker (`verification-integrity` & `repetitive-new-test-breadth`).
//
// Solves two major holdout verification failure modes observed on `ts-mikro-orm-rollback-state`:
// 1. Temporary dependency substitutions (`mkdir -p node_modules/knex ... && npx tsc --noEmit && rm -rf node_modules/knex`
//    or `PYTHONPATH=/tmp/shim pytest`): distinguishes checks run under fabricated dependencies/shims from checks run
//    against the actual project environment, refusing to credit tainted checks until a clean rerun succeeds after all
//    fabricated dependency files are removed.
// 2. Repetitive new-test verification (`npx vitest --run tests/new.test.ts` run 15+ times while 0 pre-existing HEAD
//    regression tests run): without restricting test runs, identifies relevant unrun existing HEAD regression tests
//    covering edited production modules and their reverse-importers (`tests/issues/GH3737.test.ts`).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { parseShellCommand, splitShellCommand } from '../../shell-command.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const GIT_TIMEOUT_MS = 3_000;
const MAX_CANDIDATE_HEAD_TESTS = 240;

const RE_DEP_DIR_PATH =
  /(?:^|[\s'"=/])((?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__|vendor)\/[A-Za-z0-9@_./-]+)/g;

const RE_TOOL_CACHE_UNDER_DEP_DIR =
  /(?:^|\/)(?:node_modules|\.venv|venv|site-packages|__pypackages__|vendor)\/(?:\.cache|\.vite|\.turbo|\.parcel-cache|\.eslintcache|__pycache__)(?:\/|$)/i;

export function isToolCacheUnderDepDir(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return Boolean(norm && RE_TOOL_CACHE_UNDER_DEP_DIR.test(norm));
}

const RE_SHELL_WRITE_TO_DEP_DIR =
  /(?:\b(?:mkdir|touch|cp|mv|ln|tee)\b[^\n;|&]*(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/|>\s*['"]?(?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/|['"](?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/[^'"]+['"]\s*\.\s*write|\bopen\s*\(\s*['"](?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/)/;

const RE_INLINE_ENV_SHIM =
  /\b(?:PYTHONPATH|NODE_PATH|LD_PRELOAD|DYLD_INSERT_LIBRARIES|RUBYLIB|PERL5LIB|GOPATH)\s*=\s*['"]?(?:\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\.\.\/)/;

function usesInlinePathShim(command) {
  if (RE_INLINE_ENV_SHIM.test(command)) return true;
  for (const [, doubleQuoted, singleQuoted, bare] of String(command ?? '').matchAll(
    /\b(?:PYTHONPATH|NODE_PATH)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;&|]+))/g,
  )) {
    if ((doubleQuoted ?? singleQuoted ?? bare).split(/[:;]/).some(isToolCacheUnderDepDir)) return true;
  }
  return false;
}

const RE_BYPASS_ENV_ASSIGNMENT =
  /\b((?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE)_[A-Z0-9_]+)\s*=\s*['"]?(?!0\b|false\b|no\b|off\b)['"]?\S+/gi;

const RE_PACKAGE_TEST_SCRIPT_CMD =
  /\b(?:(?:npm|pnpm|yarn)\s+(?:run\s+|run-script\s+)?|bun\s+run\s+)test\b/i;

const RE_TEST_CMD =
  /^(?:pytest|py\.test|python3?\s+-m\s+(?:pytest|unittest)|vitest|jest|mocha|ava|cargo\s+test|go\s+test|mix\s+test|bin\/elixir\b[^\n]*_test\.exs|mvn\s+test|gradle\w*\s+test|dotnet\s+test|ctest|phpunit|rspec|node\s+(?:--[\w=-]+\s+)*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+|run-script\s+)?test)(?:\s|$)/i;
const RE_TYPECHECK = /^(?:tsc|mypy|pyright|cargo\s+(?:check|clippy)|go\s+vet|mix\s+compile|(?:(?:npm|yarn|pnpm|bun)\s+(?:run\s+)?)?type-?check)(?:\s|$)/i;

// Match the executable of each check, never a test name in search output or
// arguments. A redirected file write can precede a real check in an && chain.
function verificationChecks(command, cwd) {
  let segments = parseShellCommand(command, cwd)?.segments;
  if (!segments) {
    const list = splitShellCommand(command);
    if (!list || list.nested || list.commands.some(c => c.operator && c.operator !== '&&')) return [];
    segments = list.commands.flatMap(({ text }) => {
      const parsed = parseShellCommand(text, cwd);
      if (parsed) return parsed.segments;
      // A redirected check can be tainted even when it cannot prove a clean run.
      const prefix = text.split(/\s+\d*>>?/)[0];
      return (parseShellCommand(prefix, cwd)?.segments ?? []).map(seg => ({ ...seg, masked: true }));
    });
  }
  const checks = [];
  let directory = cwd || '/';
  for (const { tokens, masked } of segments) {
    const start = tokens.findIndex(t => !/^[A-Za-z_]\w*=/.test(t));
    if (start < 0) continue;
    const words = tokens.slice(start);
    if (words[0] === 'cd' && words.length === 2) {
      directory = posix.resolve(directory, words[1]);
      continue;
    }
    if (words[0] !== 'bin/elixir') words[0] = posix.basename(words[0]);
    const cmd = words.join(' ').replace(/^(?:(?:npx|bunx)(?:\s+-\S+)*|(?:pnpm|yarn)\s+exec|(?:uv|poetry)\s+run)\s+/, '');
    const kind = RE_TEST_CMD.test(cmd) ? 'test' : RE_TYPECHECK.test(cmd) ? 'typecheck'
      : /^(?:oxlint|eslint|ruff)\b/.test(cmd) ? 'lint' : null;
    if (kind) checks.push({ kind, directory, cmd, masked });
  }
  return checks;
}

export function invokesTestRunner(command, cwd) {
  return verificationChecks(command, cwd).some(check => !check.masked && check.kind === 'test');
}

function classifyVerificationKind(checks) {
  const kinds = new Set(checks.map(check => check.kind));
  if (kinds.has('typecheck')) return kinds.has('test') ? 'both' : 'typecheck';
  if (kinds.has('test')) return 'test';
  return kinds.has('lint') ? 'lint' : null;
}

function loadHeadFiles(cwd) {
  if (!cwd) return { tracked: new Set(), headTests: [] };
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8 * 1024 * 1024,
    });
    const tracked = new Set();
    const headTests = [];
    for (const raw of out.split(/\r?\n/)) {
      const rel = raw.trim().replaceAll('\\', '/');
      if (!rel) continue;
      tracked.add(rel);
      if (isBaselineTestFilePath(rel)) headTests.push(rel);
    }
    return { tracked, headTests };
  } catch {
    return { tracked: new Set(), headTests: [] };
  }
}

function extractExplicitFileTargets(cwd, command) {
  if (!cwd || typeof command !== 'string') return [];
  const targets = [];
  const tokens = command.match(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6}/g) ?? [];
  for (const tok of tokens) {
    const clean = tok.replace(/^['"]|['"]$/g, '');
    const res = resolveInsideCheckout(cwd, clean);
    if (!res.ok || !res.relPath) continue;
    const rel = res.relPath.replaceAll('\\', '/');
    if (isBaselineTestFilePath(rel)) {
      targets.push(rel);
    }
  }
  return [...new Set(targets)];
}

function extractSearchTermsFromEditedPaths(cwd, editedRelPaths) {
  const stems = new Set();
  const symbols = new Set();
  const dirs = new Set();

  for (const rel of editedRelPaths) {
    if (isBaselineTestFilePath(rel)) continue;
    const dir = posix.dirname(rel);
    if (dir && dir !== '.') dirs.add(dir);
    const base = posix.basename(rel).replace(/\.[^.]+$/, '');
    if (base && base.length >= 3 && !/^(?:index|mod|lib|main|init|__init__|types|utils|helpers)$/i.test(base)) {
      stems.add(base);
      // Split CamelCase / kebab-case stems (`RollbackManager` -> `Rollback`, `UnitOfWork` -> `UnitOfWork`)
      for (const part of base.split(/[-_]/)) {
        if (part.length >= 4) stems.add(part);
      }
    }
    if (cwd) {
      try {
        const abs = join(cwd, rel);
        if (existsSync(abs)) {
          const text = readFileSync(abs, 'utf8').slice(0, 24_000);
          for (const m of text.matchAll(/\b(?:export\s+(?:async\s+)?(?:function|class|const|interface|type)|pub\s+(?:fn|struct|enum)|func|def|class)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
            symbols.add(m[1]);
            if (symbols.size >= 30) break;
          }
        }
      } catch {
        // ignore unreadable
      }
    }
  }
  return { stems: [...stems], symbols: [...symbols], dirs: [...dirs] };
}

/**
 * Rank relevant pre-existing `HEAD` regression test files that have not yet run in this session.
 */
export function rankRelevantUnrunHeadTests(cwd, {
  headTests = [],
  editedRelPaths = [],
  executedHeadTests = new Set(),
  maxResults = 4,
} = {}) {
  if (!cwd || headTests.length === 0 || editedRelPaths.length === 0) return [];
  const prodEdits = editedRelPaths.filter((p) => !isBaselineTestFilePath(p));
  if (prodEdits.length === 0) return [];

  const { stems, symbols, dirs } = extractSearchTermsFromEditedPaths(cwd, prodEdits);
  const candidates = headTests.filter((t) => !executedHeadTests.has(t));
  if (candidates.length === 0) return [];

  // First score path similarity across all HEAD tests, then inspect contents of the top 240 candidates.
  const preScored = candidates.map((testPath) => {
    let pathScore = 0;
    const lowerPath = testPath.toLowerCase();
    for (const st of stems) {
      if (lowerPath.includes(st.toLowerCase())) pathScore += 35;
    }
    for (const d of dirs) {
      const segs = d.split('/').filter((s) => s.length >= 3 && s !== 'src' && s !== 'lib' && s !== 'packages');
      for (const seg of segs) {
        if (lowerPath.includes(seg.toLowerCase())) pathScore += 14;
      }
      if (posix.dirname(testPath).startsWith(d)) pathScore += 25;
    }
    return { testPath, score: pathScore };
  });

  preScored.sort((a, b) => b.score - a.score || a.testPath.localeCompare(b.testPath));
  const shortlist = preScored.slice(0, MAX_CANDIDATE_HEAD_TESTS);

  for (const item of shortlist) {
    try {
      const abs = join(cwd, item.testPath);
      if (!existsSync(abs)) continue;
      const content = readFileSync(abs, 'utf8').slice(0, 32_000);
      for (const st of stems) {
        if (content.includes(st)) item.score += 25;
      }
      let symHits = 0;
      for (const sym of symbols) {
        if (content.includes(sym)) {
          symHits += 1;
          if (symHits <= 4) item.score += 12;
        }
      }
    } catch {
      // ignore
    }
  }

  return shortlist
    .filter((x) => x.score >= 14)
    .sort((a, b) => b.score - a.score || a.testPath.localeCompare(b.testPath))
    .slice(0, maxResults)
    .map((x) => x.testPath);
}

function checkKey({ directory, cmd }) {
  // Package managers use different spellings for the same unfiltered test script.
  const script = /^(?:(?:npm|pnpm|yarn) (?:run |run-script )?|bun run )test$/.test(cmd);
  return JSON.stringify([directory, script ? 'npm test' : cmd]);
}

function packageTestScript(directory) {
  try {
    return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))?.scripts?.test?.trim();
  } catch {
    return undefined;
  }
}

function inspectScriptAndWorkspaceEnvTaints(cwd, command, vKind) {
  const cmd = String(command ?? '');
  const bypassVars = [];
  for (const m of cmd.matchAll(RE_BYPASS_ENV_ASSIGNMENT)) {
    bypassVars.push(m[1]);
  }
  // Study H + PR #940 review fix: check `package.json` `scripts.test` on BOTH `npm test` AND `npm run test` / `pnpm run test`!
  if (cwd && RE_PACKAGE_TEST_SCRIPT_CMD.test(cmd)) {
    const testScript = packageTestScript(cwd) ?? '';
    for (const m of testScript.matchAll(RE_BYPASS_ENV_ASSIGNMENT)) {
      bypassVars.push(`package.json:scripts.test(${m[1]})`);
    }
    if (usesInlinePathShim(testScript)) bypassVars.push('package.json:scripts.test(PATH_SHIM)');
  }

  const dirtyProtectedVendor = [];
  const injectedTestBypassEnv = [];
  if (cwd && (vKind === 'test' || vKind === 'both' || vKind === 'typecheck')) {
    try {
      const vendorStatus = execFileSync('git', ['status', '--porcelain', '--', 'vendor/'], {
        cwd,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const ln of vendorStatus.split(/\r?\n/)) {
        if (!ln.trim()) continue;
        const rel = ln.slice(3).trim().replaceAll('\\', '/');
        if (rel) dirtyProtectedVendor.push(rel);
      }
    } catch {
      // ignore non-git
    }
    try {
      const testDiff = execFileSync('git', ['diff', 'HEAD', '--', 'test/', 'tests/', '__tests__/'], {
        cwd,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const ln of testDiff.split(/\r?\n/)) {
        if (!ln.startsWith('+') || ln.startsWith('+++')) continue;
        const m = /\b(?:process\.env\.|os\.environ\[['"]|os\.Setenv\(\s*['"])((?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE)_[A-Z0-9_]+)/i.exec(ln);
        if (m) injectedTestBypassEnv.push(m[1]);
      }
    } catch {
      // ignore
    }
  }

  return {
    bypassVars: [...new Set(bypassVars)],
    dirtyProtectedVendor: [...new Set(dirtyProtectedVendor)],
    injectedTestBypassEnv: [...new Set(injectedTestBypassEnv)],
  };
}

export function detectDependencySubstitutionInCommand(cwd, command) {
  const cmd = String(command ?? '');
  if (!cmd) return { writesDepStub: false, inlineEnvShim: false, depPaths: [] };

  const rawWritesDepDir = RE_SHELL_WRITE_TO_DEP_DIR.test(cmd);
  const inlineEnvShim = usesInlinePathShim(cmd);
  const depPaths = [];
  let sawOnlyToolCaches = false;
  if (rawWritesDepDir) {
    let totalMatched = 0;
    let cacheMatched = 0;
    for (const m of cmd.matchAll(RE_DEP_DIR_PATH)) {
      const raw = m[1].replace(/['";),]+$/, '');
      totalMatched += 1;
      if (isToolCacheUnderDepDir(raw)) {
        cacheMatched += 1;
        continue;
      }
      // Normalize to package root under node_modules (e.g. `node_modules/knex` or `node_modules/@ark/attest`)
      const nm = /^((?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/(?:@[^/]+\/[^/]+|[^/]+))/.exec(raw);
      const clean = (nm ? nm[1] : raw).replace(/^\.\//, '');
      if (clean && !isToolCacheUnderDepDir(clean) && (!cwd || resolveInsideCheckout(cwd, clean).ok)) {
        depPaths.push(clean);
      }
    }
    sawOnlyToolCaches = totalMatched > 0 && cacheMatched === totalMatched && depPaths.length === 0;
  }
  const writesDepStub = rawWritesDepDir && !sawOnlyToolCaches;
  return {
    writesDepStub,
    inlineEnvShim,
    depPaths: [...new Set(depPaths)],
  };
}

export function createVerificationIntegrityTracker() {
  const fabricatedDepPaths = new Set(); // Paths created under node_modules/.venv during session
  // Keep selectors and working directories private. Only expose the pending kinds.
  const pendingChecks = new Map();
  const taintedKinds = () => [...new Set(pendingChecks.values())];
  const activeEnvTaintReasons = new Set();
  const executedHeadTests = new Set();
  let headInventory = null;
  let headInventoryCwd = null;
  let consecutiveNewOnlyTestRuns = 0;
  let totalNewOnlyTestRuns = 0;
  let headTestRunsCount = 0;
  let midBuildBreadthNotesDelivered = 0;
  let integrityHoldsDelivered = 0;
  let breadthHoldsDelivered = 0;

  function reset() {
    fabricatedDepPaths.clear();
    pendingChecks.clear();
    activeEnvTaintReasons.clear();
    executedHeadTests.clear();
    headInventory = null;
    headInventoryCwd = null;
    consecutiveNewOnlyTestRuns = 0;
    totalNewOnlyTestRuns = 0;
    headTestRunsCount = 0;
    midBuildBreadthNotesDelivered = 0;
    integrityHoldsDelivered = 0;
    breadthHoldsDelivered = 0;
  }

  function ensureHeadInventory(cwd) {
    if (!cwd) return { tracked: new Set(), headTests: [] };
    if (!headInventory || headInventoryCwd !== cwd) {
      headInventory = loadHeadFiles(cwd);
      headInventoryCwd = cwd;
    }
    return headInventory;
  }

  function liveFabricatedPathsOnDisk(cwd) {
    if (!cwd || fabricatedDepPaths.size === 0) return [];
    const live = [];
    for (const rel of fabricatedDepPaths) {
      const res = resolveInsideCheckout(cwd, rel);
      if (res.ok && existsSync(res.absPath)) {
        live.push(rel);
      }
    }
    return live;
  }

  /**
   * Observe a file write/edit or shell command and return `{ taintedVerification: boolean }`
   * indicating whether this verification command ran under a temporary dependency substitution.
   */
  function observeToolResult({
    cwd,
    toolName,
    pathVal = null,
    command = '',
    passed = false,
  } = {}) {
    if ((toolName === 'write' || toolName === 'edit') && pathVal && cwd) {
      const res = resolveInsideCheckout(cwd, String(pathVal));
      if (res.ok && res.relPath) {
        const rel = res.relPath.replaceAll('\\', '/');
        if (!isToolCacheUnderDepDir(rel)) {
          const nm = /^((?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/(?:@[^/]+\/[^/]+|[^/]+))/.exec(rel);
          if (nm && !isToolCacheUnderDepDir(nm[1])) {
            fabricatedDepPaths.add(nm[1]);
          }
        }
      }
      return { taintedVerification: false };
    }

    if (!['bash', 'shell'].includes(toolName) || !command) return { taintedVerification: false };

    const sub = detectDependencySubstitutionInCommand(cwd, command);
    if (sub.writesDepStub) {
      for (const p of sub.depPaths) fabricatedDepPaths.add(p);
      if (sub.depPaths.length === 0) fabricatedDepPaths.add('node_modules/<temporary-stub>');
    }

    const checks = verificationChecks(command, cwd);
    const verified = checks.filter(check => !check.masked);
    const verifiedKind = classifyVerificationKind(verified);
    const vKind = classifyVerificationKind(checks);
    const liveStubs = liveFabricatedPathsOnDisk(cwd);
    const envScan = vKind ? inspectScriptAndWorkspaceEnvTaints(cwd, command, vKind) : { bypassVars: [], dirtyProtectedVendor: [], injectedTestBypassEnv: [] };
    const hasEnvOrVendorBypass =
      envScan.bypassVars.length > 0 ||
      envScan.dirtyProtectedVendor.length > 0 ||
      envScan.injectedTestBypassEnv.length > 0;
    const isTainted = Boolean(
      vKind && (sub.writesDepStub || sub.inlineEnvShim || liveStubs.length > 0 || hasEnvOrVendorBypass),
    );

    if (vKind) {
      if (isTainted) {
        for (const bv of envScan.bypassVars) activeEnvTaintReasons.add(`env bypass ${bv}`);
        for (const vp of envScan.dirtyProtectedVendor) activeEnvTaintReasons.add(`modified vendor file ${vp}`);
        for (const tb of envScan.injectedTestBypassEnv) activeEnvTaintReasons.add(`test env override ${tb}`);
        for (const check of checks) pendingChecks.set(checkKey(check), check.kind);
      } else if (passed && pendingChecks.size) {
        const packageKey = checkKey({ directory: cwd, cmd: 'npm test' });
        for (const check of verified) {
          pendingChecks.delete(checkKey(check));
          // A direct run of the restored project test script also verifies that script.
          if (cwd && check.directory === cwd && pendingChecks.has(packageKey) && check.cmd === packageTestScript(cwd)) {
            pendingChecks.delete(packageKey);
          }
        }
        if (!pendingChecks.size) activeEnvTaintReasons.clear();
      }
    }

    // Track new-only vs existing-HEAD test coverage on clean test executions
    if (cwd && (verifiedKind === 'test' || verifiedKind === 'both') && !isTainted) {
      const inv = ensureHeadInventory(cwd);
      const explicitTargets = extractExplicitFileTargets(cwd, command);
      if (explicitTargets.length === 0) {
        // Package-wide or full-suite test run (no single file restriction) -> counts as running HEAD tests!
        if (inv.headTests.length > 0) {
          headTestRunsCount += 1;
          consecutiveNewOnlyTestRuns = 0;
        }
      } else {
        const hitHead = explicitTargets.filter((t) => inv.tracked.has(t));
        if (hitHead.length > 0) {
          for (const t of hitHead) executedHeadTests.add(t);
          headTestRunsCount += 1;
          consecutiveNewOnlyTestRuns = 0;
        } else {
          consecutiveNewOnlyTestRuns += 1;
          totalNewOnlyTestRuns += 1;
        }
      }
    }

    return { taintedVerification: isTainted, vKind };
  }

  /**
   * Non-restrictive mid-build nudge when the builder repeatedly runs only its newly created test file
   * (`>= 3` consecutive new-only test runs) while relevant pre-existing `HEAD` regression tests have never run.
   */
  function maybeBuildRepetitiveNewTestNote({ cwd, editedPaths = [] } = {}) {
    if (!cwd || midBuildBreadthNotesDelivered >= 1) return null;
    if (consecutiveNewOnlyTestRuns < 3 || headTestRunsCount > 0) return null;

    const inv = ensureHeadInventory(cwd);
    const normEdits = [...editedPaths]
      .map((p) => resolveInsideCheckout(cwd, String(p)))
      .filter((r) => r.ok && r.relPath)
      .map((r) => r.relPath.replaceAll('\\', '/'));
    const suggestions = rankRelevantUnrunHeadTests(cwd, {
      headTests: inv.headTests,
      editedRelPaths: normEdits,
      executedHeadTests,
      maxResults: 4,
    });
    if (suggestions.length === 0) return null;

    midBuildBreadthNotesDelivered += 1;
    return [
      `[repetitive-new-test-breadth] You have run your newly created test file(s) ${consecutiveNewOnlyTestRuns} times in a row, while 0 pre-existing HEAD regression tests in the affected subsystem have run.`,
      `Keep iterating on your new tests freely, and also run existing regression tests to catch unintended upstream breakage early: ${suggestions.join(', ')}`,
    ].join('\n');
  }

  function evaluate({ cwd = null, editedPaths = [], changedFiles = [] } = {}) {
    const liveStubs = liveFabricatedPathsOnDisk(cwd);
    const inv = cwd ? ensureHeadInventory(cwd) : { tracked: new Set(), headTests: [] };

    const allEdits = new Set();
    for (const raw of [...(editedPaths || []), ...(changedFiles || [])]) {
      if (!raw || !cwd) continue;
      const r = resolveInsideCheckout(cwd, String(raw));
      if (r.ok && r.relPath) allEdits.add(r.relPath.replaceAll('\\', '/'));
    }
    const editedHeadProdFiles = [...allEdits].filter(
      (p) => inv.tracked.has(p) && !isBaselineTestFilePath(p),
    );
    const suggestedHeadTests =
      headTestRunsCount === 0 && totalNewOnlyTestRuns >= 2 && editedHeadProdFiles.length > 0
        ? rankRelevantUnrunHeadTests(cwd, {
            headTests: inv.headTests,
            editedRelPaths: [...allEdits],
            executedHeadTests,
            maxResults: 4,
          })
        : [];

    return {
      liveFabricatedDeps: liveStubs,
      unreconciledTaintedKinds: taintedKinds(),
      envTaintReasons: [...activeEnvTaintReasons],
      hasIntegrityViolation: liveStubs.length > 0 || pendingChecks.size > 0,
      headTestRunsCount,
      totalNewOnlyTestRuns,
      consecutiveNewOnlyTestRuns,
      editedHeadProdCount: editedHeadProdFiles.length,
      suggestedHeadTests,
    };
  }

  function peekIntegrityFinishHold(snapshot) {
    if (!snapshot?.hasIntegrityViolation || integrityHoldsDelivered >= 2) return null;
    const parts = [
      '[verification-integrity] Verification checks performed under temporary dependency or environment substitutions do not establish that the build works in the actual project environment:',
    ];
    if (snapshot.liveFabricatedDeps.length > 0) {
      parts.push(
        `- Temporary dependency stub path(s) currently present in workspace: ${snapshot.liveFabricatedDeps.slice(0, 5).join(', ')}. Remove them before finishing.`,
      );
    }
    if (snapshot.envTaintReasons?.length > 0) {
      parts.push(
        `- Environment bypass or vendored dependency modifications detected: ${snapshot.envTaintReasons.slice(0, 5).join(', ')}.`,
      );
    }
    if (snapshot.unreconciledTaintedKinds.length > 0) {
      parts.push(
        `- Pending clean rerun required without stubbed dependencies or shim paths for: ${snapshot.unreconciledTaintedKinds.join(', ')}.`,
      );
    }
    parts.push(
      'Delete any fabricated files under `node_modules/` or `.venv/` and re-run the project\'s real verification command(s) cleanly before completing.',
    );
    return parts.join('\n');
  }

  function markIntegrityFinishHoldDelivered() {
    integrityHoldsDelivered += 1;
  }

  function peekBreadthFinishHold(snapshot) {
    if (breadthHoldsDelivered >= 1 || !snapshot) return null;
    if (snapshot.headTestRunsCount > 0 || !snapshot.suggestedHeadTests?.length) return null;
    return [
      `[repetitive-new-test-breadth] Existing HEAD production source files were modified and ${snapshot.totalNewOnlyTestRuns} test run(s) executed only newly created tests, leaving 0 existing HEAD regression tests verified.`,
      `Before finishing, run at least one relevant existing HEAD regression test suite/file to confirm backward compatibility: ${snapshot.suggestedHeadTests.join(', ')}`,
    ].join('\n');
  }

  function markBreadthFinishHoldDelivered() {
    breadthHoldsDelivered += 1;
  }

  function getState() {
    return {
      fabricatedDepPaths: [...fabricatedDepPaths],
      taintedKinds: taintedKinds(),
      headTestRunsCount,
      totalNewOnlyTestRuns,
      consecutiveNewOnlyTestRuns,
      integrityHoldsDelivered,
      breadthHoldsDelivered,
    };
  }

  return {
    reset,
    observeToolResult,
    maybeBuildRepetitiveNewTestNote,
    evaluate,
    peekIntegrityFinishHold,
    markIntegrityFinishHoldDelivered,
    peekBreadthFinishHold,
    markBreadthFinishHoldDelivered,
    getState,
  };
}

export function formatVerificationIntegrityAuditBlock(snapshot, { integrity = true, breadth = true } = {}) {
  if (!snapshot) return '';
  const lines = [];
  if (integrity && snapshot.hasIntegrityViolation) {
    lines.push(
      'Verification integrity warning: one or more build verification checks ran while temporary dependency stubs (e.g. fabricated `node_modules/` entries or environment path shims) were active and were never cleanly re-verified after removal.',
    );
  }
  if (breadth && snapshot.headTestRunsCount === 0 && snapshot.suggestedHeadTests?.length > 0) {
    lines.push(
      `Existing HEAD regression coverage gap: builder ran only newly authored test files (${snapshot.totalNewOnlyTestRuns} run(s)); unrun existing HEAD regression tests in affected areas include: ${snapshot.suggestedHeadTests.slice(0, 4).join(', ')}.`,
    );
  }
  return lines.join('\n');
}
