// Prototype for Study 35 (`displaced-hook-repair-delta-parity`)
// Measures `detectRepairDeltaParityGap({ preRepairFiles, postRepairFiles })` on the actual
// pre-repair -> post-repair snapshot delta separately from pre-delivery finding annotations.
// Requires concrete caller, reader, or accounting-target linkage across files (including moves
// into newly created helper modules) and rejects unrelated formatting/helper refactors.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';

const MAX_SCAN_FILES = 96;
const MAX_FILE_BYTES = 96 * 1024;
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.ex']);

const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$|Test\.java$/i;

export function isParityTestFilePath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return RE_TEST_PATH.test(norm);
}

function walkWorkspaceCodeFiles(cwd, maxDepth = 4) {
  if (!cwd || !existsSync(cwd)) return [];
  const out = [];
  const walk = (relDir, depth) => {
    if (depth > maxDepth || out.length >= MAX_SCAN_FILES) return;
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries = [];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= MAX_SCAN_FILES) break;
      if (
        ent.name.startsWith('.') ||
        ent.name === 'node_modules' ||
        ent.name === 'vendor' ||
        ent.name === '__pycache__' ||
        ent.name === 'target' ||
        ent.name === 'build' ||
        ent.name === 'dist'
      ) {
        continue;
      }
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(rel, depth + 1);
      } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        out.push(rel);
      }
    }
  };
  walk('', 0);
  return out.sort();
}

function readBoundedFile(cwd, relPath) {
  try {
    const raw = readFileSync(join(cwd, relPath), 'utf8');
    return raw.length <= MAX_FILE_BYTES ? raw : raw.slice(0, MAX_FILE_BYTES);
  } catch {
    return '';
  }
}

/**
 * Snapshot all workspace code and test files immediately before entering a repair round
 * (or after a passing repair test run) so cross-file moves and newly created helper modules
 * are captured verbatim.
 */
export function captureWorkspaceSnapshot(cwd) {
  const files = new Map();
  for (const rel of walkWorkspaceCodeFiles(cwd)) {
    files.set(rel, readBoundedFile(cwd, rel));
  }
  return files;
}

/**
 * Identical stock findings prompt used by BOTH arms so pre-delivery annotations are excluded.
 */
export function formatStockFindingsPrompt(findings = [], summary = '') {
  const lines = [
    'The independent code review reported blocking issues on the current workspace. Resolve every blocking issue, preserve existing passing behavior, and verify with the project test suite before finishing.',
    '',
  ];
  if (summary) lines.push(`Review summary: ${summary}`, '');
  for (let i = 0; i < findings.length; i += 1) {
    const f = findings[i];
    lines.push(`${i + 1}. [blocking] ${f.path}: ${f.summary}`);
    if (f.detail) lines.push(`   Detail: ${f.detail}`);
    if (f.correction) lines.push(`   Requested fix: ${f.correction}`);
  }
  return lines.join('\n');
}

// Language-neutral structural patterns (zero benchmark or fixture identifiers)
const RE_OUTER_WRAPPER_DEF =
  /\b(?:new\s+Proxy\s*\(|ProxyFactory\b|Advised\b|(?:shield|guard|wrap|proxy|decorate)With[A-Z][A-Za-z0-9_]*\s*\(|(?:shield|guard|wrap|proxy)_with_[a-z0-9_]+\s*\()/;
const RE_INNER_TARGET_LINK =
  /\b(?:WRAPPED_TARGET|_wrapped_target|wrapped_target|_inner_target|inner_target|_inner_callable|inner_callable|targetSource|TargetSource|getTargetSource)\b/;

function isOuterWrapperModule(content) {
  if (!content) return false;
  return RE_OUTER_WRAPPER_DEF.test(content) && RE_INNER_TARGET_LINK.test(content);
}

const RE_SERIALIZER_FILENAME =
  /(?:^|\/)(?:lockfile|manifest|[^/]*[_-](?:lock|lockfile|manifest)|(?:lockfile|manifest)[_-][^/]*)\.[A-Za-z0-9]+$/i;
const RE_SERIALIZE_WRITE_FN =
  /\b(?:serialize|dump|write_?lock|to_?lock|write_?manifest|save_?manifest)[A-Za-z0-9_]*\b/i;
const RE_SERIALIZE_LOAD_FN =
  /\b(?:reload|load_?lock|from_?lock|parse_?lock|load_?manifest|reload_?manifest|load)[A-Za-z0-9_]*\b/i;
const RE_PRIVATE_SELECTION_FIELD =
  /(?:\.|\[['"])_[A-Za-z0-9_]*(?:candidate|selection|chosen|choice|picked|raw|winner|alternative|variant)[A-Za-z0-9_]*/i;

function isSerializerModule(relPath, content) {
  if (!content) return false;
  const hasSerializerFilename = RE_SERIALIZER_FILENAME.test(relPath);
  const hasPrivateSelection = RE_PRIVATE_SELECTION_FIELD.test(content);
  if (!hasSerializerFilename && !hasPrivateSelection) return false;
  return (
    RE_SERIALIZE_WRITE_FN.test(content) &&
    RE_SERIALIZE_LOAD_FN.test(content) &&
    (hasPrivateSelection ||
      /\bJSON\.(?:stringify|parse)\b|\bjson\.(?:dumps|loads|Marshal|Unmarshal)\b/.test(content))
  );
}

const RE_DIRECT_PERSIST_IN_LOOP =
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s]+\s+in\s+|for\s+[^{]+\{)[\s\S]{0,650}?\.\s*(?:save|Save|write[A-Za-z0-9_]*|Write[A-Za-z0-9_]*|persist[A-Za-z0-9_]*|Persist[A-Za-z0-9_]*|checkpoint[A-Za-z0-9_]*|Checkpoint[A-Za-z0-9_]*)\s*\(/;

const RE_STEP_HOOK_CALL =
  /(?:\?\.|\.)\s*(?:AfterStep|OnStep[A-Za-z0-9_]*|PostState[A-Za-z0-9_]*|PersistState|onStep[A-Za-z0-9_]*|afterStep|after_step|on_step[A-Za-z0-9_]*)\s*(?:\?\.)?\s*\(/;
const RE_STEP_HOOK_IN_LOOP = new RegExp(
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s]+\s+in\s+|for\s+[^{]+\{)[\s\S]{0,750}?/.source +
    RE_STEP_HOOK_CALL.source,
);

const RE_DISK_PERSIST_IMPL =
  /\b(?:WriteFile|writeFileSync|json\.dump|os\.WriteFile)\b|\.\s*(?:Save|writeCheckpoint|save_checkpoint|WriteCheckpoint|WriteState)\s*\(/;

const RE_STORE_READER_API =
  /\b(?:Open[A-Z][A-Za-z0-9_]*|open_[a-z0-9_]+|[A-Z][A-Za-z0-9_]*\.open\b|readLatest\b|Load\s*\(\s*\)|RefreshState\s*\(\s*\)|read_latest\b)/;

function isPerStepLoopContent(content) {
  return Boolean(content) && (RE_DIRECT_PERSIST_IN_LOOP.test(content) || RE_STEP_HOOK_IN_LOOP.test(content));
}

// Local string/formatting buffer names excluded from lifecycle accounting targets
const NON_ACCOUNTING_LOCAL_BUFFERS = new Set([
  'lines',
  'line',
  'parts',
  'chunks',
  'buf',
  'buffer',
  'out',
  'output',
  'rows',
  'row',
  'cols',
  'columns',
  'tokens',
  'segments',
  'items',
  'cells',
  'words',
  'chars',
  'text',
  'str',
  'strings',
  'formatted',
  'rendered',
  'labels',
  'headers',
  'blocks',
  'messages',
  'errors',
  'warnings',
]);

// Accounting statement must reference either a record/count/track/collect/audit/hook/instrument
// helper OR a stateful/collection mutation on a non-formatting target.
const RE_LIFECYCLE_ACCOUNTING_CALL =
  /\b(?:record|count|track|collect|audit|register|index|capture|inspect)[A-Za-z0-9_]*(?:Hook|Instrument|Advice|Advisor|Handler|Span|Metric|Interceptor|Decorator|Middleware|Accounting|Target|Meta)?\s*\(/i;

const RE_STATEFUL_ACCOUNTING_MUTATION =
  /(?:\b(?:this|self|state|ctx|ledger|registry|metrics|stats|tracker|accounting|hooks|spans|invocations|instrumented)\.[A-Za-z_][A-Za-z0-9_]*)\s*\.(?:set|add|push|append)\s*\(|(?:\b(?:ledger|registry|metrics|stats|tracker|accounting|hooks|spans|invocations|instrumented)[A-Za-z0-9_]*)\s*(?:\.(?:set|add|push|append)\s*\(|\[[^\]]+\]\s*=)/i;

const RE_UNWRAP_LOOP =
  /(?<!\.)\b(?:while|for)\s*(?:\(|[A-Za-z_][A-Za-z0-9_,\s]*\bin\b)[\s\S]{0,180}?\b(?:WRAPPED_TARGET|_wrapped_target|wrapped_target|_inner_target|inner_target|_inner_callable|inner_callable|targetSource|TargetSource|getTargetSource|unwrap[A-Z_][A-Za-z0-9_]*)\b/;

function extractLifecycleAccountingTargets(text) {
  const targets = new Set();
  const src = String(text ?? '');
  for (const m of src.matchAll(
    /(?<!\b(?:function|def|func)\s+)\b((?:record|count|track|collect|audit|capture|inspect)[A-Za-z0-9_]*)\s*\(/gi,
  )) {
    const fn = m[1].trim();
    if (fn && !/^format|^render|^sanitize|^pad/i.test(fn)) targets.add(fn.toLowerCase());
  }
  for (const m of src.matchAll(
    /\b(?:(?:this|self|state|ctx)\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\.(?:set|add|push|append)\s*\(/g,
  )) {
    const id = m[1].trim().toLowerCase();
    if (
      id &&
      !NON_ACCOUNTING_LOCAL_BUFFERS.has(id) &&
      /(?:record|count|track|collect|audit|ledger|registry|metric|stat|hook|span|instrument|handler|meta|advice|advisor|middleware|decorator|intercept|account)/i.test(
        id,
      )
    ) {
      targets.add(id);
    }
  }
  for (const m of src.matchAll(
    /\b([A-Za-z_][A-Za-z0-9_]*(?:ledger|registry|metrics|stats|hooks|spans|invocations|instrumented|accounting)[A-Za-z0-9_]*)\s*\[[^\]]+\]\s*=/gi,
  )) {
    targets.add(m[1].trim().toLowerCase());
  }
  return targets;
}

function hasLifecycleAccountingSignal(text) {
  const src = String(text ?? '');
  if (!src.trim()) return false;
  if (extractLifecycleAccountingTargets(src).size > 0) return true;
  return RE_LIFECYCLE_ACCOUNTING_CALL.test(src) && RE_STATEFUL_ACCOUNTING_MUTATION.test(src);
}

const GENERIC_METHOD_NAMES = new Set([
  'constructor',
  'toString',
  'valueOf',
  'render',
  'format',
  'entries',
  'values',
  'filter',
  'reduce',
  'length',
  'return',
  'switch',
  'import',
  'export',
]);

function extractExportedOrDefinedSymbols(content) {
  const syms = new Set();
  if (!content) return syms;
  const re =
    /\b(?:export\s+(?:async\s+)?(?:function|class|const|let)|def|func(?:\s*\([^)]+\))?|class|interface|type|struct)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/g;
  for (const m of content.matchAll(re)) {
    if (!GENERIC_METHOD_NAMES.has(m[1])) syms.add(m[1]);
  }
  // Object/class method declarations (e.g. `useDecorator(fn) {`, `recordInstrumentation(name, target) {`)
  const methodRe = /^\s*(?:async\s+)?([A-Za-z_][A-Za-z0-9_]{5,})\s*\([^)]*\)\s*\{/gm;
  for (const m of content.matchAll(methodRe)) {
    if (!GENERIC_METHOD_NAMES.has(m[1])) syms.add(m[1]);
  }
  // Shared Symbol.for('...') registry keys
  for (const m of content.matchAll(/Symbol\.for\s*\(\s*['"]([^'"]{4,})['"]\s*\)/g)) {
    syms.add(m[1]);
  }
  return syms;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fileReferencesOther(srcPath, srcContent, dstPath, dstContent) {
  if (!srcContent || !dstPath) return false;
  if (srcPath === dstPath) return true;
  const dstStem = posix.basename(dstPath).replace(/\.[^.]+$/, '');
  if (dstStem.length >= 4 && new RegExp(`\\b${escapeRegExp(dstStem)}\\b`).test(srcContent)) {
    return true;
  }
  const dstSyms = extractExportedOrDefinedSymbols(dstContent);
  for (const sym of dstSyms) {
    if (sym.includes('.')) {
      if (srcContent.includes(sym)) return true;
    } else if (new RegExp(`\\b${escapeRegExp(sym)}\\b`).test(srcContent)) {
      return true;
    }
  }
  return false;
}

/**
 * Concrete counterpart linkage across two files (bounded BFS up to 3 hops through direct
 * module/symbol references or shared private selection fields, e.g.
 * `hook_accounting.py -> engine.py -> wiring.py -> execution_shield.py`).
 */
function hasConcreteCrossFileLink(pathA, pathB, prodContents, maxHops = 3) {
  if (!pathA || !pathB) return false;
  if (pathA === pathB) return true;
  const bodyA = prodContents.get(pathA) ?? '';
  const bodyB = prodContents.get(pathB) ?? '';
  if (fileReferencesOther(pathA, bodyA, pathB, bodyB)) return true;
  if (fileReferencesOther(pathB, bodyB, pathA, bodyA)) return true;

  for (const m of bodyB.matchAll(
    /(?:\.|\[['"])(_[A-Za-z0-9_]*(?:candidate|selection|chosen|choice|picked|raw|winner|alternative|variant)[A-Za-z0-9_]*)/gi,
  )) {
    if (bodyA.includes(m[1])) return true;
  }
  for (const m of bodyA.matchAll(
    /(?:\.|\[['"])(_[A-Za-z0-9_]*(?:candidate|selection|chosen|choice|picked|raw|winner|alternative|variant)[A-Za-z0-9_]*)/gi,
  )) {
    if (bodyB.includes(m[1])) return true;
  }

  const visited = new Set([pathA]);
  let frontier = [pathA];
  for (let hop = 0; hop < maxHops && frontier.length > 0; hop += 1) {
    const next = [];
    for (const cur of frontier) {
      const curBody = prodContents.get(cur) ?? '';
      for (const [otherPath, otherBody] of prodContents.entries()) {
        if (visited.has(otherPath)) continue;
        if (
          fileReferencesOther(cur, curBody, otherPath, otherBody) ||
          fileReferencesOther(otherPath, otherBody, cur, curBody)
        ) {
          if (otherPath === pathB) return true;
          visited.add(otherPath);
          next.push(otherPath);
        }
      }
    }
    frontier = next;
  }
  return false;
}

function toFileMap(input) {
  if (!input) return null;
  if (input instanceof Map) {
    return new Map(
      [...input.entries()].map(([k, v]) => [String(k).replaceAll('\\', '/').replace(/^\.\//, ''), String(v ?? '')]),
    );
  }
  if (typeof input === 'object') {
    return new Map(
      Object.entries(input).map(([k, v]) => [String(k).replaceAll('\\', '/').replace(/^\.\//, ''), String(v ?? '')]),
    );
  }
  return null;
}

function diffLinesWithContext(beforeLines, afterLines, contextLines = 3) {
  // Simple count-based line delta + ±contextLines window around changed lines in afterLines/beforeLines
  const beforeCounts = new Map();
  for (const l of beforeLines) {
    const k = l.trim();
    if (k) beforeCounts.set(k, (beforeCounts.get(k) ?? 0) + 1);
  }
  const afterCounts = new Map();
  for (const l of afterLines) {
    const k = l.trim();
    if (k) afterCounts.set(k, (afterCounts.get(k) ?? 0) + 1);
  }

  const added = [];
  const addedIndices = [];
  const remainingBefore = new Map(beforeCounts);
  for (let i = 0; i < afterLines.length; i += 1) {
    const k = afterLines[i].trim();
    if (!k) continue;
    const rem = remainingBefore.get(k) ?? 0;
    if (rem > 0) {
      remainingBefore.set(k, rem - 1);
    } else {
      added.push(afterLines[i]);
      addedIndices.push(i);
    }
  }

  const removed = [];
  const remainingAfter = new Map(afterCounts);
  for (let i = 0; i < beforeLines.length; i += 1) {
    const k = beforeLines[i].trim();
    if (!k) continue;
    const rem = remainingAfter.get(k) ?? 0;
    if (rem > 0) {
      remainingAfter.set(k, rem - 1);
    } else {
      removed.push(beforeLines[i]);
    }
  }

  // Also include ±contextLines around any changed line index so edits to branch headers
  // (e.g., `elif ...:` -> `else:` inside `apply_overrides`) retain their enclosing context.
  const ctxSet = new Set();
  for (const idx of addedIndices) {
    for (let j = Math.max(0, idx - contextLines); j <= Math.min(afterLines.length - 1, idx + contextLines); j += 1) {
      ctxSet.add(j);
    }
  }
  // If only lines were deleted (e.g. removing an `if` guard), locate first differing index.
  if (addedIndices.length === 0 && removed.length > 0) {
    let firstDiff = 0;
    while (firstDiff < beforeLines.length && firstDiff < afterLines.length && beforeLines[firstDiff] === afterLines[firstDiff]) {
      firstDiff += 1;
    }
    for (let j = Math.max(0, firstDiff - contextLines); j <= Math.min(afterLines.length - 1, firstDiff + contextLines); j += 1) {
      ctxSet.add(j);
    }
  }
  const hunkContext = [...ctxSet]
    .sort((a, b) => a - b)
    .map((i) => afterLines[i])
    .join('\n');

  return { added, removed, hunkContext };
}

function buildSnapshotSections(preMap, postMap) {
  const allPaths = new Set([...preMap.keys(), ...postMap.keys()]);
  const sections = [];
  for (const rel of allPaths) {
    const before = preMap.get(rel) ?? '';
    const after = postMap.get(rel) ?? '';
    if (before === after) continue;
    const isNewFile = !preMap.has(rel) || before.length === 0;
    const beforeLines = before.split(/\r?\n/);
    const afterLines = after.split(/\r?\n/);
    const { added, removed, hunkContext } = diffLinesWithContext(beforeLines, afterLines, 4);
    if (added.length === 0 && removed.length === 0) continue;
    sections.push({
      path: rel,
      isNewFile,
      isTest: isParityTestFilePath(rel),
      beforeText: before,
      afterText: after,
      added,
      removed,
      addedText: added.join('\n'),
      removedText: removed.join('\n'),
      hunkContext,
    });
  }
  return sections;
}

function splitAddedTestBlocks(addedTestsBlob) {
  if (!addedTestsBlob.trim()) return [];
  const parts = addedTestsBlob.split(
    /(?=^\s*(?:(?:async\s+)?function\s+test\w*|it\s*\(|test\s*\(|def\s+test_[A-Za-z0-9_]+|func\s+Test[A-Za-z0-9_]+|@Test\b))/m,
  );
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * Post-repair snapshot delta parity detector (`$0`, zero finish holds).
 * Compares `preRepairFiles` (captured right before the repair round) against `postRepairFiles`
 * (captured on first green test run), covering same-file moves, cross-file moves, and edits
 * into newly created helper modules, while enforcing concrete caller/reader/accounting links.
 */
export function detectRepairDeltaParityGap({
  cwd = null,
  preRepairFiles = null,
  postRepairFiles = null,
} = {}) {
  const preMap = toFileMap(preRepairFiles);
  const postMap = toFileMap(postRepairFiles ?? (cwd ? captureWorkspaceSnapshot(cwd) : null));
  if (!preMap || !postMap) {
    return { triggered: false, triggers: [], bullets: [], primaryBullet: null };
  }

  const sections = buildSnapshotSections(preMap, postMap);
  const prodSections = sections.filter((s) => !s.isTest);
  const testSections = sections.filter((s) => s.isTest);
  if (prodSections.length === 0) {
    return { triggered: false, triggers: [], bullets: [], primaryBullet: null };
  }

  const prodContents = new Map();
  for (const [rel, body] of postMap.entries()) {
    if (!isParityTestFilePath(rel)) prodContents.set(rel, body);
  }
  const prodFiles = [...prodContents.keys()];

  const addedTestsBlob = testSections.map((s) => s.addedText).join('\n');
  const testBlocks = splitAddedTestBlocks(addedTestsBlob);

  const triggers = [];
  const bullets = [];

  // 1. Cross-file / same-file displaced lifecycle accounting across an outer wrapper/proxy layer
  const wrapperFiles = prodFiles.filter((rel) => isOuterWrapperModule(prodContents.get(rel) ?? ''));
  if (wrapperFiles.length > 0) {
    const removedAccSections = prodSections.filter((s) => hasLifecycleAccountingSignal(s.removedText));
    const addedAccSections = prodSections.filter((s) => hasLifecycleAccountingSignal(s.addedText));

    if (removedAccSections.length > 0 && addedAccSections.length > 0) {
      const removedTargets = new Set(
        removedAccSections.flatMap((s) => [...extractLifecycleAccountingTargets(s.removedText)]),
      );

      // Prefer sections that directly share the moved accounting target (and newly created modules)
      const orderedAdded = [...addedAccSections].sort((a, b) => {
        const aTargets = extractLifecycleAccountingTargets(a.addedText);
        const bTargets = extractLifecycleAccountingTargets(b.addedText);
        const aShare = [...aTargets].some((t) => removedTargets.has(t)) ? 1 : 0;
        const bShare = [...bTargets].some((t) => removedTargets.has(t)) ? 1 : 0;
        if (bShare !== aShare) return bShare - aShare;
        return Number(b.isNewFile) - Number(a.isNewFile);
      });

      for (const addSec of orderedAdded) {
        const addedTargets = extractLifecycleAccountingTargets(addSec.addedText);
        // If accounting was only cosmetically rewritten in place inside the same file
        // (same target count before and after without moving across functions/files), skip.
        const movedCrossFile = removedAccSections.some((remSec) => remSec.path !== addSec.path);
        if (!movedCrossFile) {
          const sameFileRem = removedAccSections.find((remSec) => remSec.path === addSec.path);
          if (sameFileRem) {
            const sameFileRemTargets = extractLifecycleAccountingTargets(sameFileRem.removedText);
            const allSame =
              addedTargets.size > 0 &&
              sameFileRemTargets.size === addedTargets.size &&
              [...addedTargets].every((t) => sameFileRemTargets.has(t));
            // Same-file rewrite of a single call expression (e.g. `const x = collectHooks(h)` ->
            // `return format(collectHooks(h))`) is not a cross-function lifecycle relocation.
            if (allSame && sameFileRem.removed.length <= 2 && addSec.added.length <= 2) continue;
          }
        }

        const sharesAccountingTarget =
          removedTargets.size > 0 &&
          addedTargets.size > 0 &&
          [...addedTargets].some((t) => removedTargets.has(t));
        const hasCrossFileLinkToRemoved = removedAccSections.some((remSec) =>
          hasConcreteCrossFileLink(remSec.path, addSec.path, prodContents),
        );
        if (!sharesAccountingTarget && !hasCrossFileLinkToRemoved) continue;

        const linkedWrapper = wrapperFiles.find(
          (wf) =>
            hasConcreteCrossFileLink(addSec.path, wf, prodContents) ||
            removedAccSections.some((remSec) => hasConcreteCrossFileLink(remSec.path, wf, prodContents)),
        );
        if (!linkedWrapper) continue;

        // Check whether the moved-to module OR any non-wrapper accounting provider module it
        // references already unwraps inner targets.
        const anyUnwrapsInner =
          RE_UNWRAP_LOOP.test(addSec.afterText) ||
          RE_INNER_TARGET_LINK.test(addSec.afterText) ||
          prodFiles.some((pf) => {
            if (pf === linkedWrapper) return false;
            const body = prodContents.get(pf) ?? '';
            return (
              fileReferencesOther(addSec.path, addSec.afterText, pf, body) &&
              (RE_UNWRAP_LOOP.test(body) || RE_INNER_TARGET_LINK.test(body))
            );
          });
        if (anyUnwrapsInner) continue;

        const hasCombinedBlock = testBlocks.some(
          (blk) =>
            /\b(?:shield|guard|bulkhead|deadline|wrapper|proxy|concurrency)\b/i.test(blk) &&
            /(?:@[A-Za-z_][A-Za-z0-9_]*|\b(?:attach|use|decorate|intercept|middleware|span|hook|advisor|instrument|ledger)[A-Za-z0-9_]*)/i.test(
              blk,
            ),
        );
        if (!hasCombinedBlock) {
          triggers.push(`delta:displaced_hook_composition:${addSec.path}:${linkedWrapper}`);
          bullets.push(
            `[repair-delta-parity-audit] Repair moved lifecycle accounting into \`${addSec.path}\` while \`${linkedWrapper}\` wraps targets in an outer guard/proxy without unwrapping inner target metadata or running a combined test. Inspect \`${linkedWrapper}\`, unwrap inner target links (or record before outer wrapping without double-counting), and verify with ONE test enabling both custom instrumentation AND the outer wrapper from \`${linkedWrapper}\` simultaneously.`,
          );
          break;
        }
      }
    }
  }

  // 2. Override/force precedence edit in a resolver linked to a sibling serializer/loader
  const serializerFiles = prodFiles.filter((rel) => isSerializerModule(rel, prodContents.get(rel) ?? ''));
  for (const serializerFile of serializerFiles) {
    const editedResolver = prodSections.find(
      (s) =>
        s.path !== serializerFile &&
        /\b(?:force|forced|override\w*|precedence|supersede\w*|inherit\w*)\b/i.test(
          `${s.addedText}\n${s.hunkContext}`,
        ) &&
        hasConcreteCrossFileLink(s.path, serializerFile, prodContents),
    );
    if (!editedResolver) continue;
    const updatedSerializerOrPrivateField = prodSections.some(
      (s) => s.path === serializerFile || RE_PRIVATE_SELECTION_FIELD.test(s.addedText),
    );
    const hasRoundTripBlock = testBlocks.some(
      (blk) => RE_SERIALIZE_WRITE_FN.test(blk) && RE_SERIALIZE_LOAD_FN.test(blk),
    );
    if (!updatedSerializerOrPrivateField || !hasRoundTripBlock) {
      triggers.push(`delta:resolution_persistence_roundtrip:${editedResolver.path}:${serializerFile}`);
      bullets.push(
        `[repair-delta-parity-audit] Repair modified override/precedence logic in \`${editedResolver.path}\` while persisted serialization lives in \`${serializerFile}\`, without updating serialized selection fields and testing a full round-trip reload. Read \`${serializerFile}\` to align serialized fields with the resolved override, and run ONE test on an overridden input asserting \`resolved decision == serialized record == reloaded decision\`.`,
      );
      break;
    }
  }

  // 3. Interrupted loop error-path edit linked to a per-step checkpoint persistence store
  const loaderCandidates = prodFiles.filter((rel) => {
    const c = prodContents.get(rel) ?? '';
    return RE_STORE_READER_API.test(c) && RE_DISK_PERSIST_IMPL.test(c);
  });
  if (loaderCandidates.length > 0) {
    for (const sec of prodSections) {
      if (!isPerStepLoopContent(sec.afterText)) continue;
      const linkedLoader = loaderCandidates.find((lf) => hasConcreteCrossFileLink(sec.path, lf, prodContents));
      if (!linkedLoader) continue;

      const touchesErrorOrAbort =
        /\b(?:catch\b|except\b|err\s*!=\s*nil|abort|failed|rollback|interrupt)/i.test(
          `${sec.addedText}\n${sec.hunkContext}`,
        ) ||
        (/\b(?:catch\b|except\b|err\s*!=\s*nil)\b/.test(sec.afterText) &&
          /\b(?:status|aborted|failed|error|state)\b/i.test(`${sec.addedText}\n${sec.hunkContext}`));
      const flushesOnInterrupt =
        RE_STEP_HOOK_CALL.test(sec.addedText) ||
        /(?:\?\.|\.)\s*(?:save|Save|write[A-Za-z0-9_]*|Write[A-Za-z0-9_]*|persist[A-Za-z0-9_]*|Persist[A-Za-z0-9_]*|checkpoint[A-Za-z0-9_]*|Checkpoint[A-Za-z0-9_]*|AfterBatch|OnAbort|afterBatch|onAbort|after_batch|on_abort)\s*(?:\?\.)?\s*\(/.test(
          sec.addedText,
        );
      const hasFreshReaderBlock = testBlocks.some(
        (blk) =>
          /\b(?:Open[A-Z]\w*|open_[a-z0-9_]+|[A-Z]\w*\.open)\s*\(/.test(blk) &&
          /\.\s*(?:readLatest|Load|RefreshState|read_latest)\s*\(/.test(blk),
      );
      if (touchesErrorOrAbort && (!flushesOnInterrupt || !hasFreshReaderBlock)) {
        triggers.push(`delta:interrupted_checkpoint_durability:${sec.path}:${linkedLoader}`);
        bullets.push(
          `[repair-delta-parity-audit] Repair modified interrupted/error handling in per-step checkpointed loop \`${sec.path}\` without flushing the updated state to \`${linkedLoader}\` before returning and verifying reload via a fresh reader instance. Flush the updated state on early error return and verify with ONE test opening a fresh reader from \`${linkedLoader}\`.`,
        );
        break;
      }
    }
  }

  return {
    triggered: bullets.length > 0,
    triggers,
    bullets,
    primaryBullet: bullets[0] ?? null,
  };
}
