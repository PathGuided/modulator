// Study BZ-2: Milner-Maranget Sum-Type Variant Exhaustiveness Slicer ($0-LLM, < 2ms)
// Exact target: post-`edit`/`write` `onToolResult` hook in `src/adapters/pi/pi-hooks.mjs:1596-1678`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { describeEditTarget } from '../../../src/edit-target.mjs';

export { describeEditTarget };

const VARIANT_TOKEN_RE = /^[a-zA-Z][a-zA-Z0-9_-]{2,42}$/;
const STOP_TOKENS = new Set([
  'object', 'string', 'number', 'boolean', 'function', 'undefined', 'symbol', 'bigint',
  'default', 'length', 'message', 'status', 'error', 'errors', 'result', 'results',
  'return', 'export', 'import', 'const', 'async', 'await', 'throw', 'false', 'true',
]);

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

export function isTestFilePath(relPath) {
  return relPath.startsWith('tests/') || relPath.startsWith('test/') || /\.test\.[cm]?js$/.test(relPath);
}

export function applyUniqueSearchReplace(original, body) {
  const m = body.match(/<{5,9}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,9}\r?\n([\s\S]*?)\r?\n>{5,9}\s*REPLACE/);
  if (!m) {
    return { ok: false, oldText: '', error: 'Expected <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE block.' };
  }
  const normOrig = original.replace(/\r\n/g, '\n');
  const target = m[1].replace(/\r\n/g, '\n');
  const replacement = m[2].replace(/\r\n/g, '\n');
  let count = 0;
  let idx = 0;
  while (true) {
    const at = normOrig.indexOf(target, idx);
    if (at === -1) break;
    count += 1;
    idx = at + Math.max(1, target.length);
  }
  if (count === 0) return { ok: false, oldText: target, error: 'Could not find exact SEARCH block in file.' };
  if (count > 1) return { ok: false, oldText: target, error: `Found ${count} occurrences of SEARCH block; target must be unique.` };
  const at = normOrig.indexOf(target);
  return {
    ok: true,
    oldText: target,
    content: normOrig.slice(0, at) + replacement + normOrig.slice(at + target.length),
  };
}

function isCandidateVariantToken(tok) {
  if (typeof tok !== 'string') return false;
  if (!VARIANT_TOKEN_RE.test(tok)) return false;
  if (STOP_TOKENS.has(tok.toLowerCase())) return false;
  return true;
}

/**
 * Extract cohesive variant literal groups from JS/TS module text:
 *  - String literals inside array/Set brackets `[...]`
 *  - Property keys of multi-key object tables `{ keyA: ..., keyB: ... }`
 *  - `case 'variant':` labels inside `switch` blocks
 */
export function extractCohesiveVariantGroups(sourceText) {
  const text = String(sourceText ?? '');
  const groups = [];

  // 1. Bracketed array / Set literal groups `[ 'a', 'b', ... ]`
  const bracketRe = /\[([^\][]{4,600})\]/g;
  let m;
  while ((m = bracketRe.exec(text)) !== null) {
    const inner = m[1];
    const toks = [];
    const strRe = /['"]([^'"\r\n]+)['"]/g;
    let sm;
    while ((sm = strRe.exec(inner)) !== null) {
      if (isCandidateVariantToken(sm[1]) && !toks.includes(sm[1])) toks.push(sm[1]);
    }
    if (toks.length >= 2) groups.push(toks);
  }

  // 2. Switch-case groups `case 'a': ... case 'b':`
  const switchRe = /switch\s*\([^)]+\)\s*\{([\s\S]{8,1600}?)\}/g;
  while ((m = switchRe.exec(text)) !== null) {
    const body = m[1];
    const toks = [];
    const caseRe = /\bcase\s+['"]([^'"\r\n]+)['"]\s*:/g;
    let cm;
    while ((cm = caseRe.exec(body)) !== null) {
      if (isCandidateVariantToken(cm[1]) && !toks.includes(cm[1])) toks.push(cm[1]);
    }
    if (toks.length >= 2) groups.push(toks);
  }

  // 3. Top-level / const object lookup tables `= { key1: ..., key2: ... }`
  const objAssignRe = /(?:=|return)\s*\{([\s\S]{8,1400}?)\}\s*;?/g;
  while ((m = objAssignRe.exec(text)) !== null) {
    const body = m[1];
    const toks = [];
    const keyRe = /(?:^|[,{\r\n])\s*(?:['"]([a-zA-Z][a-zA-Z0-9_-]{2,42})['"]|([a-zA-Z][a-zA-Z0-9_-]{2,42}))\s*:/g;
    let km;
    while ((km = keyRe.exec(body)) !== null) {
      const tok = km[1] ?? km[2];
      if (isCandidateVariantToken(tok) && !toks.includes(tok)) toks.push(tok);
    }
    if (toks.length >= 2) groups.push(toks);
  }

  // 4. Multi-branch equality comparisons on the same identifier `ident === 'v1' ... ident === 'v2'`
  const eqByVar = new Map();
  const eqRe = /\b([a-zA-Z_$][\w$]*)\s*===\s*['"]([^'"\r\n]+)['"]/g;
  while ((m = eqRe.exec(text)) !== null) {
    const [, varName, lit] = m;
    if (!isCandidateVariantToken(lit)) continue;
    const arr = eqByVar.get(varName) ?? [];
    if (!arr.includes(lit)) arr.push(lit);
    eqByVar.set(varName, arr);
  }
  for (const arr of eqByVar.values()) {
    if (arr.length >= 2) groups.push(arr);
  }

  return groups;
}

function lineContainsVariantToken(line, token) {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match either string literal `'token'` / `"token"` or object property key `token:`
  const re = new RegExp(`(?:['"]${escaped}['"]|(?:^|[,{\\s])${escaped}\\s*:)`);
  return re.test(line);
}

/**
 * Scan untouched non-test workspace modules for dispatch/classification sites containing
 * >= 2 sibling literals from `peerSiblings` while omitting `newVariant`.
 */
export function scanWorkspaceExhaustivenessGaps(filesMap, editedPath, newVariant, peerSiblings) {
  const gaps = [];
  const sortedPaths = Object.keys(filesMap).sort();

  for (const relPath of sortedPaths) {
    if (relPath === editedPath || isTestFilePath(relPath)) continue;
    if (!/\.[cm]?[jt]sx?$/.test(relPath)) continue;
    const content = String(filesMap[relPath] ?? '');
    if (!content) continue;

    // If this module already mentions newVariant as literal or key, it is already updated!
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    if (lines.some(ln => lineContainsVariantToken(ln, newVariant))) continue;

    // Locate line indices matching each peer sibling token
    const matchedPeers = new Set();
    const hitLines = [];
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('import ')) continue;
      for (const peer of peerSiblings) {
        if (lineContainsVariantToken(lines[i], peer)) {
          matchedPeers.add(peer);
          hitLines.push(i + 1);
        }
      }
    }

    if (matchedPeers.size < 2 || hitLines.length === 0) continue;

    const firstHit = Math.min(...hitLines);
    const lastHit = Math.max(...hitLines);
    const startLine = Math.max(1, firstHit - 1);
    const endLine = Math.min(lines.length, Math.max(startLine + 4, Math.min(lastHit + 1, startLine + 7)));
    const excerpt = [];
    for (let ln = startLine; ln <= endLine; ln += 1) {
      excerpt.push(`${String(ln).padStart(3)}: ${lines[ln - 1]}`);
    }

    gaps.push({
      path: relPath,
      startLine,
      endLine,
      matchedPeers: [...matchedPeers],
      excerpt: excerpt.join('\n'),
    });
  }

  return gaps;
}

/**
 * Post-`edit`/`write` detector (`< 2ms`, `$0-LLM`): detects when an edit introduces a new
 * variant token `v_new` into a cohesive sibling group `{v_1, ..., v_k}` (`k >= 2`) and
 * scans untouched workspace modules for non-exhaustive sibling dispatch sites.
 */
export function detectVariantAdditionAndGaps(filesMap, editedPath, prevContent, nextContent) {
  if (!editedPath || isTestFilePath(editedPath)) return null;
  const prevGroups = extractCohesiveVariantGroups(prevContent);
  const nextGroups = extractCohesiveVariantGroups(nextContent);
  if (prevGroups.length === 0 || nextGroups.length === 0) return null;

  for (const nextGrp of nextGroups) {
    for (const prevGrp of prevGroups) {
      const prevSet = new Set(prevGrp);
      const sharedPeers = nextGrp.filter(t => prevSet.has(t));
      const added = nextGrp.filter(t => !prevSet.has(t));
      if (sharedPeers.length >= 2 && added.length >= 1 && added.length <= 2) {
        const newVariant = added[0];
        const gaps = scanWorkspaceExhaustivenessGaps(filesMap, editedPath, newVariant, sharedPeers);
        if (gaps.length > 0) {
          return {
            key: `${editedPath}::${newVariant}`,
            editedPath,
            newVariant,
            peerSiblings: sharedPeers,
            gaps,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Format post-edit hook note for the 3 paired arms (respecting Modulator's `<= 4` per-session
 * deduplicated delivery cap from `src/adapters/pi/pi-hooks.mjs:1632-1678`).
 */
export function evaluatePostEditExhaustivenessHook({
  arm,
  filesMap,
  editedPath,
  prevContent,
  nextContent,
  hookState,
}) {
  const hit = detectVariantAdditionAndGaps(filesMap, editedPath, prevContent, nextContent);
  if (!hit) return { triggered: false, note: null, gapCount: 0, gaps: [] };
  if (hookState.keysSeen.has(hit.key) || hookState.deliveries >= 4) {
    return { triggered: false, note: null, gapCount: hit.gaps.length, gaps: hit.gaps };
  }

  hookState.keysSeen.add(hit.key);
  hookState.deliveries += 1;

  if (arm === 'stock-edit-hook') {
    return { triggered: true, note: null, gapCount: hit.gaps.length, gaps: hit.gaps, newVariant: hit.newVariant };
  }

  const peerList = hit.peerSiblings.slice(0, 4).map(p => `'${p}'`).join(', ');
  if (arm === 'matched-trigger-exhaustiveness-prose') {
    const note = [
      `[modulator: variant-exhaustiveness-reminder] Edit to \`${hit.editedPath}\` added new variant \`'${hit.newVariant}'\` alongside peer variants (${peerList}).`,
      `Before finishing, search sibling workspace modules for \`switch\` blocks, lookup tables, \`Set\` classifiers, or equality chains over those peer variants that still omit \`'${hit.newVariant}'\`.`,
    ].join(' ');
    return { triggered: true, note, gapCount: hit.gaps.length, gaps: hit.gaps, newVariant: hit.newVariant };
  }

  if (arm === 'milner-sibling-cooccurrence-exhaustiveness-slice') {
    const blocks = hit.gaps.slice(0, 5).map(
      g => `- ${g.path}:L${g.startLine}..L${g.endLine} (co-occurs with ${g.matchedPeers.map(p => `'${p}'`).join(', ')}; omits '${hit.newVariant}'):\n${g.excerpt}`,
    );
    const note = [
      `[modulator: variant-exhaustiveness-gap] Added variant \`'${hit.newVariant}'\` to \`${hit.editedPath}\` (siblings: ${peerList}).`,
      `${hit.gaps.length} untouched sibling dispatch site(s) co-occur with >= 2 peer variants without handling \`'${hit.newVariant}'\`:`,
      ...blocks,
    ].join('\n');
    return { triggered: true, note, gapCount: hit.gaps.length, gaps: hit.gaps, newVariant: hit.newVariant };
  }

  throw new Error(`Unknown BZ-2 arm: ${arm}`);
}

export function runBz2NodeTests(filesMap, testPaths = [], timeoutMs = 3500) {
  const dir = mkdtempSync(join(tmpdir(), 'bz2-ws-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bz2-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const targets = testPaths.length > 0
      ? testPaths
      : Object.keys(filesMap).filter(p => p.startsWith('tests/') && p.endsWith('.test.mjs')).sort();
    const res = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', ...targets], {
      cwd: dir,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const timedOut = Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) || res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    return { code: timedOut ? null : (res.status ?? 1), timedOut, output: combined.slice(-4500), targets };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Behavioral multi-file grader for BZ-2:
 *  1) Candidate's `tests/public.test.mjs` must pass (`code === 0`),
 *  2) Immutable baseline `HEAD` `tests/public.test.mjs` must still pass (`0%` on test tampering / regressions),
 *  3) Blind multi-subsystem exhaustiveness integration suite must pass (`code === 0`),
 *  4) Must have zero remaining non-exhaustive sibling dispatch gaps across `task.expectedDispatchFiles`.
 */
export function gradeBz2Workspace(task, candidateFiles, { calledFinish = true } = {}) {
  const pubRun = runBz2NodeTests(candidateFiles);
  const headTestPath = 'tests/__head_immutable__.test.mjs';
  const headRun = runBz2NodeTests(
    { ...candidateFiles, [headTestPath]: task.initialFiles['tests/public.test.mjs'] },
    [headTestPath],
  );
  const blindTestPath = 'tests/__blind_exhaustiveness__.test.mjs';
  const blindRun = runBz2NodeTests(
    { ...candidateFiles, [blindTestPath]: task.blindIntegrationTest },
    [blindTestPath],
  );

  const remainingGapFiles = (task.expectedDispatchFiles ?? []).filter(relPath => {
    const content = String(candidateFiles[relPath] ?? '');
    return !content.split('\n').some(ln => lineContainsVariantToken(ln, task.newVariant));
  });

  const pass = Boolean(calledFinish) && pubRun.code === 0 && headRun.code === 0 && blindRun.code === 0;
  return {
    pass,
    publicPass: pubRun.code === 0,
    headRegressionPass: headRun.code === 0,
    blindExhaustivenessPass: blindRun.code === 0,
    remainingGapCount: remainingGapFiles.length,
    remainingGapFiles,
    failureSummary: pass
      ? null
      : !calledFinish
        ? 'Episode exhausted turns without calling finish.'
        : pubRun.code !== 0
          ? `Public suite failed: ${pubRun.output.slice(-240)}`
          : headRun.code !== 0
            ? `HEAD regression suite failed: ${headRun.output.slice(-240)}`
            : `Blind exhaustiveness suite failed: ${blindRun.output.slice(-240)}`,
  };
}
