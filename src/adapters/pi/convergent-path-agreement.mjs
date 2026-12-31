// Language-agnostic $0-LLM Pre-F0 Convergent Multi-Path & Multi-Pass Agreement Audit
// (`convergent-path-agreement`).
//
// Targets two general structural classes of single-path test blindness where multiple
// code paths or analysis passes converge on the same target node or output sink:
//   1. `multi_pass_shared_sink`: a modified module runs multiple iteration passes emitting
//      into a shared diagnostic/violation/report sink across an alias/symbol map and a
//      cross-pass skip/consumed/emitted set, without a single test comparing bare access,
//      an unused direct alias, an unused member-expression alias (`const x = obj.prop;`),
//      and a used member alias for single-report ownership.
//   2. `diamond_edge_propagation`: a modified module traverses multi-hop graph edges while
//      propagating key-value maps with per-edge key translation/renaming and local-key
//      filtering, without an order-reversed diamond convergence test (`indirect-first` vs
//      `direct-first` vs canonical real-name control with a bystander node).
//
// Delivers at most one concise post-green discriminating-example bullet BEFORE F0 (zero
// extra finish-refusal holds, zero triggers on flat/linear tasks) and surfaces an audit
// block to isolated review only if the convergence gap remains untested at review time.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;
const GLOBAL_CONTAINERS = new Set(['globalThis', 'window', 'self', 'global']);

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

/**
 * Strip comments and string literals while keeping Rust lifetime tokens (`'a`, `&'s`, `<'_>`)
 * intact so multi-line lifetime spans never swallow surrounding code.
 */
export function stripCommentsAndStringsSafe(source) {
  return String(source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '""')
    .replace(/"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`])*`|(?<![&<A-Za-z0-9_])'(?:\\.|[^'\\\n])*'/g, '""')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/(?:^|\s)#[^\n]*/g, ' ');
}

function splitRustInlineTestTail(source, filePath = '') {
  const raw = String(source ?? '');
  if (!String(filePath).endsWith('.rs')) return { prodSource: raw, inlineTestSource: '' };
  const m = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/.exec(raw);
  if (!m) return { prodSource: raw, inlineTestSource: '' };
  return {
    prodSource: raw.slice(0, m.index),
    inlineTestSource: raw.slice(m.index),
  };
}

function parseUnifiedDiffAddedByFile(diffText) {
  const byFile = new Map();
  let cur = null;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      cur = toPosix(line.slice(6).trim());
      if (cur && !byFile.has(cur)) byFile.set(cur, []);
      continue;
    }
    if (cur && line.startsWith('+') && !line.startsWith('+++')) {
      byFile.get(cur).push(line.slice(1));
    }
  }
  return new Map([...byFile.entries()].map(([k, lines]) => [k, lines.join('\n')]));
}

function collectWorkspaceAddedProdAndTests(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: new Map(), testSources: [] };
  const prodFiles = new Map();
  const testSources = [];
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const diffNamesOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '--name-only', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );

    const candidatePaths = new Set();
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw);
      if (!rel) continue;
      candidatePaths.add(rel);
      if (code === '??') untrackedSet.add(rel);
    }
    for (const line of diffNamesOut.split(/\r?\n/)) {
      const rel = toPosix(line.trim());
      if (rel) candidatePaths.add(rel);
    }

    const trackedProdSet = new Set();
    for (const rel of [...candidatePaths].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      if (isBaselineTestFilePath(rel)) {
        const text = readAuditSource(cwd, rel);
        if (text) testSources.push({ path: rel, text });
      } else if (CODE_EXT_RE.test(rel)) {
        if (untrackedSet.has(rel)) {
          const text = readAuditSource(cwd, rel);
          if (text) {
            const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
            if (prodSource.trim()) prodFiles.set(rel, prodSource);
            if (inlineTestSource.trim()) testSources.push({ path: rel, text: inlineTestSource });
          }
        } else if (readAuditSource(cwd, rel) !== null) {
          trackedProdSet.add(rel);
        }
      }
    }

    if (trackedProdSet.size > 0) {
      const diffOut = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
        {
          cwd,
          encoding: 'utf8',
          timeout: 1500,
          maxBuffer: 4 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        },
      );
      for (const [rel, added] of parseUnifiedDiffAddedByFile(diffOut).entries()) {
        if (!trackedProdSet.has(rel)) continue;
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(added, rel);
        if (prodSource.trim()) prodFiles.set(rel, prodSource);
        if (inlineTestSource.trim()) testSources.push({ path: rel, text: inlineTestSource });
      }
      for (const rel of trackedProdSet) {
        if (!rel.endsWith('.rs')) continue;
        const fullText = readAuditSource(cwd, rel);
        if (!fullText) continue;
        const { inlineTestSource } = splitRustInlineTestTail(fullText, rel);
        if (inlineTestSource.trim()) testSources.push({ path: rel, text: inlineTestSource });
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return { prodFiles, testSources };
}

const EMIT_SINK_CALL_RE =
  /\b((?:push|emit|report|record|add)_(?:violation|diagnostic|error|issue|finding|event|warning)\w*|(?:push|emit|report|record|add)(?:Violation|Diagnostic|Error|Issue|Finding|Event|Warning)\w*)\s*\(|\b(violations|diagnostics|findings|issues|reports)\s*\.\s*(?:push|append|add|insert)\s*\(/g;

const ALIAS_OR_SYMBOL_MAP_RE =
  /\b(?:alias(?:_map|es|Map|Table)?|binding(?:_map|s|Map)?|symbol(?:_map|Map|Table)|origin(?:_map|Map))\b|(?:HashMap|FxHashMap|BTreeMap|Map|Record|dict)\s*[<[(\s]\s*\w*(?:Symbol|Binding|Ident|Node|Var)\w*/;

const CROSS_PASS_SKIP_SET_RE =
  /\b(?:\w*(?:skip|consumed|emitted|suppress|handled|seen_nodes|visited_nodes)\w*)\s*\.\s*(?:contains|has|insert|add)\s*\(|\bin\s+\w*(?:skip|consumed|emitted|suppress|handled)\w*\b/;

const GRAPH_EDGE_COLLECTION_RE =
  /\b(?:transitive\w*|dependants|dependencies|out_edges|in_edges|adjacency|ancestors|child_nodes|parent_nodes|subgraphs?)\b/;

const VISITED_SET_RE =
  /\b(?:seen|visited)\s*\.\s*(?:add|insert|has|contains)\s*\(|\bin\s+(?:seen|visited)\b/;

const KV_PROPAGATION_LOOP_RE =
  /\.\s*(?:items|entries|entrySet)\s*\(\)|\bfor\s+\w+\s*,\s*\w+\s*:=\s*range\b/;

const KEY_REWRITE_RE =
  /\b(?:transform|translate|remap|rename|rewrite|rekey)\w*\s*\(|\.(?:split|Split)\s*\([^)]*\)\s*\[0\]/;

const DIRECTIONAL_PROPAGATION_RE =
  /\b(?:down_\w+|up_\w+|propagat\w*|inherited\w*|downstream\w*|upstream\w*)\b/;

function detectFileConvergentHazards(relPath, prodAddedText) {
  const clean = stripCommentsAndStringsSafe(prodAddedText);
  const hazards = [];

  // Shape 1: Multi-pass shared-sink emitter with cross-pass alias/symbol map + skip/dedup set
  const loopMatches = clean.match(/^\s*(?:for|while)\b|\.\s*forEach\s*\(/gm);
  const loopCount = loopMatches ? loopMatches.length : 0;
  const sinkCounts = new Map();
  for (const m of clean.matchAll(EMIT_SINK_CALL_RE)) {
    const key = m[1] || m[2];
    if (key) sinkCounts.set(key, (sinkCounts.get(key) ?? 0) + 1);
  }
  let topSink = null;
  let maxSinkCount = 0;
  for (const [sink, count] of sinkCounts.entries()) {
    if (count > maxSinkCount) {
      maxSinkCount = count;
      topSink = sink;
    }
  }
  if (
    loopCount >= 3 &&
    maxSinkCount >= 4 &&
    ALIAS_OR_SYMBOL_MAP_RE.test(clean) &&
    CROSS_PASS_SKIP_SET_RE.test(clean)
  ) {
    hazards.push({
      path: relPath,
      kind: 'multi_pass_shared_sink',
      sink: topSink,
      loopCount,
      sinkCallCount: maxSinkCount,
    });
  }

  // Shape 2: Multi-edge DAG/graph propagation with per-edge key translation/renaming + local-key filtering
  if (
    GRAPH_EDGE_COLLECTION_RE.test(clean) &&
    VISITED_SET_RE.test(clean) &&
    KV_PROPAGATION_LOOP_RE.test(clean) &&
    KEY_REWRITE_RE.test(clean) &&
    /\bcontinue\b/.test(clean) &&
    DIRECTIONAL_PROPAGATION_RE.test(clean)
  ) {
    hazards.push({
      path: relPath,
      kind: 'diamond_edge_propagation',
    });
  }

  return hazards;
}

/**
 * Check whether one test block contains bare access, an unused direct alias (`const a = X;`),
 * unused member-expression alias (`const b = X.prop;` with `b` unused and non-global-container `X`),
 * and a used member alias (`const c = X...; ... c ...`).
 */
export function isMultiPassSharedSinkTested(testSources) {
  for (const { path, text } of testSources) {
    const blocks = splitIntoTestBlocks(String(text ?? ''), path);
    const candidates = blocks.length > 0 ? blocks : [{ name: 'inline', body: String(text ?? '') }];
    for (const block of candidates) {
      const body = String(block.body ?? '');
      const bareRoots = new Set();
      const aliasRoots = new Set();
      let hasUnusedDirectAlias = false;
      let hasUnusedMemberAlias = false;
      let hasUsedMemberAlias = false;
      for (const qm of body.matchAll(/"""([\s\S]{1,360}?)"""|'''([\s\S]{1,360}?)'''|"([^"\n]{1,220})"|'([^'\n]{1,220})'|`([\s\S]{1,360}?)`/g)) {
        const snip = (qm[1] ?? qm[2] ?? qm[3] ?? qm[4] ?? qm[5] ?? '').trim();
        const bare = /^([A-Za-z_$][\w$]*)(?:\s*\.\s*[\w$]+)*(?:\s*\([^)]*\))?\s*;?$/.exec(snip);
        if (bare) bareRoots.add(bare[1]);
        for (const dm of snip.matchAll(
          /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)(?:\s*\.\s*([A-Za-z_$][\w$]*))?\s*(?:;|$)/gm,
        )) {
          const [fullDecl, lhs, rhs, prop] = dm;
          if (GLOBAL_CONTAINERS.has(rhs)) continue;
          aliasRoots.add(rhs);
          const afterDecl = snip.slice((dm.index ?? 0) + fullDecl.length);
          const usedRe = new RegExp(`\\b${lhs.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
          const isUsedAfter = usedRe.test(afterDecl);
          if (prop) {
            if (isUsedAfter) hasUsedMemberAlias = true;
            else hasUnusedMemberAlias = true;
          } else if (!isUsedAfter) {
            hasUnusedDirectAlias = true;
          }
        }
      }
      if (hasUnusedDirectAlias && hasUnusedMemberAlias && hasUsedMemberAlias &&
          [...aliasRoots].some(root => bareRoots.has(root))) {
        return true;
      }
    }
  }
  return false;
}

function hasSwappedOrderedPair(body) {
  const pairTokens = new Set();
  // 1. Two-element list/array literals (`["libb/1.0", "zng/1.0"]` and `["zng/1.0", "libb/1.0"]`)
  for (const m of body.matchAll(/\[\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\]/g)) {
    const [, a, b] = m;
    if (a && b && a !== b) {
      if (pairTokens.has(`${b}\0${a}`)) return true;
      pairTokens.add(`${a}\0${b}`);
    }
  }
  // 2. Sequential two-edge requirement/dependency blocks (`requires("A"...)` followed by `requires("B"...)`)
  const edgeSeqs = [...body.matchAll(/\b(?:requires|add_edge|addEdge|dependsOn)\s*\(\s*['"]([^'"]+)['"][^\n]*\n\s*(?:self\.)?(?:requires|add_edge|addEdge|dependsOn)\s*\(\s*['"]([^'"]+)['"]/g)];
  for (const m of edgeSeqs) {
    const a = m[1].split('/')[0];
    const b = m[2].split('/')[0];
    if (a && b && a !== b) {
      if (pairTokens.has(`edge:${b}\0${a}`)) return true;
      pairTokens.add(`edge:${a}\0${b}`);
    }
  }
  return false;
}

/**
 * Check whether at least one test block exercises propagated options/configuration across
 * BOTH traversal/declaration orders of a multi-path diamond (`indirect-first` and `direct-first`).
 */
export function isDiamondEdgePropagationTested(testSources) {
  for (const { path, text } of testSources) {
    const blocks = splitIntoTestBlocks(String(text ?? ''), path);
    const candidates = blocks.length > 0 ? blocks : [{ name: 'inline', body: String(text ?? '') }];
    for (const block of candidates) {
      const body = String(block.body ?? '');
      const mentionsPropagatedConfig = /\b(?:options|default_options|config|propagat\w*)\b/i.test(body);
      if (!mentionsPropagatedConfig) continue;
      const namedOrders = /\bindirect[_-]?first\b/i.test(body) && /\bdirect[_-]?first\b/i.test(body);
      if (namedOrders || hasSwappedOrderedPair(body)) return true;
    }
  }
  return false;
}

export function analyzeConvergentPathAgreement({
  cwd = null,
  baseRef = 'HEAD',
  diffText = null,
} = {}) {
  let prodFiles = new Map();
  let testSources = [];

  if (typeof diffText === 'string') {
    for (const [rel, added] of parseUnifiedDiffAddedByFile(diffText).entries()) {
      if (isBaselineTestFilePath(rel)) {
        testSources.push({ path: rel, text: added });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(added, rel);
        if (prodSource.trim()) prodFiles.set(rel, prodSource);
        if (inlineTestSource.trim()) testSources.push({ path: rel, text: inlineTestSource });
      }
    }
  } else if (cwd) {
    ({ prodFiles, testSources } = collectWorkspaceAddedProdAndTests(cwd, baseRef));
  }

  const rawHazards = [];
  for (const [rel, prodText] of prodFiles.entries()) {
    rawHazards.push(...detectFileConvergentHazards(rel, prodText));
  }
  if (rawHazards.length === 0) {
    return { triggered: false, hazards: [], bullets: [] };
  }

  const multiPassCovered = rawHazards.some((h) => h.kind === 'multi_pass_shared_sink')
    ? isMultiPassSharedSinkTested(testSources)
    : true;
  const diamondCovered = rawHazards.some((h) => h.kind === 'diamond_edge_propagation')
    ? isDiamondEdgePropagationTested(testSources)
    : true;

  const uncovered = rawHazards.filter((h) =>
    h.kind === 'multi_pass_shared_sink' ? !multiPassCovered : !diamondCovered,
  );
  if (uncovered.length === 0) {
    return { triggered: false, hazards: [], bullets: [] };
  }

  const bullets = [];
  const seenKinds = new Set();
  for (const h of uncovered) {
    if (seenKinds.has(h.kind)) continue;
    seenKinds.add(h.kind);
    if (h.kind === 'multi_pass_shared_sink') {
      bullets.push(
        `- Multi-pass emission agreement (\`${h.path}\`): multiple loops/passes emit into \`${h.sink}\` across an alias/symbol map and skip set — run one discriminating test comparing bare access, an unused direct alias, an unused member-expression alias (\`const x = obj.prop;\` with \`x\` unused), and a member alias used once, asserting exact diagnostic/event count (no double-report across passes) and spans.`,
      );
    } else if (h.kind === 'diamond_edge_propagation') {
      bullets.push(
        `- Multi-path diamond propagation (\`${h.path}\`): per-edge key translation and local-key filtering run during graph traversal — run one diamond test where a parent reaches the same target via BOTH an intermediate node and a direct/aliased edge in BOTH declaration orders (indirect-first and direct-first), compared against a canonical real-name control with an unrelated node matching the alias, and assert identical target options and consumer-visible output across all runs.`,
      );
    }
  }

  return {
    triggered: bullets.length > 0,
    hazards: uncovered,
    bullets,
  };
}

export function formatConvergentPathAuditBlock(analysis) {
  if (!analysis?.triggered || !Array.isArray(analysis.hazards) || analysis.hazards.length === 0) {
    return '';
  }
  const lines = [
    '[convergent-path-agreement] Modified production code introduces multiple passes or graph propagation branches reaching the same target without a convergent multi-path test:',
  ];
  for (const h of analysis.hazards.slice(0, 3)) {
    if (h.kind === 'multi_pass_shared_sink') {
      lines.push(
        `- ${h.path}: ${h.loopCount} passes/loops emit into \`${h.sink}\` using an alias/symbol map and cross-pass skip set, and tests do not compare an unused member-expression alias (\`const x = obj.prop;\` with \`x\` unused) against bare access and used aliases. Verify that nested receiver identifiers inside an unused member alias are not reported twice across passes (unless <spec> explicitly requires two diagnostics).`,
      );
    } else if (h.kind === 'diamond_edge_propagation') {
      lines.push(
        `- ${h.path}: graph propagation rewrites keys on matching edges while filtering local/aliased keys on other edges, and tests do not exercise an indirect-before-direct diamond reaching the same target by two routes. Verify whether visiting an intermediate branch before the direct aliased edge loses or delays propagated configuration compared to the canonical target name.`,
      );
    }
  }
  return lines.join('\n');
}

export function createConvergentPathTracker() {
  let firstGreenNotesDelivered = 0;
  let lastDecision = null;

  function reset() {
    firstGreenNotesDelivered = 0;
    lastDecision = null;
  }

  function peekFirstGreenBullets(analysis) {
    lastDecision = analysis ?? null;
    if (firstGreenNotesDelivered >= 1 || !analysis?.triggered) return [];
    return Array.isArray(analysis.bullets) ? analysis.bullets.slice(0, 1) : [];
  }

  function markFirstGreenNoteDelivered() {
    firstGreenNotesDelivered += 1;
  }

  function getState() {
    return { firstGreenNotesDelivered, lastDecision };
  }

  return {
    reset,
    peekFirstGreenBullets,
    markFirstGreenNoteDelivered,
    getState,
  };
}
