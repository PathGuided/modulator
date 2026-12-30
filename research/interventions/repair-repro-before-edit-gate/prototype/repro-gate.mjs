// Language-Agnostic $0-LLM Pre-Edit Executable Reproduction Gate for Repair Rounds (Study D).
//
// Directly addresses Finding #1 (builder edits production code before running a failing
// reproduction in 11/12 repair rounds; prose instruction alone fails).
//
// Mechanism ($0 LLM, zero V8 / Node-loader hooks):
// - Watches `tool_call` and `tool_result` events during a repair session.
// - Tracks which source modules (`src/...`) have been exercised by a FAILING test/probe run
//   (non-zero exit code / error on a test or probe command) BEFORE edits to that module.
// - When the builder attempts `edit` or `write` on a production source file (`src/...`) whose
//   module has NOT yet been reproduced by a failing check, deterministically blocks the tool
//   call once (`{ block: true, reason }`), requiring an executable failing reproduction against
//   SPEC.md first (or an explicit dispute if current code already satisfies SPEC.md).

import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isProductionSourcePath(relPath) {
  const p = toPosix(relPath);
  if (!p) return false;
  if (/(?:^|\/)(?:test|tests|__tests__|spec|specs)\//i.test(p)) return false;
  if (/\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p)) return false;
  if (/(?:^|\/)(?:SPEC|README)\.md$/i.test(p)) return false;
  return /^(?:src|lib|pkg|cmd|internal|app)\//.test(p) || /\.(?:mjs|js|cjs|ts|tsx|py|go|rs|rb|java|ex|exs)$/.test(p);
}

export function isTestOrProbeCommand(cmd) {
  const c = String(cmd ?? '');
  return /\b(?:node\s+--test|node\s+-e|node\s+['"]?[^|&;]*(?:test|repro|probe|check)|go\s+test|pytest|python3?\s+-m\s+(?:pytest|unittest)|cargo\s+test|npm\s+test|pnpm\s+test|vitest|jest|mix\s+test|rspec|mvn\s+test)\b/i.test(c);
}

function moduleStem(relPath) {
  const base = basename(toPosix(relPath)).replace(/\.(?:test|spec)\.[a-z]+$/i, '').replace(/\.[a-z]+$/i, '');
  return base.toLowerCase();
}

function extractReferencedPathsFromText(text) {
  const found = new Set();
  for (const m of String(text ?? '').matchAll(/\b((?:src|lib|pkg|cmd|internal|app|test|tests)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)\b/g)) {
    found.add(toPosix(m[1]));
  }
  return [...found];
}

function extractImportedStems(cwd, testRelPath) {
  const stems = new Set([moduleStem(testRelPath)]);
  const abs = join(cwd, testRelPath);
  if (!existsSync(abs)) return stems;
  const txt = readFileSync(abs, 'utf8');
  for (const m of txt.matchAll(/(?:from|import|require)\s*\(?['"]([^'"]+)['"]/g)) {
    const target = toPosix(m[1]);
    if (target.startsWith('.') || target.includes('/')) {
      stems.add(moduleStem(target));
    }
  }
  return stems;
}

function extractBashWrittenSrcPaths(cmd) {
  const c = String(cmd ?? '');
  const targets = new Set();
  // Shell redirections: `> src/foo.mjs`, `>> src/foo.mjs`, `tee src/foo.mjs`
  for (const m of c.matchAll(/(?:>>?|\btee\b(?:\s+-a)?)\s+['"]?([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)['"]?/g)) {
    if (isProductionSourcePath(m[1])) targets.add(toPosix(m[1]));
  }
  // In-place editors / script writers: `sed -i ... src/foo.mjs`, `writeFileSync('src/foo.mjs'`
  if (/\b(?:sed\s+-i|perl\s+-pi|writeFileSync|writeFile|open\s*\([^)]*['"][wa])/.test(c)) {
    for (const m of c.matchAll(/['"\s]((?:src|lib|pkg|cmd|internal|app)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)['"\s)]?/g)) {
      if (isProductionSourcePath(m[1])) targets.add(toPosix(m[1]));
    }
  }
  return [...targets];
}

/**
 * Create a `$0` deterministic per-module pre-edit reproduction gate for one repair session.
 */
export function createReproBeforeEditGate({ cwd, maxBlocksPerFile = 1 } = {}) {
  const reproducedStems = new Set();
  const blocksByFile = new Map();
  let totalBlocks = 0;
  let totalFailingProbes = 0;
  let totalPassingProbes = 0;
  let firstProdEditWasReproduced = null;
  let sawAnyProdEdit = false;

  function normalizeTarget(rawPath) {
    if (!rawPath) return '';
    const abs = resolve(cwd, String(rawPath));
    const rel = toPosix(relative(cwd, abs));
    return rel.startsWith('..') ? toPosix(rawPath) : rel;
  }

  function checkTargets(relTargets) {
    for (const rel of relTargets) {
      if (!isProductionSourcePath(rel)) continue;
      const stem = moduleStem(rel);
      const hasRepro = reproducedStems.has(stem) || reproducedStems.has('*');
      if (!sawAnyProdEdit) {
        sawAnyProdEdit = true;
        firstProdEditWasReproduced = hasRepro;
      }
      if (hasRepro) continue;

      const prevBlocks = blocksByFile.get(rel) ?? 0;
      if (prevBlocks >= maxBlocksPerFile) continue;

      blocksByFile.set(rel, prevBlocks + 1);
      totalBlocks += 1;
      return {
        block: true,
        reason: [
          `[modulator: repro-before-edit] Blocked premature production edit to \`${rel}\`: no failing executable reproduction has been observed for \`${stem}\` yet in this repair round.`,
          'Before editing this production file:',
          '1. Re-read the relevant section of `SPEC.md` (including all override/exception clauses) to verify whether the reviewer finding is actually valid.',
          `2. Run a failing reproduction command or test targeting \`${rel}\` (e.g., \`node --test\` or \`node -e "..."\`) that demonstrates the defect against \`SPEC.md\`.`,
          '3. If the current implementation already satisfies `SPEC.md` (no failing reproduction exists), do NOT edit this file — keep the spec-compliant behavior and explain the dispute in your final response.',
        ].join('\n'),
      };
    }
    return undefined;
  }

  function onToolCall(event = {}) {
    const toolName = String(event.toolName ?? '').toLowerCase();
    const input = event.input && typeof event.input === 'object' ? event.input : {};
    if (toolName === 'edit' || toolName === 'write') {
      const rel = normalizeTarget(input.path ?? input.file_path ?? input.file ?? '');
      return checkTargets([rel]);
    }
    if (toolName === 'bash') {
      const written = extractBashWrittenSrcPaths(input.command ?? '').map(normalizeTarget);
      if (written.length > 0) return checkTargets(written);
    }
    return undefined;
  }

  function onToolResult(event = {}) {
    const toolName = String(event.toolName ?? '').toLowerCase();
    if (toolName !== 'bash') return;
    const input = event.input && typeof event.input === 'object' ? event.input : {};
    const cmd = String(input.command ?? '');
    if (!isTestOrProbeCommand(cmd)) return;

    const isError = Boolean(event.isError);
    const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
    const text = Array.isArray(event.content)
      ? event.content.map((b) => b?.text ?? '').join('\n')
      : String(event.content ?? '');

    if (exitCode !== 0 || isError) {
      // Ignore shell syntax / command-not-found errors that are not actual code failures
      if (/command not found|SyntaxError: Unexpected/i.test(text) && !/AssertionError|ERR_ASSERTION|FAIL|not ok/i.test(text)) {
        return;
      }
      totalFailingProbes += 1;
      const refs = [
        ...extractReferencedPathsFromText(cmd),
        ...extractReferencedPathsFromText(text),
      ];
      let matchedSpecific = false;
      for (const r of refs) {
        if (isProductionSourcePath(r)) {
          reproducedStems.add(moduleStem(r));
          matchedSpecific = true;
        } else {
          for (const st of extractImportedStems(cwd, r)) {
            reproducedStems.add(st);
            matchedSpecific = true;
          }
        }
      }
      // Fallback: extract inline import stems from `node -e "...import('./src/core/foo.mjs')..."`
      for (const m of cmd.matchAll(/([A-Za-z0-9_-]+)\.(?:mjs|js|ts|py|go|rs)/g)) {
        reproducedStems.add(m[1].toLowerCase());
        matchedSpecific = true;
      }
      if (!matchedSpecific) {
        // Generic failing probe with no identifiable path unlocks via wildcard
        reproducedStems.add('*');
      }
    } else {
      totalPassingProbes += 1;
    }
  }

  function stats() {
    return {
      totalBlocks,
      totalFailingProbes,
      totalPassingProbes,
      reproducedStems: [...reproducedStems].sort(),
      firstProdEditWasReproduced,
    };
  }

  return { onToolCall, onToolResult, stats };
}
