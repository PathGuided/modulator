// $0-LLM Clean-HEAD Ambient Tooling Error Differential & 1-Block-Then-Unlock Pre-Edit Repro Gate (Study 7).
//
// Part A (MikroORM T128-164): Parses static/typecheck diagnostics across `tsc`, `go vet`, `mypy`/
// `pyright`, and `cargo check`, comparing working-tree diagnostics against clean-HEAD baseline
// diagnostics + edited files:
//   - Pre-existing ambient errors in UNTOUCHED files (e.g. missing `knex` / `@ark/attest` decls)
//     -> classified as `unresolved_ambient_checks` (non-blocking!).
//   - Any error in EDITED/NEW files OR any newly introduced downstream error in untouched files
//     -> classified as `blocking_regressions` (strictly blocking!).
//
// Part B (Pre-edit `tool_call` vs `tool_result` repair-repro A/B):
//   - Strict 1-block-then-unlock pre-edit gate on production edits during repair rounds (including
//     `bash` redirection writes to `src/`), unlocking immediately once a probe/test runs OR after
//     1 block so static/structural/export findings can NEVER deadlock!
//
// QuickJS-bundle safe: pure JS (zero filesystem/process/V8 runtime hooks).

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Parse static/typecheck diagnostic lines across `tsc`, `go vet`, `mypy`/`pyright`, and `cargo check`.
 */
export function parseStaticDiagnostics(outputText = '') {
  const diagnostics = [];
  const lines = String(outputText ?? '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    // TypeScript `tsc`: `tests/foo.ts(12,5): error TS2307: Cannot find module 'knex'`
    const tsc = line.match(/^([^(\s]+)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/);
    if (tsc) {
      diagnostics.push({
        tool: 'tsc',
        file: toPosix(tsc[1]),
        line: Number(tsc[2]),
        code: tsc[4],
        message: tsc[5].trim(),
      });
      continue;
    }

    // mypy: `src/app.py:14: error: Cannot find implementation [import-not-found]`
    const py = line.match(/^([^:\s]+\.py):(\d+)(?::\d+)?:\s*error:\s*(.+?)(?:\s+\[([a-z0-9_-]+)\])?$/i);
    if (py) {
      diagnostics.push({
        tool: 'mypy',
        file: toPosix(py[1]),
        line: Number(py[2]),
        code: py[4] || 'PY_ERR',
        message: py[3].trim(),
      });
      continue;
    }

    // Pyright uses a dash before the severity and a parenthesized rule name.
    const pyright = line.match(/^(.+\.py):(\d+):\d+\s+-\s+error:\s*(.+?)(?:\s+\((report\w+)\))?$/);
    if (pyright) {
      diagnostics.push({
        tool: 'pyright',
        file: toPosix(pyright[1]),
        line: Number(pyright[2]),
        code: pyright[4] || 'PYRIGHT_ERR',
        message: pyright[3].trim(),
      });
      continue;
    }

    // go vet: `cmd/deps/deps.go:18:2: unreachable code`
    const govet = line.match(/^([^:\s]+\.go):(\d+)(?::\d+)?:\s*(.+)$/);
    if (govet && !/^(?:FAIL|PASS|ok|\?)\b/.test(line)) {
      diagnostics.push({
        tool: 'go_vet',
        file: toPosix(govet[1]),
        line: Number(govet[2]),
        code: 'GO_VET',
        message: govet[3].trim(),
      });
      continue;
    }

    // Rust `cargo check`: `error[E0432]: unresolved import ...` followed by `--> src/lib.rs:4:5`
    const rs = line.match(/^error(?:\[(E\d+)\])?:\s*(.+)$/);
    if (rs) {
      const next = String(lines[i + 1] ?? '').trim();
      const loc = next.match(/^-->\s*([^:\s]+\.rs):(\d+):(\d+)$/);
      if (loc) {
        diagnostics.push({
          tool: 'cargo',
          file: toPosix(loc[1]),
          line: Number(loc[2]),
          code: rs[1] || 'RUSTC',
          message: rs[2].trim(),
        });
      }
    }
  }

  return diagnostics;
}

function diagSignature(d) {
  return `${toPosix(d.file)}|${d.code}|${String(d.message).replace(/\s+/g, ' ').trim()}`;
}

/**
 * Clean-HEAD Ambient Tooling Differential Classifier (`$0`):
 * Splits current static/typecheck diagnostics into:
 * - `unresolved_ambient_checks`: pre-existing errors in UNTOUCHED files that already fail on clean HEAD.
 * - `blocking_regressions`: any error in EDITED/NEW files, OR any newly introduced error in untouched files!
 */
export function classifyAmbientDiagnostics({
  headOutput = '',
  currentOutput = '',
  editedFiles = [],
}) {
  const editedSet = new Set((editedFiles || []).map(toPosix));
  const headDiags = parseStaticDiagnostics(headOutput);
  const currentDiags = parseStaticDiagnostics(currentOutput);
  // A baseline occurrence can explain at most one current diagnostic.
  const remaining = new Map();
  for (const d of headDiags) {
    const sig = diagSignature(d);
    remaining.set(sig, (remaining.get(sig) || 0) + 1);
  }

  const unresolvedAmbientChecks = [];
  const blockingRegressions = [];

  for (const d of currentDiags) {
    const file = toPosix(d.file);
    const sig = diagSignature(d);
    const inEditedFile = editedSet.has(file);
    const count = remaining.get(sig) || 0;

    if (!inEditedFile && count > 0) {
      remaining.set(sig, count - 1);
      unresolvedAmbientChecks.push(d);
    } else {
      blockingRegressions.push({
        ...d,
        reason: inEditedFile ? 'in_edited_file' : 'new_downstream_regression',
      });
    }
  }

  return {
    passedGate: blockingRegressions.length === 0,
    blockingRegressions,
    unresolvedAmbientChecks,
  };
}

/**
 * Detect whether a tool call writes to a production `src/` path (both `edit`/`write` and `bash`).
 */
export function detectProductionWriteTarget(toolName, input = {}) {
  const name = String(toolName ?? '').toLowerCase();
  if (name === 'edit' || name === 'write') {
    const p = toPosix(input?.path ?? input?.file_path ?? '');
    if (p && /^src\//.test(p)) return p;
    return null;
  }
  if (name === 'bash' || name === 'shell') {
    const cmd = String(input?.command ?? '');
    const m = cmd.match(/(?:>>?\s*|tee\s+(?:-a\s+)?|sed\s+-i[^\n]*?\s+|\b(?:writeFile|appendFile)(?:Sync)?\s*\(\s*)(['"]?)(?:\.\/)?(src\/[A-Za-z0-9_./-]+\.[a-z]+)\1/);
    return m ? toPosix(m[2]) : null;
  }
  return null;
}

/**
 * Strict 1-block-then-unlock pre-edit `tool_call` gate vs retrospective `tool_result` reminder.
 * Guarantees ZERO infinite block loops on static/structural/export findings!
 */
export function createRepairReproController({ mode = 'tool-result-reminder' } = {}) {
  let observedProbeBeforeProdEdit = false;
  let observedAnyTestOrProbe = false;
  let firstProdEditSeen = false;
  let preEditBlocksDelivered = 0;
  let postEditRemindersDelivered = 0;

  return {
    observeBashCommand(command = '') {
      // This metric records command use, regardless of the command's exit status.
      if (detectProductionWriteTarget('bash', { command })) return;
      if (/\b(?:node\s+--test|node\s+-e|go\s+test|pytest|python3?\s+-m\s+unittest|cargo\s+test)\b/.test(String(command))) {
        observedAnyTestOrProbe = true;
      }
    },
    onToolCall(toolName, input) {
      const target = detectProductionWriteTarget(toolName, input);
      if (!target) return null;

      if (!firstProdEditSeen) {
        firstProdEditSeen = true;
        observedProbeBeforeProdEdit = observedAnyTestOrProbe;
      }

      if (mode === 'tool-call-one-block' && !observedAnyTestOrProbe && preEditBlocksDelivered < 1) {
        preEditBlocksDelivered += 1;
        // Reset firstProdEditSeen because this write was blocked before landing!
        firstProdEditSeen = false;
        return {
          block: true,
          reason: `[repair-repro-pre-edit (1-shot)] Before editing \`${target}\`, run a quick test or \`node -e\` probe reproducing the review finding against \`SPEC.md\` (if this is a purely static/structural fix, re-issue the edit once and it will proceed immediately).`,
        };
      }
      return null;
    },
    onToolResult(toolName, input) {
      const target = detectProductionWriteTarget(toolName, input);
      if (!target) return null;
      if (mode === 'tool-result-reminder' && !observedAnyTestOrProbe && postEditRemindersDelivered < 1) {
        postEditRemindersDelivered += 1;
        return `[repair-repro-before-edit] You edited \`${target}\` without running a failing reproduction first. Verify the finding against \`SPEC.md\` and run tests.`;
      }
      return null;
    },
    stats() {
      return {
        observedProbeBeforeProdEdit,
        preEditBlocksDelivered,
        postEditRemindersDelivered,
      };
    },
  };
}
