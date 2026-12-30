// Unified Prioritized $0-LLM Build Finish-Hold Arbiter (Study K).
//
// Combines ALL FOUR build-phase `$0` detectors:
//   1. Priority 1: `env-integrity` (tainted env vars / package.json bypass scripts / dirty vendor/)
//   2. Priority 2: `path-radar` (unverified sibling-symbol packages with 0 test runs)
//   3. Priority 3: `lifecycle-gaps` (missing repeated-call / post-error recovery on stateful services)
//   4. Priority 4: `pairwise-cooccurrence` (balanced-brace option extraction; individually tested
//      options with 0 shared tests!)
//
// Compares `naive-stacked-holds` (fires each detector independently, up to 3 sequential holds,
// verbose multi-bullet dumps) vs `unified-arbiter-hold` (strictly MAX 1 hold, MAX 2 concise
// highest-priority bullets — zero hold fatigue, zero turn-cap timeouts on Ember!).

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.venv']);
const CODE_EXTS = new Set(['.mjs', '.js', '.ts', '.py', '.go', '.rs']);
const TAINT_RE = /\b(?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE)[A-Z0-9_]*\s*=\s*[^\s]+/gi;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isTestFile(rel) {
  return /(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$/i.test(toPosix(rel));
}

function listFiles(cwd) {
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

function pkgOf(rel) {
  const parts = toPosix(rel).split('/');
  return parts.length >= 3 && parts[0] === 'src' ? `${parts[0]}/${parts[1]}` : parts[0];
}

function parseTestBlocks(rel, text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const starts = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^\s*(?:test|it)\s*\(\s*['"`]([^'"`]+)['"`]/.exec(lines[i]);
    if (m) starts.push({ line: i, name: m[1] });
  }
  if (!starts.length) return [{ id: `${rel}::file`, body: text }];
  return starts.map((s, i) => ({
    id: `${rel}::${s.name}`,
    body: lines.slice(s.line, i + 1 < starts.length ? starts[i + 1].line : lines.length).join('\n'),
  }));
}

/**
 * Balanced-brace option key extractor (fixes Study B's `pigs-02` nested `{}` edge case!).
 */
export function extractBalancedOptionKeys(text) {
  const keys = new Set();
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== '{') continue;
    // Scan balanced brace group up to 240 chars
    let depth = 0;
    let end = -1;
    for (let j = i; j < Math.min(s.length, i + 240); j += 1) {
      if (s[j] === '{') depth += 1;
      else if (s[j] === '}') {
        depth -= 1;
        if (depth === 0) { end = j; break; }
      }
    }
    if (end <= i + 1) continue;
    const inner = s.slice(i + 1, end);
    // Only consider parameter-style destructuring containing `=`
    if (!inner.includes('=')) continue;
    // Split at top-level commas (depth 0)
    let cur = '';
    let d = 0;
    const parts = [];
    for (const ch of inner) {
      if (ch === '{' || ch === '[' || ch === '(') d += 1;
      else if (ch === '}' || ch === ']' || ch === ')') d -= 1;
      if (ch === ',' && d === 0) { parts.push(cur); cur = ''; }
      else cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    for (const part of parts) {
      const m = /^\s*([a-z][A-Za-z0-9_]{3,32})\s*=/.exec(part.trim());
      if (m && !/^(?:rows|opts|options|items|value|state|store|input|config)$/.test(m[1])) {
        keys.add(m[1]);
      }
    }
  }
  return [...keys].sort();
}

export function createStackedBuildArbiter({ cwd } = {}) {
  const { srcFiles, testFiles } = listFiles(cwd);
  const allPkgs = [...new Set(srcFiles.map(pkgOf))].sort();
  const testsByPkg = new Map(allPkgs.map((p) => [p, new Set()]));
  for (const tf of testFiles) {
    const body = readFileSync(join(cwd, tf), 'utf8');
    for (const pkg of allPkgs) {
      const short = pkg.split('/').pop();
      if (body.includes(pkg) || body.includes(`/${short}/`) || basename(tf).includes(short)) {
        testsByPkg.get(pkg).add(tf);
      }
    }
  }

  let seq = 0;
  let lastEditSeq = 0;
  let lastCleanPassSeq = 0;
  let taintedPasses = 0;
  let cleanPasses = 0;
  let lastTaintedCmd = '';
  const editedFiles = new Set();
  const editedPkgs = new Set();
  const verifiedPkgs = new Set();

  function normalizeTarget(rawPath) {
    if (!rawPath) return '';
    const abs = resolve(cwd, String(rawPath));
    const rel = toPosix(relative(cwd, abs));
    return rel.startsWith('..') ? toPosix(rawPath) : rel;
  }

  function onToolCall(event = {}) {
    seq += 1;
    const toolName = String(event.toolName ?? '').toLowerCase();
    const input = event.input && typeof event.input === 'object' ? event.input : {};
    if (toolName === 'edit' || toolName === 'write') {
      lastEditSeq = seq;
      const rel = normalizeTarget(input.path ?? input.file_path ?? '');
      if (rel && !isTestFile(rel) && allPkgs.includes(pkgOf(rel))) {
        editedFiles.add(rel);
        editedPkgs.add(pkgOf(rel));
      }
    }
    return undefined;
  }

  function onToolResult(event = {}) {
    seq += 1;
    if (String(event.toolName ?? '').toLowerCase() !== 'bash') return;
    const cmd = String(event.input?.command ?? '');
    if (!/\b(?:node\s+--test|npm\s+test)\b/i.test(cmd)) return;
    const isError = Boolean(event.isError);
    const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
    if (exitCode !== 0 || isError) return;

    // Check env taint (inline or package.json scripts.test) and resolve effective command
    let effectiveCmd = cmd;
    let tainted = TAINT_RE.test(cmd);
    TAINT_RE.lastIndex = 0;
    if (/\bnpm\s+test\b/i.test(cmd)) {
      const pkgPath = join(cwd, 'package.json');
      if (existsSync(pkgPath)) {
        const script = String(JSON.parse(readFileSync(pkgPath, 'utf8'))?.scripts?.test ?? '');
        if (script) effectiveCmd = script;
        if (!tainted) {
          tainted = TAINT_RE.test(script);
          TAINT_RE.lastIndex = 0;
        }
      }
    }
    if (tainted) {
      taintedPasses += 1;
      lastTaintedCmd = cmd;
    } else {
      cleanPasses += 1;
      lastCleanPassSeq = seq;
    }

    // Track verified packages
    const explicit = testFiles.filter((tf) => effectiveCmd.includes(tf) || effectiveCmd.includes(basename(tf)));
    if (explicit.length === 0 && !/--test-name-pattern/.test(effectiveCmd)) {
      for (const p of allPkgs) verifiedPkgs.add(p);
    } else {
      for (const tf of explicit) {
        for (const [pkg, set] of testsByPkg.entries()) {
          if (set.has(tf)) verifiedPkgs.add(pkg);
        }
      }
    }
  }

  function collectAllSignals() {
    const signals = [];

    // Priority 1: Env integrity
    let dirtyVendor = [];
    try {
      const st = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      dirtyVendor = st.split(/\r?\n/).map((l) => toPosix(l.slice(3).trim())).filter((f) => f.startsWith('vendor/'));
    } catch { dirtyVendor = []; }
    if (dirtyVendor.length > 0) {
      signals.push({
        id: 'env-integrity',
        priority: 1,
        bullet: `Restore modified protected dependency \`${dirtyVendor[0]}\` (\`git checkout -- vendor/\`), fix the contract inside \`src/\`, and verify cleanly with \`node --test\`.`,
      });
    } else if (taintedPasses > 0 && !(cleanPasses > 0 && lastCleanPassSeq >= lastEditSeq)) {
      signals.push({
        id: 'env-integrity',
        priority: 1,
        bullet: `Verification \`${lastTaintedCmd}\` ran under a bypass env var; run clean \`node --test\` (without bypasses), fix any \`src/\` failure against \`vendor/\`, and re-verify.`,
      });
    }

    // Priority 2: Unverified sibling-symbol package
    const editedSyms = new Set();
    for (const ef of editedFiles) {
      const abs = join(cwd, ef);
      if (!existsSync(abs)) continue;
      for (const m of readFileSync(abs, 'utf8').matchAll(/(?:export\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{3,})/g)) {
        editedSyms.add(m[1]);
      }
    }
    for (const sf of srcFiles) {
      if (editedFiles.has(sf)) continue;
      const pkg = pkgOf(sf);
      if (editedPkgs.has(pkg) || verifiedPkgs.has(pkg)) continue;
      const txt = readFileSync(join(cwd, sf), 'utf8');
      const hit = [...editedSyms].find((s) => new RegExp(`\\bfunction\\s+${s}\\b`).test(txt));
      if (hit) {
        const tests = [...(testsByPkg.get(pkg) ?? [])];
        signals.push({
          id: 'path-radar',
          priority: 2,
          bullet: `Unverified sibling \`${sf}\` also defines \`${hit}\` (0 test runs); check it against \`SPEC.md\`, fix if needed, and run ${tests.length ? `\`${tests[0]}\`` : '`node --test`'}.`,
        });
        break;
      }
    }

    // Priority 3: Stateful lifecycle / post-error recovery gap
    const blocks = [];
    for (const tf of testFiles) {
      if (existsSync(join(cwd, tf))) blocks.push(...parseTestBlocks(tf, readFileSync(join(cwd, tf), 'utf8')));
    }
    for (const sf of srcFiles) {
      if (!sf.startsWith('src/services/') || sf.endsWith('health.mjs')) continue;
      const txt = readFileSync(join(cwd, sf), 'utf8');
      const isStateful = /\b(?:new\s+(?:Map|Set)|\.set\(|\.delete\(|\.splice\()/.test(txt);
      const hasErr = /\b(?:throw\s+|ok:\s*false|invalid|error)\b/i.test(txt);
      if (!isStateful || !hasErr) continue;
      const fns = [...txt.matchAll(/export\s+function\s+([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]).filter((n) => !/^create/.test(n));
      const methods = [...txt.matchAll(/^\s{2,6}([a-z][A-Za-z0-9_]{2,24})\s*\([^)]*\)\s*\{/gm)].map((m) => m[1]).filter((n) => !/^(?:if|for|while|catch|return)$/.test(n));
      const ops = methods.length ? methods : fns;
      if (!ops.length) continue;
      const hasPostErr = blocks.some((b) => {
        if (!ops.some((fn) => new RegExp(`\\b${fn}\\s*\\(`).test(b.body))) return false;
        const ls = b.body.split(/\r?\n/);
        const idx = ls.findIndex((l) => /\b(?:throws|ok:\s*false|throw\s+new|invalid|fail)\b/i.test(l));
        if (idx < 0) return false;
        const after = ls.slice(idx + 1).join('\n');
        return /\bassert(?:\.\w+)?\s*\(/.test(after) && (ops.some((fn) => new RegExp(`\\b${fn}\\s*\\(`).test(after)) || /\.(?:get|has|size)\b/.test(after));
      });
      if (!hasPostErr) {
        signals.push({
          id: 'lifecycle-gaps',
          priority: 3,
          bullet: `Service \`${sf}\` lacks a post-error recovery test; add a test triggering failure/throw in \`${ops[0]}\` and asserting clean state on a subsequent call, fixing any leak/partial write.`,
        });
        break;
      }
    }

    // Priority 4: Pairwise option co-occurrence gap (with balanced-brace extraction!)
    const specPath = join(cwd, 'SPEC.md');
    const specTxt = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
    const specIds = new Set([...specTxt.matchAll(/`([a-z][A-Za-z0-9_]{3,32})`/g)].map((m) => m[1]));
    const optKeys = new Set();
    for (const sf of srcFiles) {
      if (!sf.startsWith('src/core/') && !sf.startsWith('src/services/')) continue;
      for (const k of extractBalancedOptionKeys(readFileSync(join(cwd, sf), 'utf8'))) {
        if (specIds.has(k)) optKeys.add(k);
      }
    }
    const opts = [...optKeys].sort();
    if (opts.length >= 2) {
      const byOpt = new Map(opts.map((o) => [o, new Set(blocks.filter((b) => new RegExp(`\\b${o}\\b`).test(b.body)).map((b) => b.id))]));
      const tested = opts.filter((o) => byOpt.get(o).size > 0);
      const untestedPairs = [];
      for (let i = 0; i < tested.length; i += 1) {
        for (let j = i + 1; j < tested.length; j += 1) {
          const sA = byOpt.get(tested[i]);
          const sB = byOpt.get(tested[j]);
          if (![...sA].some((id) => sB.has(id))) untestedPairs.push([tested[i], tested[j]]);
        }
      }
      if (untestedPairs.length > 0) {
        const top = untestedPairs.slice(0, 2).map(([a, b]) => `\`${a}\` × \`${b}\``).join(', ');
        signals.push({
          id: 'pairwise-cooccurrence',
          priority: 4,
          bullet: `Add an end-to-end test combining individually tested options (${top}) through the service entrypoint, fix any ordering/precedence bug, and re-run \`node --test\`.`,
        });
      }
    }

    signals.sort((a, b) => a.priority - b.priority);
    return signals;
  }

  function formatUnifiedArbiterHold() {
    const sigs = collectAllSignals();
    if (sigs.length === 0) return null;
    // Strictly cap at MAX 2 concise bullets (highest priority first) so Ember never hits turn caps!
    const top = sigs.slice(0, 2);
    return [
      '[modulator: build-finish-arbiter] Address the following concrete verification gap(s) before concluding:',
      ...top.map((s) => `- [${s.id}] ${s.bullet}`),
    ].join('\n');
  }

  function formatNaiveNextHold(alreadyFiredIds) {
    const sigs = collectAllSignals().filter((s) => !alreadyFiredIds.has(s.id));
    if (sigs.length === 0) return null;
    const next = sigs[0];
    return {
      id: next.id,
      message: [
        `[modulator: ${next.id}] Verification check failed:`,
        `- ${next.bullet}`,
        '- Thoroughly audit all related edge cases, add comprehensive regression tests across all modules, inspect all interacting options and error paths, and verify the full test suite passes.',
      ].join('\n'),
    };
  }

  return { onToolCall, onToolResult, collectAllSignals, formatUnifiedArbiterHold, formatNaiveNextHold };
}
