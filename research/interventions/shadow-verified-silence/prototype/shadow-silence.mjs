// Language-Agnostic Shadow-Verified Silence prototype (v2).
//
// Zero V8 / Node-loader dependencies: relies solely on language-agnostic primitives that port
// across JS/TS, Go, Python, Rust, C, Java, and Elixir:
// 1. `git diff` changed files & modified symbols
// 2. Cross-file import / reference & string-seam sweep across the workspace
// 3. `diff_sha256`-keyed background execution of discovered affected tests (unit + integration)
// 4. Finish-time dynamic suppression:
//    - If affected shadow tests exist and PASS -> suppress ALL buffered static suspicions (0B, 0 holds)
//    - If ANY shadow affected test FAILS (or 0 affected tests cover an edited file with unread callers)
//      -> hold ONCE at finish with exact failing test + unread downstream caller proof.

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createBackgroundJob } from '../../background-trajectory-facts/prototype/background-job.mjs';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.venv', 'venv']);
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.rb', '.ex', '.exs', '.java']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isTestFile(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p);
}

export function walkWorkspaceFiles(cwd) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        out.push(toPosix(relative(cwd, abs)));
      }
    }
  };
  walk(cwd);
  return out.sort();
}

export function computeDiffSha(cwd) {
  const h = createHash('sha256');
  try {
    h.update(execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    h.update('\0');
    h.update(execFileSync('git', ['diff', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    h.update(String(Date.now()));
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * Build a language-agnostic reverse dependency graph over workspace source & test files
 * using relative import/include resolution + exported symbol reference matching.
 */
export function buildDependencyGraph(cwd) {
  const files = walkWorkspaceFiles(cwd);
  const fileSet = new Set(files);
  const contents = new Map();
  const exportsByFile = new Map();
  const importsByFile = new Map();
  const reverseDeps = new Map();

  for (const rel of files) {
    let text = '';
    try { text = readFileSync(join(cwd, rel), 'utf8'); } catch { continue; }
    contents.set(rel, text);
    importsByFile.set(rel, new Set());
    reverseDeps.set(rel, new Set());

    const syms = new Set();
    for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      syms.add(m[1]);
    }
    exportsByFile.set(rel, syms);
  }

  for (const rel of files) {
    const text = contents.get(rel) ?? '';
    const baseDir = dirname(rel);
    const deps = importsByFile.get(rel);

    // Relative import / require / from paths (portable across JS/TS/Python/etc.)
    for (const m of text.matchAll(/(?:from|import|require\()\s*['"](\.[^'"]+)['"]/g)) {
      const rawTarget = m[1];
      const joined = toPosix(relative(cwd, resolve(cwd, baseDir, rawTarget)));
      const candidates = [joined, `${joined}.mjs`, `${joined}.js`, `${joined}.ts`, `${joined}/index.mjs`, `${joined}/index.js`];
      for (const c of candidates) {
        if (fileSet.has(c)) {
          deps.add(c);
          reverseDeps.get(c)?.add(rel);
          break;
        }
      }
    }
  }

  return { files, contents, exportsByFile, importsByFile, reverseDeps };
}

/**
 * Transitively find all downstream non-test callers AND all affected test files
 * for one or more edited source files (handles barrel re-exports naturally).
 */
export function findTransitiveImpact(cwd, editedFiles) {
  const g = buildDependencyGraph(cwd);
  const visited = new Set(editedFiles.map(toPosix));
  const queue = [...visited];
  const downstreamSrc = new Set();
  const affectedTests = new Set();

  while (queue.length > 0) {
    const cur = queue.shift();
    for (const dep of g.reverseDeps.get(cur) ?? []) {
      if (visited.has(dep)) continue;
      visited.add(dep);
      if (isTestFile(dep)) {
        affectedTests.add(dep);
      } else {
        downstreamSrc.add(dep);
        queue.push(dep);
      }
    }
  }

  // Also include string-literal event/topic seam matches across non-test & test files
  const editedSeams = new Set();
  for (const f of editedFiles.map(toPosix)) {
    const text = g.contents.get(f) ?? '';
    for (const m of text.matchAll(/['"]([a-z][a-z0-9_-]*\.[a-z][a-z0-9_.-]*)['"]/g)) {
      editedSeams.add(m[1]);
    }
  }
  if (editedSeams.size > 0) {
    const prefixes = new Set([...editedSeams].map((s) => `${s.split('.')[0]}.`));
    for (const rel of g.files) {
      if (editedFiles.includes(rel)) continue;
      const text = g.contents.get(rel) ?? '';
      for (const pref of prefixes) {
        if (text.includes(`"${pref}`) || text.includes(`'${pref}`)) {
          if (isTestFile(rel)) affectedTests.add(rel);
          else {
            downstreamSrc.add(rel);
            for (const t of g.reverseDeps.get(rel) ?? []) {
              if (isTestFile(t)) affectedTests.add(t);
            }
          }
        }
      }
    }
  }

  return {
    downstreamSrc: [...downstreamSrc].sort(),
    affectedTests: [...affectedTests].sort(),
    graph: g,
  };
}

/**
 * Language-agnostic static suspicion scanner for an edited source file.
 * Mirrors common post-edit static guard rules:
 * 1. Downstream caller contract impact
 * 2. String-literal event/topic seam change
 * 3. Newly added throw / error path
 * 4. Dynamic SQL / filesystem path sink interpolation
 */
export function detectStaticSuspicions(cwd, editedFile) {
  const rel = toPosix(editedFile);
  const abs = join(cwd, rel);
  if (!existsSync(abs) || isTestFile(rel)) return [];
  const src = readFileSync(abs, 'utf8');
  const suspicions = [];

  const impact = findTransitiveImpact(cwd, [rel]);
  if (impact.downstreamSrc.length > 0) {
    suspicions.push({
      rule: 'caller-contract-guard',
      file: rel,
      detail: `${rel} has ${impact.downstreamSrc.length} downstream dependent(s): ${impact.downstreamSrc.slice(0, 4).join(', ')}`,
      targets: impact.downstreamSrc.slice(0, 6),
    });
  }

  const topics = [...src.matchAll(/['"]([a-z][a-z0-9_-]*\.[a-z][a-z0-9_.-]*)['"]/g)].map((m) => m[1]);
  if (topics.length > 0) {
    suspicions.push({
      rule: 'seam-string-guard',
      file: rel,
      detail: `${rel} references cross-module topic/seam literal(s): ${[...new Set(topics)].slice(0, 3).join(', ')}`,
      targets: impact.downstreamSrc.slice(0, 6),
    });
  }

  if (/\bthrow\s+new\s+\w*Error\b/.test(src)) {
    suspicions.push({
      rule: 'exception-caller-guard',
      file: rel,
      detail: `${rel} throws an Error; verify callers handle thrown exceptions`,
      targets: impact.downstreamSrc.slice(0, 6),
    });
  }

  if (/\b(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}\$\{|\b(?:join|resolve)\s*\([^)]*\b(?:input|name|rel|file|path|key)\b/i.test(src)) {
    suspicions.push({
      rule: 'sink-safety-guard',
      file: rel,
      detail: `${rel} constructs a SQL or filesystem path expression; verify sanitization/containment`,
      targets: [rel],
    });
  }

  return suspicions;
}

export function formatMidEditStaticGuard(suspicions) {
  if (!suspicions || suspicions.length === 0) return '';
  return [
    '[static-guard] Potential post-edit risks detected:',
    ...suspicions.map((s) => `- [${s.rule}] ${s.detail}`),
    'Check downstream callers, seams, error handling, and sinks before finishing.',
  ].join('\n');
}

/**
 * Run all language-agnostic discovered affected tests in a single command.
 * (In polyglot deployments, `testCmd` adapts per stack pack: `node --test`, `pytest`, `go test`, etc.)
 */
export async function runShadowAffectedTests(cwd, editedFiles, { signal = null, timeoutMs = 15_000 } = {}) {
  const start = Date.now();
  const diffSha = computeDiffSha(cwd);
  const { downstreamSrc, affectedTests } = findTransitiveImpact(cwd, editedFiles);

  if (affectedTests.length === 0) {
    return {
      diffSha,
      affectedTests: [],
      downstreamSrc,
      passed: false,
      reason: 'no_affected_tests',
      failingOutput: '',
      elapsedMs: Date.now() - start,
    };
  }

  try {
    await execFileAsync(process.execPath, ['--test', ...affectedTests], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      signal: signal ?? undefined,
      env: { PATH: process.env.PATH, NO_COLOR: '1', NODE_NO_WARNINGS: '1' },
    });
    return {
      diffSha,
      affectedTests,
      downstreamSrc,
      passed: true,
      reason: 'all_affected_tests_passed',
      failingOutput: '',
      elapsedMs: Date.now() - start,
    };
  } catch (err) {
    const out = `${err.stdout ?? ''}\n${err.stderr ?? ''}`.trim();
    return {
      diffSha,
      affectedTests,
      downstreamSrc,
      passed: false,
      reason: 'affected_test_failed',
      failingOutput: out.slice(-1600),
      elapsedMs: Date.now() - start,
    };
  }
}

/**
 * Language-agnostic Shadow-Verified Silence controller:
 * - Buffers static suspicions silently during edits (0 mid-edit bytes).
 * - Runs background `diff_sha256`-keyed affected tests while the LLM keeps working.
 * - At finish: suppresses all buffered suspicions silently if affected tests PASS;
 *   holds once with exact failing test + unread downstream caller proof if affected tests FAIL.
 */
export function createShadowVerifiedSilenceController({ cwd, debounceMs = 15 } = {}) {
  const editedFiles = new Set();
  const bufferedByFile = new Map();
  const stats = { aborted: 0, errors: 0 };
  const job = createBackgroundJob(stats);
  let lastSnapshot = null;

  const scheduleRun = () => {
    const files = [...editedFiles];
    if (files.length === 0) return;
    const key = computeDiffSha(cwd);
    if (lastSnapshot && lastSnapshot.diffSha === key) return;
    job.start(key, debounceMs, async (sig) => {
      const snap = await runShadowAffectedTests(cwd, files, { signal: sig });
      lastSnapshot = snap;
      return snap;
    });
  };

  return {
    onEdit(filePath) {
      const rel = toPosix(filePath);
      if (isTestFile(rel)) return;
      editedFiles.add(rel);
      const sus = detectStaticSuspicions(cwd, rel);
      bufferedByFile.set(rel, sus);
      scheduleRun();
    },

    async evaluateAtFinish({ readFiles = new Set(), waitMs = 15_000 } = {}) {
      const files = [...editedFiles];
      const allBuffered = [...bufferedByFile.values()].flat();
      if (files.length === 0) {
        return { hold: false, suppressed: 0, totalBuffered: 0, cacheHit: true, finishWaitMs: 0, reason: null, snapshot: null };
      }

      const waitStart = Date.now();
      const currentSha = computeDiffSha(cwd);
      let snap = null;
      let cacheHit = false;
      if (lastSnapshot && lastSnapshot.diffSha === currentSha) {
        snap = lastSnapshot;
        cacheHit = true;
      } else {
        snap = await job.finish(currentSha, waitMs, async (sig) => {
          const res = await runShadowAffectedTests(cwd, files, { signal: sig });
          lastSnapshot = res;
          return res;
        });
        cacheHit = Boolean(snap && snap.diffSha === currentSha && Date.now() - waitStart < 25);
      }
      if (!snap || snap.diffSha !== currentSha) {
        snap = await runShadowAffectedTests(cwd, files);
        lastSnapshot = snap;
        cacheHit = false;
      }
      const finishWaitMs = Date.now() - waitStart;

      // Dynamic silence rule: affected tests exist and ALL pass -> suppress every static alarm silently!
      if (snap.passed && snap.affectedTests.length > 0) {
        return {
          hold: false,
          suppressed: allBuffered.length,
          totalBuffered: allBuffered.length,
          cacheHit,
          finishWaitMs,
          reason: null,
          snapshot: snap,
        };
      }

      // Otherwise hold once with exact dynamic failure + unread downstream caller locations
      const unreadDownstream = snap.downstreamSrc.filter((f) => !readFiles.has(f));
      const lines = [
        '[modulator: shadow-verified-check] Background verification found an unresolved regression across affected modules:',
        `- Affected test suite (${snap.affectedTests.join(', ') || 'none'}): ${snap.reason}`,
      ];
      if (unreadDownstream.length > 0) {
        lines.push(`- Unread downstream caller(s): ${unreadDownstream.join(', ')}`);
      }
      if (allBuffered.length > 0) {
        lines.push(`- Buffered static suspicion(s): ${allBuffered.map((s) => `[${s.rule}] ${s.detail}`).slice(0, 4).join('; ')}`);
      }
      if (snap.failingOutput) {
        lines.push('- Failing test output:', '```', snap.failingOutput.slice(0, 900), '```');
      }
      lines.push('Inspect the failing downstream callers/tests, fix the integration regression, and re-run the affected tests.');

      return {
        hold: true,
        suppressed: 0,
        totalBuffered: allBuffered.length,
        cacheHit,
        finishWaitMs,
        reason: lines.join('\n'),
        snapshot: snap,
      };
    },

    dispose() {
      job.cancel();
    },
  };
}
