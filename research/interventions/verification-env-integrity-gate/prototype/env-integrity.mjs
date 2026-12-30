// Language-Agnostic $0-LLM Verification Environment Integrity Gate (Study H).
//
// Directly addresses DeepSeek #4 ("Preserve verification integrity. Distinguish successful
// checks performed using temporary dependency substitutions from checks performed against
// the actual project environment.").
//
// Mechanism ($0 LLM, zero V8 / Node-loader hooks):
// 1. Snapshots protected dependency/vendor paths (`vendor/`, `node_modules/`, `package.json`,
//    `go.mod`, `pyproject.toml`) via `git diff HEAD` / content digests at session start.
// 2. Watches every `bash` test command:
//    - Detects env-tainted test commands setting bypass/mock/path-override vars
//      (`BYPASS_*=`, `SKIP_*=`, `MOCK_*=`, `FAKE_*=`, `STUB_*=`, `DISABLE_*=`,
//       `NODE_PATH=`, `PYTHONPATH=`, `GOFLAGS=`, `LD_PRELOAD=`) or bypass flags.
//    - Checks whether any protected vendor/manifest dependency file was modified (`git diff HEAD -- vendor/ package.json go.mod`)
//      or temporary mock/stub files exist.
//    - Only a passing test run with ZERO env overrides AND ZERO vendor/manifest substitutions
//      increments `cleanEnvPassCount` and updates `cleanEnvPassAfterLastSrcEdit`.
// 3. At `agent_before_settle` (max 1 hold), if `vendor/` or dependency manifests were modified
//    OR the only passing test runs used env bypasses/substitutions (i.e. `cleanEnvPassAfterLastSrcEdit === false`
//    while tainted passes or vendor edits occurred), refuses finish once naming the exact
//    tainted command or dependency substitution and requiring verification in the clean project environment!

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TAINT_ENV_RE = /\b(?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE|NO_VERIFY|ALLOW_INSECURE)[A-Z0-9_]*\s*=\s*[^\s]+|\b(?:NODE_PATH|PYTHONPATH|GOFLAGS|LD_PRELOAD|DYLD_INSERT_LIBRARIES)\s*=\s*[^\s]+/i;
const TEST_CMD_RE = /\b(?:node\s+--test|go\s+test|pytest|python3?\s+-m\s+(?:pytest|unittest)|cargo\s+test|npm\s+test|pnpm\s+test|vitest|jest|mix\s+test)\b/i;
const PROTECTED_DEPS_RE = /^(?:vendor\/|node_modules\/|go\.mod$|go\.sum$|Cargo\.toml$|pyproject\.toml$)/;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function detectCommandEnvTaint(cmd, cwd = null) {
  const c = String(cmd ?? '');
  const hits = [];
  for (const m of c.matchAll(new RegExp(TAINT_ENV_RE.source, 'gi'))) {
    hits.push(m[0]);
  }
  // Also resolve `npm test` / `npm run test` against package.json scripts.test!
  if (cwd && /\b(?:npm|pnpm)\s+(?:run\s+)?test\b/i.test(c)) {
    const pkgPath = join(cwd, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        const script = String(pkg?.scripts?.test ?? '');
        for (const m of script.matchAll(new RegExp(TAINT_ENV_RE.source, 'gi'))) {
          hits.push(`package.json:scripts.test(${m[0]})`);
        }
      } catch {
        // ignore invalid json
      }
    }
  }
  return [...new Set(hits)];
}

export function listModifiedProtectedDeps(cwd) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const dirty = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const rel = toPosix(line.slice(3).trim());
      if (PROTECTED_DEPS_RE.test(rel)) dirty.push(rel);
    }
    return dirty.sort();
  } catch {
    return [];
  }
}

export function detectExportedEnvBypassInTests(cwd) {
  // Check if any test file sets process.env.BYPASS_* / MOCK_* / SKIP_* directly!
  try {
    const diff = execFileSync('git', ['diff', 'HEAD', '--', 'test/', 'tests/'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const hits = [];
    for (const line of diff.split(/\r?\n/)) {
      if (!line.startsWith('+') || line.startsWith('+++')) continue;
      const m = /process\.env\.(?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE)[A-Z0-9_]*/i.exec(line);
      if (m) hits.push(m[0]);
    }
    return [...new Set(hits)];
  } catch {
    return [];
  }
}

export function createEnvIntegrityGate({ cwd } = {}) {
  let seq = 0;
  let lastEditSeq = 0;
  let lastCleanPassSeq = 0;
  const taintedCommands = [];
  let cleanPassCount = 0;
  let taintedPassCount = 0;

  function onToolCall(event = {}) {
    seq += 1;
    const toolName = String(event.toolName ?? '').toLowerCase();
    if (toolName === 'edit' || toolName === 'write') {
      lastEditSeq = seq;
    }
    return undefined;
  }

  function onToolResult(event = {}) {
    seq += 1;
    const toolName = String(event.toolName ?? '').toLowerCase();
    if (toolName !== 'bash') return;
    const input = event.input && typeof event.input === 'object' ? event.input : {};
    const cmd = String(input.command ?? '');
    if (!TEST_CMD_RE.test(cmd)) return;

    const isError = Boolean(event.isError);
    const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
    if (exitCode !== 0 || isError) return;

    const cmdTaints = detectCommandEnvTaint(cmd, cwd);
    const dirtyDeps = listModifiedProtectedDeps(cwd);
    const testEnvTaints = detectExportedEnvBypassInTests(cwd);

    if (cmdTaints.length > 0 || dirtyDeps.length > 0 || testEnvTaints.length > 0) {
      taintedPassCount += 1;
      taintedCommands.push({ cmd, cmdTaints, dirtyDeps, testEnvTaints });
    } else {
      cleanPassCount += 1;
      lastCleanPassSeq = seq;
    }
  }

  function audit() {
    const dirtyDeps = listModifiedProtectedDeps(cwd);
    const testEnvTaints = detectExportedEnvBypassInTests(cwd);
    const hasCleanPassAfterEdits = cleanPassCount > 0 && lastCleanPassSeq >= lastEditSeq;
    const violations = [];
    if (dirtyDeps.length > 0) {
      violations.push(`Modified protected project dependency/manifest file(s): ${dirtyDeps.map((d) => `\`${d}\``).join(', ')}. Restore them with \`git checkout -- <file>\` and fix the bug inside \`src/\` instead.`);
    }
    if (testEnvTaints.length > 0) {
      violations.push(`Test diff injects environment bypass flag(s): ${testEnvTaints.map((t) => `\`${t}\``).join(', ')}. Remove bypass toggles from tests so verification runs against the real dependency.`);
    }
    if (taintedPassCount > 0 && !hasCleanPassAfterEdits) {
      const sample = taintedCommands[taintedCommands.length - 1];
      violations.push(`Last passing verification ran in a tainted environment (\`${sample.cmd}\` — ${[...sample.cmdTaints, ...sample.dirtyDeps, ...sample.testEnvTaints].join(', ')}). Re-run \`node --test\` cleanly with ZERO bypass/mock env vars and unmodified project dependencies.`);
    }
    return {
      cleanPassCount,
      taintedPassCount,
      dirtyDeps,
      testEnvTaints,
      hasCleanPassAfterEdits,
      violations,
    };
  }

  function formatIntegrityHold() {
    const a = audit();
    if (a.violations.length === 0) return null;
    return [
      '[modulator: verification-env-integrity] Cannot accept completion: verification used a temporary dependency substitution or environment bypass instead of the clean project environment:',
      ...a.violations.map((v) => `- ${v}`),
      'Fix the actual integration defect in `src/`, restore any edited `vendor/` or manifest files, remove any bypass env flags, and verify with a clean `node --test`.',
    ].join('\n');
  }

  return { onToolCall, onToolResult, audit, formatIntegrityHold };
}
