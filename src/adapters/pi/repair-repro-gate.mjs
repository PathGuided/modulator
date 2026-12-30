// Pre-Edit Executable Reproduction Gate in Repair (`repair-repro-before-edit`).
//
// Grounded in holdout trace evidence (DeepSeek reported fixing 43/43 findings across 12 repair rounds
// while editing production source before running any reproduction in 11/12 rounds) and Study D
// (double `advance`, 5/16 -> 16/16 across Muse Ember 1.1 and DeepSeek Flash, 0/4 valid-control regressions).
//
// Key empirical requirement from Study D: MUST intercept `bash` shell writes (`>`, `>>`, `tee`,
// `sed -i`, `perl -pi`, inline `python`/`node` file writes, `cp`/`mv`) in addition to `edit` and `write`
// tool calls, because DeepSeek bypassed an `edit`/`write`-only gate via shell redirection on 3/8 tasks.
//
// QuickJS / embedded-bundle safe: uses only basic `node:fs` exports (`existsSync`, `lstatSync`, `readFileSync`).

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { shellCommandTexts } from '../../shell-command.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const MAX_TEST_READ_BYTES = 128 * 1024;

const PROD_CODE_EXT =
  /\.(?:mjs|js|cjs|jsx|ts|mts|cts|tsx|py|go|rs|rb|java|kt|c|cc|cpp|h|hpp|cs|php|ex|exs|dart|swift|scala|lua|zig|sh|sql)$/i;

const NON_PROD_DIR_SEGMENTS = new Set([
  'node_modules', 'vendor', 'third_party', 'dist', 'build', 'target', '_build',
  'coverage', '.git', 'docs', 'doc', 'examples', 'benchmarks', 'bench', 'testdata', 'fixtures',
]);

const RE_TEST_OR_PROBE_CMD =
  /\b(?:node\s+(?:--[\w=-]+\s+)*(?:--test|-e|--eval)\b|node\s+['"]?[^|&;\n]*(?:test|repro|probe|check|workbench)|go\s+test|pytest|py\.test|python3?\s+-(?:m\s+(?:pytest|unittest)|c\b)|cargo\s+test|npm\s+(?:run\s+)?test|pnpm\s+(?:run\s+)?test|yarn\s+(?:run\s+)?test|bun\s+test|vitest|jest|mocha|ava|mix\s+test|bin\/elixir\b[^\n]*\.exs|rspec|phpunit|mvn\s+test|gradle\w*\s+test|dotnet\s+test|ctest)\b/i;

const RE_SHELL_INFRA_TYPO =
  /(?:command not found|No such file or directory|SyntaxError: Unexpected token|unknown flag|unrecognized arguments)/i;

const RE_RUNTIME_FAILURE_SIGNAL =
  /(?:AssertionError|ERR_ASSERTION|FAIL\b|FAILED\b|not ok\b|panic:|--- FAIL:|Traceback \(most recent call last\)|TypeError:|RangeError:|ReferenceError:|PolicyError|Error:|thread '.*' panicked)/i;

export function isProductionCheckoutSourcePath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  if (!norm || norm === '.' || norm.startsWith('..')) return false;
  if (isBaselineTestFilePath(norm)) return false;
  if (/\.d\.[cm]?ts$/i.test(norm)) return false;
  if (!PROD_CODE_EXT.test(norm)) return false;
  const parts = norm.split('/');
  if (parts.some((seg) => NON_PROD_DIR_SEGMENTS.has(seg.toLowerCase()))) return false;
  const base = parts.at(-1) ?? '';
  if (/^(?:makefile|dockerfile|license|readme|changelog|notice|cmakelists\.txt)$/i.test(base)) {
    return false;
  }
  return true;
}

export function isTestOrProbeCommand(command) {
  return RE_TEST_OR_PROBE_CMD.test(String(command ?? ''));
}

export function productionModuleStem(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/');
  const base = posix.basename(norm)
    .replace(/\.(?:test|spec|tests)\.[A-Za-z0-9]+$/i, '')
    .replace(/_test\.[A-Za-z0-9]+$/i, '')
    .replace(/^test_/, '')
    .replace(/\.[A-Za-z0-9]+$/, '');
  return base.toLowerCase();
}

/**
 * Detect production source paths written by a shell command (`>`, `>>`, `tee`, `sed -i`,
 * `perl -pi`, `cp`/`mv` destination, `writeFileSync`, `open(..., 'w')`, `.write_text`).
 */
export function extractBashWrittenProductionPaths(cwd, command) {
  const cmd = String(command ?? '');
  if (!cmd.trim()) return [];
  const candidates = new Set();

  const addCandidate = (raw) => {
    const cleaned = String(raw ?? '').trim().replace(/^['"`]|['"`;),]+$/g, '');
    if (!cleaned || cleaned.startsWith('/dev/') || cleaned.startsWith('/tmp/') || cleaned.startsWith('/private/tmp/')) {
      return;
    }
    if (cwd) {
      const res = resolveInsideCheckout(cwd, cleaned);
      if (res.ok && res.relPath && isProductionCheckoutSourcePath(res.relPath)) {
        candidates.add(res.relPath.replaceAll('\\', '/'));
      }
    } else if (isProductionCheckoutSourcePath(cleaned)) {
      candidates.add(cleaned.replaceAll('\\', '/').replace(/^\.\//, ''));
    }
  };

  // 1. Redirections (`> src/foo.mjs`, `1> src/foo.mjs`, `>> src/foo.mjs`, `>| src/foo.mjs`) and `tee [-a] src/foo.mjs`
  // Exclude JS/Rust arrows (`=>`, `->`) and comparisons (`>=`).
  for (const m of cmd.matchAll(/(?:(?<![=-])(?:\d)?>>?\|?(?!=)|\btee\b(?:\s+-a)?)\s*['"]?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6})['"]?/g)) {
    addCandidate(m[1]);
  }

  // 2. In-place editors and inline script file-writers (`sed -i`, `perl -pi`, `writeFileSync`, `write_text`, `open(..., 'w')`)
  // Only consider paths in the command doing the write. Keep heredocs with their
  // interpreter and fall back to the original scan for unparseable shell input.
  for (const text of shellCommandTexts(cmd) ?? [cmd]) {
    if (
      /\b(?:sed\s+(?:-[A-Za-z]*i|--in-place)|perl\s+-[A-Za-z]*i|writeFileSync|writeFile|appendFileSync|write_text|write_bytes|os\.WriteFile|ioutil\.WriteFile)\b/.test(text) ||
      /\bopen\s*\([^)\n]*['"][wa][+b]*['"]/.test(text)
    ) {
      for (const m of text.matchAll(/['"`\s=(]([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6})(?=['"`\s),;]|$)/g)) {
        addCandidate(m[1]);
      }
    }
  }

  // 3. `cp` / `mv` into a checkout production path (`cp /tmp/patched.go cmd/deps.go`)
  for (const m of cmd.matchAll(/\b(?:cp|mv)\b(?:\s+-[A-Za-z]+)*\s+\S+\s+['"]?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6})['"]?/g)) {
    addCandidate(m[1]);
  }

  return [...candidates];
}

function extractImportedStemsFromTest(cwd, relTestPath) {
  const stems = new Set([productionModuleStem(relTestPath)]);
  if (!cwd) return stems;
  const res = resolveInsideCheckout(cwd, relTestPath);
  if (!res.ok) return stems;
  try {
    const st = lstatSync(res.absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_TEST_READ_BYTES) return stems;
    const text = readFileSync(res.absPath, 'utf8');
    for (const m of text.matchAll(/(?:from|import|require)\s*\(?['"]([^'"]+)['"]/g)) {
      const target = m[1].replaceAll('\\', '/');
      const stem = productionModuleStem(target);
      if (stem && stem.length >= 2) stems.add(stem);
    }
    // Same-directory Go / Rust / Python module references
    const dirSeg = posix.basename(posix.dirname(res.relPath));
    if (dirSeg && dirSeg !== '.' && !/^(?:tests?|__tests__|spec|specs)$/i.test(dirSeg)) {
      stems.add(dirSeg.toLowerCase());
    }
  } catch {
    // ignore unreadable
  }
  return stems;
}

export function createRepairReproGate({ maxBlocksPerFile = 1, maxBlocksPerRound = 2 } = {}) {
  let active = false;
  let currentRound = 0;
  const reproducedStems = new Set();
  const blocksByFile = new Map();
  let roundBlocks = 0;
  let roundFailingProbes = 0;
  let roundPassingProbes = 0;
  let firstProdEditWasReproduced = null;
  let sawAnyProdEditInRound = false;
  let totalBlocksAllRounds = 0;
  const roundHistory = [];

  function flushRoundToHistory() {
    if (currentRound <= 0) return;
    const idx = roundHistory.findIndex((r) => r.round === currentRound);
    const entry = {
      round: currentRound,
      blocksDelivered: roundBlocks,
      failingProbes: roundFailingProbes,
      passingProbes: roundPassingProbes,
      firstProdEditWasReproduced,
      reproducedStems: [...reproducedStems].sort(),
    };
    if (idx !== -1) roundHistory[idx] = entry;
    else roundHistory.push(entry);
  }

  function reset() {
    active = false;
    currentRound = 0;
    reproducedStems.clear();
    blocksByFile.clear();
    roundBlocks = 0;
    roundFailingProbes = 0;
    roundPassingProbes = 0;
    firstProdEditWasReproduced = null;
    sawAnyProdEditInRound = false;
    totalBlocksAllRounds = 0;
    roundHistory.length = 0;
  }

  function beginRepairRound(roundNumber = 1) {
    flushRoundToHistory();
    active = true;
    currentRound = Math.max(1, Number(roundNumber) || currentRound + 1);
    reproducedStems.clear();
    blocksByFile.clear();
    roundBlocks = 0;
    roundFailingProbes = 0;
    roundPassingProbes = 0;
    firstProdEditWasReproduced = null;
    sawAnyProdEditInRound = false;
  }

  function endRepairRound() {
    flushRoundToHistory();
    active = false;
  }

  function checkCandidatePaths(cwd, relPaths, verifiedTail = false) {
    if (!active) return null;
    for (const rel of relPaths) {
      if (!isProductionCheckoutSourcePath(rel)) continue;
      const stem = productionModuleStem(rel);
      const dirSeg = posix.basename(posix.dirname(rel)).toLowerCase();
      const hasRepro =
        reproducedStems.has('*') ||
        reproducedStems.has(stem) ||
        (dirSeg && dirSeg !== '.' && dirSeg !== 'src' && dirSeg !== 'lib' && reproducedStems.has(`pkg:${dirSeg}`));

      if (!sawAnyProdEditInRound) {
        sawAnyProdEditInRound = true;
        firstProdEditWasReproduced = hasRepro;
      }
      if (hasRepro || verifiedTail) continue;

      if (roundBlocks >= maxBlocksPerRound) continue;
      const prevBlocks = blocksByFile.get(rel) ?? 0;
      if (prevBlocks >= maxBlocksPerFile) continue;

      blocksByFile.set(rel, prevBlocks + 1);
      roundBlocks += 1;
      totalBlocksAllRounds += 1;
      return {
        block: true,
        targetPath: rel,
        reason: [
          `[repair-repro-before-edit] Hold before editing production file \`${rel}\`: no failing executable reproduction has run for \`${stem}\` yet in this repair round.`,
          'Before modifying production code to satisfy a review finding:',
          '1. Re-read the governing clause in the specification (including override, boundary, and exception rules) to verify whether the reviewer\'s claim is actually required.',
          `2. Write or run an executable reproduction test or workbench probe targeting \`${rel}\` that demonstrates the failure against the specification (test and workbench edits are never blocked).`,
          '3. If the current implementation already complies with the specification, do NOT edit production code — reject the off-spec finding via `rejected_findings: [{ "finding": <number>, "requirement": "<exact words from the spec>" }]`.',
        ].join('\n'),
      };
    }
    return null;
  }

  function checkToolCall({ cwd, toolName, pathVal = null, command = '', verifiedTail = false } = {}) {
    if (!active || !cwd) return null;
    if (toolName === 'edit' || toolName === 'write') {
      if (!pathVal) return null;
      const res = resolveInsideCheckout(cwd, String(pathVal));
      if (!res.ok || !res.relPath) return null; // Outside checkout (e.g. workbench probe) -> always allowed!
      return checkCandidatePaths(cwd, [res.relPath.replaceAll('\\', '/')]);
    }
    if ((toolName === 'bash' || toolName === 'shell') && command) {
      const written = extractBashWrittenProductionPaths(cwd, command);
      if (written.length > 0) {
        return checkCandidatePaths(cwd, written, verifiedTail);
      }
    }
    return null;
  }

  function observeCommandResult({
    cwd = null,
    command = '',
    exitCode = 0,
    isError = false,
    // Only fall back to shell status for probes without a test observation.
    testPassed = exitCode === 0 && !isError,
    outputText = '',
  } = {}) {
    if (!active || !isTestOrProbeCommand(command) || testPassed === null) return;

    if (testPassed) {
      roundPassingProbes += 1;
      return;
    }

    // Ignore pure command typos that did not execute code/assertions
    const out = String(outputText ?? '');
    if (RE_SHELL_INFRA_TYPO.test(out) && !RE_RUNTIME_FAILURE_SIGNAL.test(out)) {
      return;
    }

    roundFailingProbes += 1;
    let matchedSpecific = false;
    const combined = `${command}\n${out.slice(0, 12_000)}`;

    for (const m of combined.matchAll(/\b([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6})\b/g)) {
      const token = m[1].replaceAll('\\', '/');
      if (cwd) {
        const res = resolveInsideCheckout(cwd, token);
        if (res.ok && res.relPath) {
          const rel = res.relPath.replaceAll('\\', '/');
          if (isProductionCheckoutSourcePath(rel)) {
            reproducedStems.add(productionModuleStem(rel));
            const dirSeg = posix.basename(posix.dirname(rel)).toLowerCase();
            if (dirSeg && dirSeg !== '.' && dirSeg !== 'src' && dirSeg !== 'lib') {
              reproducedStems.add(`pkg:${dirSeg}`);
            }
            matchedSpecific = true;
          } else if (isBaselineTestFilePath(rel)) {
            for (const st of extractImportedStemsFromTest(cwd, rel)) {
              reproducedStems.add(st);
              matchedSpecific = true;
            }
          }
          continue;
        }
      }
      const fallbackStem = productionModuleStem(token);
      if (fallbackStem.length >= 2) {
        reproducedStems.add(fallbackStem);
        matchedSpecific = true;
      }
    }

    // Go package targets like `go test ./cmd/...` or `go test ./v1/bundle`
    for (const gm of String(command).matchAll(/(?:^|\s)\.\.?\/([A-Za-z0-9_/-]+)/g)) {
      const lastSeg = posix.basename(gm[1].replace(/\/\.\.\.$/, '')).toLowerCase();
      if (lastSeg && lastSeg.length >= 2) {
        reproducedStems.add(lastSeg);
        reproducedStems.add(`pkg:${lastSeg}`);
        matchedSpecific = true;
      }
    }

    if (!matchedSpecific) {
      reproducedStems.add('*');
    }
  }

  function getCurrentRoundStats() {
    return {
      active,
      round: currentRound,
      blocksDelivered: roundBlocks,
      failingProbes: roundFailingProbes,
      passingProbes: roundPassingProbes,
      firstProdEditWasReproduced,
      reproducedStems: [...reproducedStems].sort(),
    };
  }

  function getState() {
    flushRoundToHistory();
    return {
      active,
      currentRound,
      totalBlocks: totalBlocksAllRounds,
      currentRoundStats: getCurrentRoundStats(),
      rounds: [...roundHistory],
    };
  }

  return {
    reset,
    beginRepairRound,
    endRepairRound,
    checkToolCall,
    observeCommandResult,
    getCurrentRoundStats,
    getState,
  };
}
