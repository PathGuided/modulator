// Language-Agnostic $0-LLM 4-Way Obligation Classifier, Silent Git Immutability Verifier,
// HEAD-Tracked Existing-Suite Provenance Verifier & Shell-Wrapper Command Normalizer (Study 2).
//
// Motivating cases:
// 1. Conan T92-95: `findUncoveredInitialObligations` checked only `editedTestFiles`, letting a
//    brand-new test file certify "existing relevant test subsets pass".
// 2. Chi T58: `findUncoveredInitialObligations` forced a permanent unit test for "never modify go.mod"
//    instead of silently verifying `git diff <baseSha> -- go.mod`.
// 3. Conan `timeout 900`: `last_run_command` rejected wrapper-equivalent passing commands.
//
// Uses the shared shell reader and synchronous Git queries.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseShellCommand, unwrapCommand } from '../../../../src/shell-command.mjs';

const IMMUTABILITY_RE = /\b(?:never\s+modify|do\s+not\s+modify|must\s+not\s+(?:modify|change|edit|touch)|leave\s+[`'"\w./-]+\s+unchanged|no\s+(?:changes?\s+to|external\s+dependencies\s+in))\b/i;
const EXISTING_SUITE_RE = /\b(?:existing\s+(?:relevant\s+)?(?:test|tests|suite|suites|regression|subsets?)|baseline\s+(?:test|tests|regression)|pre-existing\s+(?:test|tests))\b/i;
const GENERATED_ARTIFACT_RE = /\b(?:generated\s+(?:file|filename|artifact|output)|emitted\s+(?:file|filename|consumer)|consumer-visible\s+file)\b/i;

const KNOWN_IMMUTABLE_FILES_RE = /\b(go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|package\.json|package-lock\.json|pyproject\.toml|requirements\.txt|vendor\/[A-Za-z0-9_./-]+)\b/g;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Deterministic 4-way obligation classifier (`$0` LLM).
 */
export function classifyObligation(clause = '', caseLabel = '') {
  const combined = `${clause} ${caseLabel}`.trim();
  if (IMMUTABILITY_RE.test(combined)) {
    const targets = [...new Set([...combined.matchAll(KNOWN_IMMUTABLE_FILES_RE)].map((m) => toPosix(m[1])))];
    return { kind: 'immutability_invariant', targets };
  }
  if (EXISTING_SUITE_RE.test(combined)) {
    return { kind: 'existing_suite_obligation', targets: [] };
  }
  if (GENERATED_ARTIFACT_RE.test(combined)) {
    return { kind: 'generated_artifact_obligation', targets: [] };
  }
  return { kind: 'runtime_behavior_obligation', targets: [] };
}

// Limit evidence to a single invocation, optionally preceded by cd into this checkout.
// A successful shell list can hide a failing or skipped test.
function invocation(cmd, cwd) {
  const parts = parseShellCommand(cmd, cwd)?.segments;
  if (!parts || parts.some(p => p.masked || p.filters.length || p.expands || p.dynamicPath)) return [];
  if (parts.length > 1) {
    const [op, target, ...extra] = parts[0].tokens;
    if (parts.length !== 2 || op !== 'cd' || !target || extra.length ||
        (cwd ? resolve(cwd, target) !== resolve(cwd) : target !== '.')) return [];
  }
  let { invocation: args } = unwrapCommand(parts.at(-1).tokens, cwd);
  if (args[0] === 'nice') {
    const offset = args[1] === '-n' && /^-?\d+$/.test(args[2]) ? 3 : 1;
    args = unwrapCommand(args.slice(offset), cwd).invocation;
  }
  return args;
}

export function normalizeShellCommandForCert(cmd, cwd) {
  return invocation(cmd, cwd).map(arg => /^[\w./:=+-]+$/.test(arg)
    ? arg : "'" + arg.replaceAll("'", "'\\''") + "'").join(' ');
}

export function commandMatchesObservedWrapperNormalized(claimedCmd, observedCommands, cwd) {
  const want = normalizeShellCommandForCert(claimedCmd, cwd);
  if (!want) return false;
  for (const obs of observedCommands ?? []) {
    if (normalizeShellCommandForCert(obs, cwd) === want) return true;
  }
  return false;
}

export function commandMatchesObservedStock(claimedCmd, observedCommands) {
  const stripEnv = (x) => String(x ?? '').trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)+/, '').trim();
  const want = stripEnv(claimedCmd);
  if (!want) return false;
  for (const obs of observedCommands ?? []) {
    const raw = String(obs ?? '').trim();
    if (stripEnv(raw) === want) return true;
    if (raw.split(/\s*&&\s*/).some((p) => stripEnv(p) === want)) return true;
  }
  return false;
}

/**
 * Git provenance helpers (`$0`, QuickJS-safe `execFileSync`).
 */
export function isTrackedInBaseRev(cwd, relPath, baseRev = 'HEAD') {
  try {
    execFileSync('git', ['cat-file', '-e', `${baseRev}:${toPosix(relPath)}`], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

export function listBaseRevTestFiles(cwd, baseRev = 'HEAD') {
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', baseRev], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\r?\n/)
      .map(toPosix)
      .filter((p) => /(?:^|\/)test_[^/]+\.py$|(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p))
      .sort();
  } catch {
    return [];
  }
}

export function checkImmutabilityViaGitDiff(cwd, targetPaths, baseRev = 'HEAD') {
  if (!targetPaths.length || !targetPaths.every(path => isTrackedInBaseRev(cwd, path, baseRev))) {
    return { ok: false, modified: [] };
  }
  try {
    const out = execFileSync('git', ['diff', '--name-only', baseRev, '--', ...targetPaths], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const modified = out.split(/\r?\n/).map(toPosix).filter(Boolean);
    return { ok: modified.length === 0, modified };
  } catch {
    return { ok: false, modified: [] };
  }
}

// Only infer full coverage for a known runner with no target or filter.
// An arbitrary npm script cannot establish which files ran.
function testSelection([tool, ...args]) {
  if (tool === 'node' && args[0] === '--test') {
    return { paths: args.slice(1), discovery: /(?:^|\/)test\/.*\.[cm]?js$|\.test\.[cm]?js$/ };
  }
  if (tool === 'pytest' || (/^python3?$/.test(tool) && args[0] === '-m' && ['pytest', 'unittest'].includes(args[1]))) {
    const paths = (tool === 'pytest' ? args : args.slice(2)).filter(arg => arg !== '-q');
    return { paths, discovery: /(?:^|\/)test_[^/]+\.py$|_test\.py$/ };
  }
  if (tool === 'go' && args[0] === 'test') {
    if (args.length === 2 && args[1] === './...') return { paths: [], discovery: /_test\.go$/ };
    return { paths: args.slice(1), discovery: /^[^/]+_test\.go$/ };
  }
  if (tool === 'cargo' && args.length === 1 && args[0] === 'test') {
    return { paths: [], discovery: /^tests\/[^/]+\.rs$/ };
  }
  return null;
}

export function didPassingCommandsRunPreExistingTests(cwd, observedPassingCommands, baseRev = 'HEAD') {
  const headTests = listBaseRevTestFiles(cwd, baseRev);
  const matched = new Set();
  for (const rawCmd of observedPassingCommands ?? []) {
    const selection = testSelection(invocation(rawCmd, cwd));
    if (!selection || selection.paths.some(path => path.startsWith('-'))) continue;
    const paths = selection.paths.map(toPosix);
    for (const ht of headTests) {
      const selected = paths.length ? paths.includes(ht) : selection.discovery.test(ht);
      if (selected && existsSync(join(cwd, ht)) && isTrackedInBaseRev(cwd, ht, baseRev)) matched.add(ht);
    }
  }
  return { ranHeadTests: matched.size > 0, matchedHeadTests: [...matched].sort(), headTests };
}

function listEditedTestFilesFromGit(cwd) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const files = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const rel = toPosix(line.slice(3).trim());
      if (/(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(rel) && existsSync(join(cwd, rel))) {
        files.push({ path: rel, text: readFileSync(join(cwd, rel), 'utf8') });
      }
    }
    return files;
  } catch {
    return [];
  }
}

/**
 * Stock obligation gate (simplified model of `junior-protocol.mjs` `findUncoveredInitialObligations`
 * + strict `commandMatchesObservedStock` without wrapper normalization).
 */
export function evaluateStockObligationGate({
  cwd,
  obligations,
  observedPassingCommands,
  claimedTestCommand = null,
}) {
  const editedTests = listEditedTestFilesFromGit(cwd);
  const corpus = editedTests.map((f) => f.text).join('\n').toLowerCase();
  const issues = [];

  for (const ob of obligations) {
    const cls = classifyObligation(ob.clause, ob.caseLabel);
    if (cls.kind === 'immutability_invariant') {
      // Stock bug (Chi T58): demands a permanent unit test mentioning the immutable filename in editedTestFiles!
      const missingTarget = cls.targets.find((t) => !corpus.includes(t.toLowerCase()));
      if (missingTarget) {
        issues.push(
          `Uncovered initial obligation ${ob.id} (${JSON.stringify(ob.caseLabel)}): add a permanent repository unit test in edited test files covering "${missingTarget}".`,
        );
      }
    } else if (cls.kind === 'existing_suite_obligation') {
      // Stock bug (Conan T92-95): accepts ANY edited/newly-added test file containing "existing" or "compat" or "baseline"!
      if (!/\b(?:existing|compat|baseline|regression)\b/i.test(corpus)) {
        issues.push(
          `Uncovered initial obligation ${ob.id} (${JSON.stringify(ob.caseLabel)}): add permanent repository test coverage in edited test files.`,
        );
      }
    }
  }

  // Stock bug (Conan timeout 900): strict command matching without wrapper normalization!
  if (claimedTestCommand && !commandMatchesObservedStock(claimedTestCommand, observedPassingCommands)) {
    issues.push(
      `Certification command mismatch: last_run_command ${JSON.stringify(claimedTestCommand)} did not match any observed passing command verbatim (include exact wrapper prefix such as timeout).`,
    );
  }

  return issues.length > 0
    ? `[modulator: obligation-check]\n${issues.map((x) => `- ${x}`).join('\n')}`
    : null;
}

/**
 * Two verification routes for the four-way classifier:
 * - `immutability_invariant` -> silent `git diff` check (0 builder turns when clean; immediate block if dirty!).
 * - `existing_suite_obligation` -> `git cat-file -e HEAD:<path>` check (must actually run pre-existing HEAD tests!).
 * - Shell wrappers (`timeout 60`, `env`, `time`, `nice`, `cd &&`) normalized for command matching!
 */
export function evaluateConstraintVerifierDispatch({
  cwd,
  obligations,
  observedPassingCommands,
  claimedTestCommand = null,
  baseRev = 'HEAD',
}) {
  const issues = [];
  const autoVerified = [];

  for (const ob of obligations) {
    const cls = classifyObligation(ob.clause, ob.caseLabel);
    if (cls.kind === 'immutability_invariant') {
      const diffCheck = checkImmutabilityViaGitDiff(cwd, cls.targets, baseRev);
      if (diffCheck.ok) {
        // Silent $0 auto-verification — ZERO builder turns!
        autoVerified.push({ id: ob.id, kind: cls.kind, targets: cls.targets });
      } else if (!diffCheck.modified.length) {
        issues.push('Cannot verify protected paths for ' + ob.id + ' against ' + baseRev + '.');
      } else {
        issues.push(
          `Immutability invariant violated for ${ob.id}: protected file(s) ${diffCheck.modified.map((m) => `\`${m}\``).join(', ')} were modified. Restore them with \`git checkout -- ${diffCheck.modified.join(' ')}\` and satisfy the requirement without editing protected files.`,
        );
      }
    } else if (cls.kind === 'existing_suite_obligation') {
      const headCheck = didPassingCommandsRunPreExistingTests(cwd, observedPassingCommands, baseRev);
      if (!headCheck.headTests.length) {
        issues.push('No baseline tests could be verified for ' + ob.id + ' at ' + baseRev + '.');
      } else if (!headCheck.ranHeadTests) {
        issues.push('Run pre-existing baseline tests for ' + ob.id + ' (' + headCheck.headTests.join(', ') + ') and fix any regression before finishing.');
      } else {
        autoVerified.push({ id: ob.id, kind: cls.kind, matchedHeadTests: headCheck.matchedHeadTests });
      }
    } else {
      issues.push(ob.id + ' requires separate verification for ' + cls.kind + '.');
    }
  }

  if (claimedTestCommand && !commandMatchesObservedWrapperNormalized(claimedTestCommand, observedPassingCommands, cwd)) {
    issues.push(
      `Certification command mismatch: ${JSON.stringify(claimedTestCommand)} did not match any observed passing command (even after normalizing benign wrappers).`,
    );
  }

  return {
    holdMessage: issues.length > 0 ? `[modulator: obligation-verifier-dispatch]\n${issues.map((x) => `- ${x}`).join('\n')}` : null,
    autoVerified,
    issues,
  };
}
