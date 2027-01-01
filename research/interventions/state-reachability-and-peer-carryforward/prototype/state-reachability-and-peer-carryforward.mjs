// State-Reachability & Concrete Consumer Verification + Confirmed-Defect Peer Carry-Forward
// (`state-reachability-and-peer-carryforward`, Study 35).
//
// Zero-LLM-cost ($0), fixture-independent structural audit for follow-up isolated review.
// Produces ZERO builder finish holds and ZERO mandatory edit directives.
// Fires at most one targeted reviewer verification question ("Which state must the test create,
// which consumer implementation observes the result, and what would fail if the disputed behavior
// were removed?") across four general post-repair blind spots:
//   1. `confirmed_peer_consumer_carryforward`:
//      Builder migrated >= 1 caller off a shared raw/unfiltered accessor listed in an earlier
//      `1..4`-peer annotation, while leaving an unedited AND unread peer entrypoint calling that
//      same accessor.
//   2. `single_target_callback_multi_entity_mutation`:
//      Repair mutates multiple dependent/derived entities in memory while invoking an intermediate
//      persistence callback for only the single primary step key, and a sibling receiver module
//      copies/persists only that single key per call while tests never reload from disk after
//      mid-run failure.
//   3. `post_baseline_count_inflation_mixed_state`:
//      Repair adds or broadens a dirty-registry count/recount alongside an exclusion rule while
//      tests never combine 1 included write + 1 excluded entity actively mutated into its dirty
//      state in the same operation.
//   4. `conditional_recursion_stopping_pair`:
//      Repair modifies conditional branch traversal under a recursion/depth budget so both
//      branches can expand past a base case, while tests do not verify both shallow (< limit, 0
//      errors) and deep (> limit) inputs on an accumulator/length-predicate recursion.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';

const GIT_TIMEOUT_MS = 3_000;
const MAX_SCAN_FILES = 96;
const MAX_FILE_BYTES = 96 * 1024;
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.ex']);

const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$|Test\.java$/i;

const PEER_ENTRYPOINT_PATH_RE =
  /(?:^|\/)(?:cmd|cli|runner|shell|repl|console|tester|handlers?|routes?|endpoints?|commands?)\//i;

export function isTestFilePath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return RE_TEST_PATH.test(norm);
}

function toPosix(raw) {
  return String(raw ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
}

function listWorkspaceCodeFiles(cwd) {
  if (!cwd || !existsSync(cwd)) return [];
  const results = [];
  const walk = (relDir, depth) => {
    if (depth > 5 || results.length >= MAX_SCAN_FILES) return;
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries = [];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= MAX_SCAN_FILES) break;
      if (
        ent.name.startsWith('.') ||
        ent.name === 'node_modules' ||
        ent.name === 'vendor' ||
        ent.name === '__pycache__' ||
        ent.name === 'target' ||
        ent.name === 'dist' ||
        ent.name === 'build'
      ) {
        continue;
      }
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(rel, depth + 1);
      } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        results.push(rel);
      }
    }
  };
  walk('', 0);
  return results;
}

function readBoundedFile(cwd, relPath) {
  try {
    const raw = readFileSync(join(cwd, relPath), 'utf8');
    return raw.length <= MAX_FILE_BYTES ? raw : raw.slice(0, MAX_FILE_BYTES);
  } catch {
    return '';
  }
}

function readGitBaseFile(cwd, baseRef, relPath) {
  if (!cwd || !relPath) return '';
  try {
    return execFileSync('git', ['show', `${baseRef || 'HEAD'}:${toPosix(relPath)}`], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 2 * 1024 * 1024,
    });
  } catch {
    return '';
  }
}

function runGitDiff(cwd, baseRef = 'HEAD') {
  if (!cwd) return '';
  try {
    return execFileSync('git', ['diff', '--no-color', '-U4', baseRef, '--'], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch {
    return '';
  }
}

function parseDiffSections(diffText) {
  if (!diffText || !diffText.trim()) return [];
  const rawSections = diffText.split(/^diff --git /m).slice(1);
  const parsed = [];
  for (const sec of rawSections) {
    const lines = sec.split('\n');
    const plusHeader = lines.find((l) => l.startsWith('+++ b/'));
    const minusHeader = lines.find((l) => l.startsWith('--- a/'));
    const path = toPosix(plusHeader ? plusHeader.slice(6) : minusHeader ? minusHeader.slice(6) : '');
    if (!path || path === '/dev/null') continue;
    const added = [];
    const removed = [];
    for (const rawHunk of sec.split(/^@@ /m).slice(1)) {
      const hLines = rawHunk.split('\n').slice(1);
      for (const l of hLines) {
        if (l.startsWith('+') && !l.startsWith('+++')) added.push(l.slice(1));
        else if (l.startsWith('-') && !l.startsWith('---')) removed.push(l.slice(1));
      }
    }
    parsed.push({
      path,
      isTest: isTestFilePath(path),
      addedText: added.join('\n'),
      removedText: removed.join('\n'),
    });
  }
  return parsed;
}

function splitTestBlocks(blob) {
  if (!blob || !blob.trim()) return [];
  return blob
    .split(
      /(?=^\s*(?:(?:async\s+)?function\s+test\w*|it\s*\(|test\s*\(|def\s+test_[A-Za-z0-9_]+|func\s+Test[A-Za-z0-9_]+|@Test\b))/m,
    )
    .map((b) => b.trim())
    .filter(Boolean);
}

function fileDeclaresMethod(sourceText, accessor) {
  const esc = accessor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?:^|\\n)[ \\t]*(?:func[ \\t]+\\([^)]+\\)[ \\t]*${esc}\\b|def[ \\t]+${esc}\\s*\\(|(?:pub(?:\\([^)]*\\))?[ \\t]+)?(?:async[ \\t]+)?fn[ \\t]+${esc}\\b|(?:public|protected|private)?[ \\t]*(?:static[ \\t]+|final[ \\t]+)*[\\w<>\\[\\], ?]+[ \\t]+${esc}\\s*\\(|${esc}\\s*\\([^)]*\\)\\s*\\{)`,
  ).test(sourceText);
}

/**
 * Deterministic peer-reader discovery matching `isolated-review.mjs:buildFindingPeerReaderAnnotations`:
 * given Round-1 findings, finds narrow (`1..4` peers, `<= 8` total repo callers) entrypoint peers
 * calling the same `.accessor()` flagged by a finding.
 */
export function discoverPeerAccessorAnnotations(findings = [], cwd = null) {
  const byIdx = new Map();
  const records = [];
  if (!cwd || !Array.isArray(findings) || findings.length === 0) {
    return { annotations: byIdx, records };
  }

  const allFiles = listWorkspaceCodeFiles(cwd).filter((rel) => !isTestFilePath(rel));
  const contents = new Map(allFiles.map((rel) => [rel, readBoundedFile(cwd, rel)]));

  for (let idx = 0; idx < findings.length; idx += 1) {
    const f = findings[idx];
    if (!f || String(f.severity ?? 'blocking').toLowerCase() !== 'blocking') continue;
    const anchorPath = toPosix(f.file ?? f.path ?? '');
    const anchorSrc = anchorPath ? (contents.get(anchorPath) ?? '') : '';
    const text = [f.summary, f.detail].filter(Boolean).join('\n');

    const accCandidates = new Set();
    for (const m of text.matchAll(/\.([A-Za-z_][A-Za-z0-9_]{3,})\s*\(\s*\)/g)) {
      accCandidates.add(m[1]);
    }
    if (anchorSrc && Number.isInteger(f.line) && f.line >= 1) {
      const lines = anchorSrc.split(/\r?\n/);
      const slice = lines.slice(Math.max(0, f.line - 4), Math.min(lines.length, f.line + 4)).join('\n');
      for (const m of slice.matchAll(/\b[A-Za-z_$][\w$]*\s*(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
        accCandidates.add(m[1]);
      }
    }

    for (const acc of [...accCandidates].slice(0, 3)) {
      const esc = acc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const callRe = new RegExp(`\\b[A-Za-z_$][\\w$]*\\s*(?:\\.|->)${esc}\\s*\\(`);
      let totalCallerFiles = 0;
      const peers = [];

      for (const rel of allFiles) {
        const src = contents.get(rel) ?? '';
        if (!src || !src.includes(acc) || fileDeclaresMethod(src, acc)) continue;
        const lines = src.split(/\r?\n/);
        let firstLine = null;
        let firstSnippet = '';
        for (let ln = 0; ln < lines.length; ln += 1) {
          if (callRe.test(lines[ln])) {
            firstLine = ln + 1;
            firstSnippet = lines[ln].trim().replace(/\s+/g, ' ').slice(0, 88);
            break;
          }
        }
        if (firstLine === null) continue;
        totalCallerFiles += 1;
        if (totalCallerFiles > 8) break;
        if (rel === anchorPath) continue;
        if (!PEER_ENTRYPOINT_PATH_RE.test(rel) && !/(?:export|archive|dump|report|graph|inspect)/i.test(rel)) {
          continue;
        }
        peers.push({ path: rel, line: firstLine, snippet: firstSnippet });
      }

      if (totalCallerFiles > 8 || peers.length === 0 || peers.length > 4) continue;
      const formatted = peers
        .map((p) => (p.snippet ? `${p.path}:${p.line} (\`${p.snippet}\`)` : `${p.path}:${p.line}`))
        .join(', ');
      byIdx.set(
        idx,
        `   > Peer callers of .${acc}() across workspace entrypoints (check <spec> whether the same issue applies — keep intentional raw/fallback readers intact): ${formatted}`,
      );
      records.push({ accessor: acc, anchorPath, peers });
      break;
    }
  }

  return { annotations: byIdx, records };
}

/**
 * Identical Round-1 builder prompt used by BOTH `stock` and `state-reachability-and-peer-carryforward`
 * (including standard peer-caller annotations from `isolated-review.mjs`).
 */
export function formatRoundOneFindingsPrompt(findings = [], reviewSummary = 'Reviewer reported blocking defects:', { cwd = null } = {}) {
  const { annotations, records } = discoverPeerAccessorAnnotations(findings, cwd);
  const lines = [
    'An isolated code review of your current implementation returned verdict `needs-fix`.',
    reviewSummary,
    '',
  ];
  findings.forEach((f, idx) => {
    const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'workspace';
    lines.push(`${idx + 1}. [${String(f.severity ?? 'blocking').toUpperCase()}] ${loc} — ${f.summary}`);
    if (f.detail) lines.push(`   Detail: ${f.detail}`);
    if (annotations.has(idx)) lines.push(annotations.get(idx));
  });
  lines.push(
    '',
    'Read SPEC.md and the relevant source and test files, fix all valid blocking defects without breaking existing passing behavior, and verify by running the repository test suite before finishing.',
  );
  return { prompt: lines.join('\n'), peerRecords: records };
}

// ---------------------------------------------------------------------------
// Four $0 Structural State-Reachability & Confirmed-Peer Checks for Follow-up Review
// ---------------------------------------------------------------------------

function checkConfirmedPeerCarryForward({ cwd, prodSections, peerRecords = [], readPathsDuringRepair = new Set() }) {
  if (!cwd || !Array.isArray(peerRecords) || peerRecords.length === 0) return null;
  const editedProdPaths = new Set(prodSections.map((s) => s.path));

  for (const rec of peerRecords) {
    const esc = rec.accessor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const accCallRe = new RegExp(`\\.${esc}\\s*\\(`);
    // Confirm the builder actually migrated >= 1 caller off `.accessor()` during repair
    const confirmedSharedDefect = prodSections.some(
      (s) => accCallRe.test(s.removedText) && !accCallRe.test(s.addedText) && s.addedText.trim().length > 0,
    );
    if (!confirmedSharedDefect) continue;

    // Prefer entrypoint peers (`cmd/`, `cli/`, `runner/`, `shell/`, etc.) that still call `.accessor()`
    // on disk AND were neither edited nor read during Repair 1.
    const unexaminedPeers = rec.peers.filter((p) => {
      if (editedProdPaths.has(p.path) || readPathsDuringRepair.has(p.path)) return false;
      const disk = readBoundedFile(cwd, p.path);
      return accCallRe.test(disk);
    });
    if (unexaminedPeers.length === 0) continue;

    unexaminedPeers.sort((a, b) => {
      const aEntry = PEER_ENTRYPOINT_PATH_RE.test(a.path) ? 1 : 0;
      const bEntry = PEER_ENTRYPOINT_PATH_RE.test(b.path) ? 1 : 0;
      return bEntry - aEntry;
    });
    const target = unexaminedPeers[0];
    return {
      trigger: `confirmed_peer_consumer_carryforward:${target.path}`,
      block: [
        `[REVIEWER VERIFICATION CHECK — uninspected peer consumer after confirmed \`.${rec.accessor}()\` repair]:`,
        `- Repair migrated caller(s) off \`.${rec.accessor}()\`, confirming the shared reader issue, while peer entrypoint \`${target.path}:${target.line}\` still calls \`.${rec.accessor}()\` and was not read during repair.`,
        `- Read \`${target.path}\` against \`SPEC.md\`: if \`${target.path}\` is intentionally exempt (e.g., raw archive/storage export), leave it untouched; otherwise report the concrete defect observed through \`${target.path}\` and ask for one executable test exercising that consumer.`,
      ].join('\n'),
    };
  }
  return null;
}

const RE_DEPENDENT_FANOUT_MUTATION =
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s:=]+\s+(?:in|range)\s+[^\n{]+)[\s\S]{0,260}?(?:\b(?:Pending|Needs|Stale|Dirty|Invalid|Rebuild|Reindex|Replace)[A-Za-z0-9_]*\s*=\s*(?:true|True)\b|\b(?:pending|needs|stale|dirty|invalid)[A-Za-z0-9_]*\s*=\s*(?:true|True)\b)/;

const RE_HOOK_CALL_SITE =
  /\b(?:hook|sink|observer|notifier|listener|journal|replica|callbacks?)\s*(?:\?\.|\.)\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*([^,)\n]+)/g;

const RE_DISK_WRITE_OP =
  /\b(?:WriteFile|writeFileSync|json\.dump|os\.WriteFile)\b/;

const RE_FRESH_DISK_READER_CALL =
  /\b(?:Open[A-Z][A-Za-z0-9_]*|openFromDisk|open_from_disk|LoadSnapshot|loadSnapshot|readReplica|ReadSnapshot)\s*\(/;

function checkSingleTargetCallbackConsumer({ cwd, prodFiles, prodContents, prodSections, allTestText }) {
  if (!cwd || prodSections.length === 0) return null;

  for (const sec of prodSections) {
    const fullMutator = prodContents.get(sec.path) ?? sec.addedText;
    if (!RE_DEPENDENT_FANOUT_MUTATION.test(sec.addedText) && !RE_DEPENDENT_FANOUT_MUTATION.test(fullMutator)) {
      continue;
    }

    const hookCalls = [...fullMutator.matchAll(RE_HOOK_CALL_SITE)];
    if (hookCalls.length === 0) continue;

    for (const hm of hookCalls) {
      const methodName = hm[1];
      if (/^(?:On(?:Batch|Run)?Complete\w*|Close|FlushAll|Finalize\w*)$/i.test(methodName)) continue;
      const escMethod = methodName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const methodDefRe = new RegExp(
        `(?:func\\s*\\([^)]+\\)\\s*${escMethod}\\s*\\(\\s*([A-Za-z_][A-Za-z0-9_]*)|(?:async\\s+)?${escMethod}\\s*\\(\\s*([A-Za-z_][A-Za-z0-9_]*)|def\\s+${escMethod}\\s*\\(\\s*self\\s*,\\s*([A-Za-z_][A-Za-z0-9_]*))`,
      );

      for (const rel of prodFiles) {
        if (rel === sec.path) continue;
        const body = prodContents.get(rel) ?? '';
        if (!RE_DISK_WRITE_OP.test(body)) continue;
        const defMatch = methodDefRe.exec(body);
        if (!defMatch) continue;
        const keyParam = defMatch[1] || defMatch[2] || defMatch[3];
        if (!keyParam) continue;
        const methodSlice = body.slice(defMatch.index, defMatch.index + 700);
        const escKey = keyParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const indexesSingleKeyOnly = new RegExp(
          `(?:\\[\\s*${escKey}\\s*\\]|\\.get\\s*\\(\\s*${escKey}\\s*\\)|\\.set\\s*\\(\\s*${escKey}\\s*,)`,
        ).test(methodSlice);
        if (!indexesSingleKeyOnly) continue;

        // Check if mutator already invokes `methodName` inside the dependent fan-out loop for each dependent!
        const fanoutMatch = RE_DEPENDENT_FANOUT_MUTATION.exec(fullMutator);
        const fanoutWindow = fanoutMatch
          ? fullMutator.slice(fanoutMatch.index, fanoutMatch.index + 360)
          : '';
        const notifiesEachDependent = new RegExp(`\\.${escMethod}\\s*\\(`).test(fanoutWindow);
        const receiverEditedToCopyAll = prodSections.some((s) => s.path === rel && s.addedText.trim().length > 0);

        const testBlocks = splitTestBlocks(allTestText);
        const hasInterruptedFreshReloadTest = testBlocks.some(
          (blk) =>
            RE_FRESH_DISK_READER_CALL.test(blk) &&
            /\b(?:err\s*==\s*nil|errors\.New|throws|rejects|assertRaises|boom|abort|interrupted)/i.test(blk),
        );

        if ((!notifiesEachDependent && !receiverEditedToCopyAll) || !hasInterruptedFreshReloadTest) {
          return {
            trigger: `single_target_callback_multi_entity_mutation:${rel}`,
            block: [
              `[REVIEWER VERIFICATION CHECK — state reachability through concrete persistence consumer \`${rel}\`]:`,
              `- \`${sec.path}\` mutates dependent/derived entities in memory and calls \`${methodName}(...)\`. Read the concrete receiver implementation in \`${rel}\` before approving:`,
              `  1. Which exact persisted state on disk does \`${rel}\` write during an intermediate \`${methodName}\` call when a later step fails before full completion?`,
              `  2. Which fresh disk/store reader observes that persisted state after interruption?`,
              `  3. Does an executable test reload from disk via that fresh reader after a mid-batch error and assert the dependent entity's persisted flag (failing if dependent persistence is omitted)?`,
            ].join('\n'),
          };
        }
      }
    }
  }
  return null;
}

const RE_EXCLUSION_RULE_SIGNAL =
  /\b(?:exclude\w*|touch_only|only\s+change|without\s+counting|non[-_ ]?billable)\b|(?:\b(?:is_dirty|isDirty)\b[\s\S]{0,160}\b(?:relation|link|member|touch)[A-Za-z0-9_]*)/i;

const RE_BROAD_DIRTY_RECOUNT_ADDED =
  /(?:\b(?:max|Math\.max)\s*\([^)]*(?:dirty|registered|tracked|entries|states)|len\s*\(\s*\[?[^\n]*(?:dirty|registered|tracked)|(?:\b[A-Za-z0-9_]*(?:dirty|registered|tracked)[A-Za-z0-9_]*)(?:\.size|\.length)\b|\bif\b[^\n>]*>\s*0[\s\S]{0,160}(?:dirty|registered|tracked))/i;

const RE_UNFILTERED_DIRTY_PREDICATE_ADDED =
  /\b(?:is_dirty\b|\.isDirty\b|\.dirty\b)(?![^\n]*(?:not\s+|!\s*|\.length\s*>\s*0|\blen\s*\([^)]+\)\s*>\s*0))/;

function checkPostBaselineCountInflation({ cwd, baseRef, prodContents, prodSections, allTestText }) {
  if (!cwd || prodSections.length === 0) return null;

  for (const sec of prodSections) {
    const baseText = readGitBaseFile(cwd, baseRef, sec.path);
    const curText = prodContents.get(sec.path) ?? '';
    if (!baseText || !RE_EXCLUSION_RULE_SIGNAL.test(baseText)) continue;

    const broadRecountAdded =
      RE_BROAD_DIRTY_RECOUNT_ADDED.test(sec.addedText) ||
      (RE_UNFILTERED_DIRTY_PREDICATE_ADDED.test(sec.addedText) &&
        /\b[A-Za-z0-9_]*(?:dirty|registered|tracked)[A-Za-z0-9_]*\b/i.test(curText));
    if (!broadRecountAdded) continue;

    const testBlocks = splitTestBlocks(allTestText);
    const hasMixedIncludedAndMutatedExcludedTest = testBlocks.some((blk) => {
      const mutatesExcludedContainer =
        /\.\s*(?:associate|attach|link|bind|connect)[A-Za-z0-9_]*\s*\(/i.test(blk);
      const addsIncludedItem =
        /\.\s*(?:add|insert|register[A-Za-z0-9_]*|enqueue[A-Za-z0-9_]*|record[A-Za-z0-9_]*)\s*\(/i.test(blk);
      const assertsSingleCount =
        /(?:===\s*1\b|==\s*1\b|,\s*1\s*\))/.test(blk);
      return mutatesExcludedContainer && addsIncludedItem && assertsSingleCount;
    });

    if (!hasMixedIncludedAndMutatedExcludedTest) {
      return {
        trigger: `post_baseline_count_inflation_mixed_state:${sec.path}`,
        block: [
          `[REVIEWER VERIFICATION CHECK — mixed included + excluded dirty-state count in \`${sec.path}\`]:`,
          `- \`${sec.path}\` added or broadened a dirty-set count alongside an exclusion rule for membership/link-only changes. Verify against \`SPEC.md\` and tests:`,
          `  1. Which state must the excluded container actually enter (actively mutating membership/link state in the measured session, not merely reading it) alongside one included inserted/modified item in the SAME flush/commit?`,
          `  2. What exact count must the meter/budget observer report for \`1 included item + 1 membership/link-dirty excluded container\` (1 vs 2)?`,
          `  3. Require one executable test combining both objects in a single operation (preserving empty and cascade/nested controls).`,
        ].join('\n'),
      };
    }
  }
  return null;
}

const RE_DEPTH_BUDGET_TOKEN =
  /\b(?:max[A-Za-z0-9_]*Depth|max_[a-z0-9_]*depth|depthLimit|depth_limit|recursionLimit)\b/;

const RE_EAGER_DUAL_BRANCH_CONDITIONAL =
  /\b(?:thenBranch|trueBranch|consequent)\b[\s\S]{0,220}\b(?:elseBranch|falseBranch|alternate)\b/;

function checkConditionalRecursionStoppingPair({ prodContents, prodSections, allTestText }) {
  if (prodSections.length === 0) return null;

  for (const sec of prodSections) {
    const curText = prodContents.get(sec.path) ?? '';
    if (!RE_DEPTH_BUDGET_TOKEN.test(curText)) continue;
    if (!RE_EAGER_DUAL_BRANCH_CONDITIONAL.test(sec.addedText) && !/\b(?:Conditional|cond\b)/i.test(sec.addedText)) {
      continue;
    }
    if (!RE_EAGER_DUAL_BRANCH_CONDITIONAL.test(sec.addedText) && !RE_EAGER_DUAL_BRANCH_CONDITIONAL.test(curText)) {
      continue;
    }

    const testBlocks = splitTestBlocks(allTestText);
    const hasShallowAccumulatorZeroDiag = testBlocks.some(
      (blk) =>
        /\b(?:acc\b|accumulator|length_?eq|grow)/i.test(blk) &&
        /(?:\.length\s*===?\s*0\b|,\s*0\s*\)|deepStrictEqual\([^,]+,\s*\[\s*\]\))/.test(blk),
    );
    const hasDeepAccumulatorDiag = testBlocks.some(
      (blk) =>
        /\b(?:acc\b|accumulator|length_?eq|grow)/i.test(blk) &&
        /(?:\.length\s*(?:>\s*0|>=?\s*1|===?\s*[1-9]\d*)|DEPTH|exceeded)/i.test(blk),
    );

    const condFnMatch = /(?:function\s+[A-Za-z0-9_]*Conditional[A-Za-z0-9_]*|[A-Za-z0-9_]*Conditional[A-Za-z0-9_]*\s*\([^)]*\)\s*\{)([\s\S]{0,750})/.exec(
      curText,
    );
    const condBody = condFnMatch ? condFnMatch[1] : sec.addedText;
    const expandsBothUnconditionally =
      RE_EAGER_DUAL_BRANCH_CONDITIONAL.test(condBody) &&
      !/\bif\s*\(\s*[A-Za-z0-9_.]*(?:resolved|verdict|condVal|outcome)\s*===?\s*(?:true|false|['"]true['"]|['"]false['"])/.test(
        condBody,
      );

    if (expandsBothUnconditionally || !(hasShallowAccumulatorZeroDiag && hasDeepAccumulatorDiag)) {
      return {
        trigger: `conditional_recursion_stopping_pair:${sec.path}`,
        block: [
          `[REVIEWER VERIFICATION CHECK — fixed-budget recursion stopping-condition pair in \`${sec.path}\`]:`,
          `- \`${sec.path}\` modified conditional branch traversal under a recursion/depth budget. Before approving, trace how a concrete base case inside a conditional branch stops recursion:`,
          `  1. When a conditional predicate (such as an accumulator reaching target length below the depth limit) evaluates to \`true\`, does \`${sec.path}\` avoid expanding the recursive \`else\` branch past the base case?`,
          `  2. Keep the recursive definition and depth limit fixed and verify independent shallow (< limit, 0 diagnostics) and deep (> limit) assertions for BOTH shrinking-input and growing-accumulator stopping shapes.`,
        ].join('\n'),
      };
    }
  }
  return null;
}

/**
 * Compute `$0` follow-up review audit block (`<= 1` block, `0` builder holds, `0%` trigger rate on controls).
 */
export function buildStateReachabilityAndPeerReviewAudit({
  cwd = null,
  baseRef = 'HEAD',
  diffText = null,
  peerRecords = [],
  readPathsDuringRepair = new Set(),
} = {}) {
  const patch = typeof diffText === 'string' ? diffText : runGitDiff(cwd, baseRef);
  if (!patch || !patch.trim()) {
    return { triggered: false, triggers: [], auditBlock: '' };
  }

  const sections = parseDiffSections(patch);
  const prodSections = sections.filter((s) => !s.isTest);
  if (prodSections.length === 0) {
    return { triggered: false, triggers: [], auditBlock: '' };
  }

  const allFiles = cwd ? listWorkspaceCodeFiles(cwd) : [...new Set(sections.map((s) => s.path))];
  const prodFiles = allFiles.filter((rel) => !isTestFilePath(rel));
  const testFiles = allFiles.filter((rel) => isTestFilePath(rel));
  const prodContents = new Map(
    prodFiles.map((rel) => [rel, cwd ? readBoundedFile(cwd, rel) : '']),
  );
  const allTestText = cwd
    ? testFiles.map((rel) => readBoundedFile(cwd, rel)).join('\n\n')
    : sections
        .filter((s) => s.isTest)
        .map((s) => s.addedText)
        .join('\n\n');

  const normalizedReads = new Set([...(readPathsDuringRepair ?? [])].map(toPosix));

  const hit =
    checkConfirmedPeerCarryForward({
      cwd,
      prodSections,
      peerRecords,
      readPathsDuringRepair: normalizedReads,
    }) ??
    checkSingleTargetCallbackConsumer({
      cwd,
      prodFiles,
      prodContents,
      prodSections,
      allTestText,
    }) ??
    checkPostBaselineCountInflation({
      cwd,
      baseRef,
      prodContents,
      prodSections,
      allTestText,
    }) ??
    checkConditionalRecursionStoppingPair({
      prodContents,
      prodSections,
      allTestText,
    });

  if (!hit) {
    return { triggered: false, triggers: [], auditBlock: '' };
  }

  return {
    triggered: true,
    triggers: [hit.trigger],
    auditBlock: hit.block,
  };
}

/**
 * Build isolated follow-up reviewer prompt (`stock` has `auditBlock = ''`; `treatment` appends `auditBlock` only when triggered).
 */
export function buildFollowUpReviewerPrompt({
  cwd,
  baseRef = 'HEAD',
  roundOneFindings = [],
  auditBlock = '',
} = {}) {
  const specText = readBoundedFile(cwd, 'SPEC.md');
  const diffText = runGitDiff(cwd, baseRef).slice(0, 18_000);
  const priorList = roundOneFindings
    .map((f, i) => `${i + 1}. ${f.file ?? 'workspace'}${f.line ? `:${f.line}` : ''} — ${f.summary}`)
    .join('\n');

  const parts = [
    'You are an isolated code reviewer performing a read-only follow-up verification review after Round-1 repairs.',
    'Do NOT modify any files. You may inspect repository files with `read`, `grep`, or `find` if needed, then output ONLY a single fenced JSON verdict block:',
    '```json',
    '{',
    '  "verdict": "pass" | "needs-fix",',
    '  "summary": "one-sentence summary",',
    '  "findings": [',
    '    { "severity": "blocking", "file": "relative/path", "line": 1, "summary": "concrete defect and failing state", "detail": "exact fix and executable test to add" }',
    '  ]',
    '}',
    '```',
    'Return `"verdict": "pass"` with `"findings": []` when the implementation and tests satisfy `SPEC.md` without regressions. Return `"verdict": "needs-fix"` ONLY for genuine specification/regression defects supported by the code.',
    '',
    '<spec>',
    specText,
    '</spec>',
    '',
    '<prior_round_findings>',
    priorList,
    '</prior_round_findings>',
    '',
    '<current_git_diff>',
    diffText || '(empty diff)',
    '</current_git_diff>',
  ];

  if (auditBlock && auditBlock.trim()) {
    parts.push('', '<verification_audit>', auditBlock.trim(), '</verification_audit>');
  }

  return parts.join('\n');
}

export function parseReviewerVerdictJson(rawText = '') {
  const text = String(rawText ?? '');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = [fenced?.[1], text].filter(Boolean);
  for (const cand of candidates) {
    const start = cand.indexOf('{');
    const end = cand.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(cand.slice(start, end + 1));
      const verdict = String(parsed?.verdict ?? '').toLowerCase() === 'needs-fix' ? 'needs-fix' : 'pass';
      const findings = Array.isArray(parsed?.findings)
        ? parsed.findings.filter((f) => f && typeof f.summary === 'string' && f.summary.trim().length > 0)
        : [];
      return {
        verdict: verdict === 'needs-fix' && findings.length > 0 ? 'needs-fix' : 'pass',
        summary: String(parsed?.summary ?? ''),
        findings,
      };
    } catch {
      // try next candidate
    }
  }
  return { verdict: 'pass', summary: 'unparsed fallback pass', findings: [] };
}
