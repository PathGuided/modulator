// Displaced-Hook Composition, Resolution-Serialization Round-Trip & Durable Checkpoint Parity Audit
// (`displaced-hook-and-durable-roundtrip-parity`).
//
// Zero-LLM-cost ($0), fixture-independent workspace-and-diff structural parity audit addressing
// three general post-F0 repair displacement modes across multi-module brownfield repositories:
//   1. Displaced lifecycle hook across outer wrapper/proxy layers (`displaced_hook_composition`)
//   2. In-memory override resolution vs serialized artifact & reload (`resolution_persistence_roundtrip`)
//   3. Interrupted execution in-memory return vs next-process durable checkpoint (`interrupted_checkpoint_durability`)

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const GIT_TIMEOUT_MS = 3_000;
const MAX_SCAN_FILES = 80;
const MAX_FILE_BYTES = 96 * 1024;
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.ex']);

const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$/i;

export function isTestFilePath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return RE_TEST_PATH.test(norm);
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
        ent.name === '__pycache__'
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

// Language-neutral structural patterns (strictly zero fixture or benchmark identifiers)
const RE_OUTER_WRAPPER_DEF =
  /\b(?:new\s+Proxy\s*\(|(?:wrap|proxy|shield|guard|decorate|intercept)[A-Za-z0-9_]*\s*\()/i;
const RE_INNER_TARGET_REF =
  /\b[A-Za-z0-9_]*(?:inner|wrapped|target|delegate|underlying)[A-Za-z0-9_]*\b/i;

const RE_FINDING_LIFECYCLE_BYPASS =
  /\b(?:bypass\w*|skip\w*|omit\w*|miss\w*|never\s+(?:record|count|track|register)\w*|early[- ]created|precompiled|bootstrap|post[- ]?init|exposure|finalize)\b/i;

const RE_FINDING_OVERRIDE_PRECEDENCE =
  /\b(?:force\b|forced\b|override\w*|precedence\b|supersede\w*|higher[- ]priority|transitive\s+traversal)\b/i;

const RE_SERIALIZER_FILE_OR_API =
  /\b(?:lockfile|manifest|serializ\w*|marshal\w*)\b/i;
const RE_SERIALIZE_WRITE_FN =
  /\b(?:serialize|dump|encode|marshal|write_?lock|to_?lock)[A-Za-z0-9_]*\b/i;
const RE_SERIALIZE_LOAD_FN =
  /\b(?:reload|load_?lock|from_?lock|parse_?lock|unmarshal|load_?manifest|reload_?manifest|load)[A-Za-z0-9_]*\b/i;
const RE_PRIVATE_SELECTION_FIELD =
  /(?:\.|\[['"])_[A-Za-z0-9_]*(?:candidate|selection|chosen|choice|picked|raw|winner)[A-Za-z0-9_]*/i;

const RE_FINDING_INTERRUPTED_EXECUTION =
  /\b(?:abort\w*|interrupt\w*|stops?\s+early|returns?\s+early|mid-(?:run|batch|apply)|partial\s+(?:failure|state)|later\s+step\s+(?:fails|throws)|step\s+error)\b/i;

const RE_DIRECT_PERSIST_IN_LOOP =
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s]+\s+in\s+|for\s+[^{]+\{)[\s\S]{0,650}?\.\s*(?:save|Save|write[A-Za-z0-9_]*|Write[A-Za-z0-9_]*|persist[A-Za-z0-9_]*|Persist[A-Za-z0-9_]*|checkpoint[A-Za-z0-9_]*|Checkpoint[A-Za-z0-9_]*)\s*\(/;

const RE_STEP_HOOK_IN_LOOP =
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s]+\s+in\s+|for\s+[^{]+\{)[\s\S]{0,750}?(?:\?\.|\.)\s*(?:AfterStep|OnStep[A-Za-z0-9_]*|PostState[A-Za-z0-9_]*|onStep[A-Za-z0-9_]*|afterStep|after_step|on_step[A-Za-z0-9_]*)\s*(?:\?\.)?\s*\(/;

const RE_DISK_PERSIST_IMPL =
  /\b(?:WriteFile|writeFileSync|json\.dump|os\.WriteFile)\b|\.\s*(?:Save|writeCheckpoint|save_checkpoint|WriteCheckpoint)\s*\(/;

const RE_STORE_READER_API =
  /\b(?:Open[A-Z][A-Za-z0-9_]*|open_[a-z0-9_]+|[A-Z][A-Za-z0-9_]*\.open\b|readLatest\b|Load\s*\(\s*\)|read_latest\b)/;

function isSerializerModule(relPath, content) {
  if (!content) return false;
  const pathOrApi = RE_SERIALIZER_FILE_OR_API.test(relPath) || RE_SERIALIZER_FILE_OR_API.test(content);
  if (!pathOrApi) return false;
  return (
    RE_SERIALIZE_WRITE_FN.test(content) &&
    RE_SERIALIZE_LOAD_FN.test(content) &&
    (RE_PRIVATE_SELECTION_FIELD.test(content) ||
      /\bJSON\.(?:stringify|parse)\b|\bjson\.(?:dumps|loads|Marshal|Unmarshal)\b/.test(content))
  );
}

function findPerStepPersistencePair(prodFiles, prodContents, preferredPath = '') {
  const loopFile =
    (preferredPath &&
    (RE_DIRECT_PERSIST_IN_LOOP.test(prodContents.get(preferredPath) ?? '') ||
      RE_STEP_HOOK_IN_LOOP.test(prodContents.get(preferredPath) ?? ''))
      ? preferredPath
      : null) ??
    prodFiles.find((rel) => {
      const c = prodContents.get(rel) ?? '';
      return RE_DIRECT_PERSIST_IN_LOOP.test(c) || RE_STEP_HOOK_IN_LOOP.test(c);
    });
  if (!loopFile) return null;

  const loaderFile = prodFiles.find((rel) => {
    const c = prodContents.get(rel) ?? '';
    return RE_STORE_READER_API.test(c) && RE_DISK_PERSIST_IMPL.test(c);
  });
  if (!loaderFile) return null;
  return { loopFile, loaderFile };
}

/**
 * Inspect blocking review findings against workspace production files before delivering the repair prompt.
 * Attaches a concise workspace-grounded parity note ONLY when both the finding hazard and a coexisting
 * wrapper / serializer / per-step checkpoint structure are structurally verified in the codebase.
 */
export function annotateFindingsWithWorkspaceParityChecks(findings = [], { cwd = null } = {}) {
  const byIdx = new Map();
  const triggers = [];
  if (!cwd || !Array.isArray(findings) || findings.length === 0) {
    return { annotations: byIdx, triggered: false, triggers };
  }

  const prodFiles = listWorkspaceCodeFiles(cwd).filter((rel) => !isTestFilePath(rel));
  const prodContents = new Map(prodFiles.map((rel) => [rel, readBoundedFile(cwd, rel)]));

  for (let i = 0; i < findings.length; i += 1) {
    const f = findings[i];
    if (!f || String(f.severity ?? 'blocking').toLowerCase() !== 'blocking') continue;
    const text = [f.summary, f.detail, f.evidence, f.correction].filter(Boolean).join('\n');
    const citedPath = String(f.file ?? f.path ?? '').replaceAll('\\', '/').replace(/^\.\//, '');

    // 1. Displaced lifecycle hook + outer wrapper/proxy layer (possibly in a sibling plugin module)
    if (RE_FINDING_LIFECYCLE_BYPASS.test(text)) {
      const wrapperCandidates = prodFiles.filter((rel) => {
        const c = prodContents.get(rel) ?? '';
        return RE_OUTER_WRAPPER_DEF.test(c) && RE_INNER_TARGET_REF.test(c);
      });
      const wrapperFile =
        wrapperCandidates.find((rel) => /__internal_|INTERNAL_/i.test(prodContents.get(rel) ?? '')) ??
        wrapperCandidates[0];
      if (wrapperFile) {
        triggers.push(`pre_delivery:displaced_hook_composition:${wrapperFile}`);
        byIdx.set(
          i,
          [
            `  [WORKSPACE COMPOSITION CHECK — outer wrapper/guard layer detected in \`${wrapperFile}\`]:`,
            `  Inspect \`${wrapperFile}\` before relocating or consolidating lifecycle accounting: an outer guard/proxy wrapped around an already instrumented target hides inner metadata unless accounting runs before outer wrapping on all paths (without double-counting) or unwraps inner target links. Verify with ONE combined test enabling both custom instrumentation AND the outer wrapper from \`${wrapperFile}\` simultaneously.`,
          ].join('\n'),
        );
        continue;
      }
    }

    // 2. Override/force resolution precedence + sibling lockfile/manifest serializer
    if (RE_FINDING_OVERRIDE_PRECEDENCE.test(text)) {
      const serializerFile = prodFiles.find(
        (rel) => rel !== citedPath && isSerializerModule(rel, prodContents.get(rel) ?? ''),
      );
      if (serializerFile) {
        triggers.push(`pre_delivery:resolution_persistence_roundtrip:${serializerFile}`);
        byIdx.set(
          i,
          [
            `  [WORKSPACE SERIALIZATION ROUND-TRIP CHECK — persisted selection writer/loader detected in \`${serializerFile}\`]:`,
            `  Read \`${serializerFile}\` to see which internal node fields it serializes and how it reconstructs choices on reload, then run ONE round-trip test on an overridden input asserting \`resolved decision == serialized record == reloaded decision\`.`,
          ].join('\n'),
        );
        continue;
      }
    }

    // 3. Interrupted mid-run execution + per-step durable checkpoint persistence
    if (RE_FINDING_INTERRUPTED_EXECUTION.test(text)) {
      const pair = findPerStepPersistencePair(prodFiles, prodContents, citedPath);
      if (pair) {
        triggers.push(`pre_delivery:interrupted_checkpoint_durability:${pair.loaderFile}`);
        byIdx.set(
          i,
          [
            `  [WORKSPACE DURABILITY CHECK — per-step checkpoint persistence detected across \`${pair.loopFile}\` and \`${pair.loaderFile}\`]:`,
            `  Inspect \`${pair.loaderFile}\`: because per-step checkpoints are written during the loop, updating only the in-memory state returned on interruption leaves the on-disk checkpoint stale for the next process. Flush the updated state through the persistence hook/store before returning the error, and verify in ONE test by reloading from \`${pair.loaderFile}\` in a fresh reader instance.`,
          ].join('\n'),
        );
      }
    }
  }

  return {
    annotations: byIdx,
    triggered: triggers.length > 0,
    triggers,
  };
}

export function formatStockFindingsPrompt(findings = [], summary = 'Review identified blocking issues.') {
  const lines = [`[modulator review: needs-fix] ${summary}`, ''];
  findings.forEach((f, idx) => {
    const loc = f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : '';
    lines.push(`${idx + 1}. [${f.severity ?? 'blocking'}]${loc}: ${f.summary}`);
    if (f.detail) lines.push(`   ${f.detail}`);
  });
  lines.push('', 'Fix all blocking issues, run the test suite to verify your changes, and finish cleanly.');
  return lines.join('\n');
}

export function formatParityAnnotatedFindingsPrompt(
  findings = [],
  summary = 'Review identified blocking issues.',
  { cwd = null } = {},
) {
  const { annotations, triggered, triggers } = annotateFindingsWithWorkspaceParityChecks(findings, { cwd });
  const lines = [`[modulator review: needs-fix] ${summary}`, ''];
  findings.forEach((f, idx) => {
    const loc = f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : '';
    lines.push(`${idx + 1}. [${f.severity ?? 'blocking'}]${loc}: ${f.summary}`);
    if (f.detail) lines.push(`   ${f.detail}`);
    if (annotations.has(idx)) {
      lines.push(annotations.get(idx));
    }
  });
  lines.push('', 'Fix all blocking issues, run the test suite to verify your changes, and finish cleanly.');
  return {
    prompt: lines.join('\n'),
    triggered,
    triggers,
  };
}

function parseDiffSections(diffText) {
  if (!diffText || !diffText.trim()) return [];
  const rawSections = diffText.split(/^diff --git /m).slice(1);
  const parsed = [];
  for (const sec of rawSections) {
    const lines = sec.split('\n');
    const plusHeader = lines.find((l) => l.startsWith('+++ b/'));
    const minusHeader = lines.find((l) => l.startsWith('--- a/'));
    const path = (plusHeader ? plusHeader.slice(6) : minusHeader ? minusHeader.slice(6) : '')
      .trim()
      .replaceAll('\\', '/');
    if (!path) continue;
    const hunks = [];
    for (const rawHunk of sec.split(/^@@ /m).slice(1)) {
      const hLines = rawHunk.split('\n');
      const headerCtx = hLines[0]?.split('@@')[1]?.trim() ?? '';
      const added = hLines
        .slice(1)
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1));
      const removed = hLines
        .slice(1)
        .filter((l) => l.startsWith('-') && !l.startsWith('---'))
        .map((l) => l.slice(1));
      hunks.push({ headerCtx, added, removed, raw: rawHunk });
    }
    parsed.push({
      path,
      isTest: isTestFilePath(path),
      hunks,
      addedText: hunks.flatMap((h) => h.added).join('\n'),
      removedText: hunks.flatMap((h) => h.removed).join('\n'),
    });
  }
  return parsed;
}

function splitAddedTestBlocks(addedTestsBlob) {
  if (!addedTestsBlob.trim()) return [];
  const parts = addedTestsBlob.split(
    /(?=^\s*(?:(?:async\s+)?function\s+test\w*|it\s*\(|test\s*\(|def\s+test_[A-Za-z0-9_]+|func\s+Test[A-Za-z0-9_]+))/m,
  );
  return parts.map((p) => p.trim()).filter(Boolean);
}

const RE_ACCOUNTING_STMT =
  /\.(?:set|add|push|append)\s*\(|\[[^\]]+\]\s*=|\b(?:record|count|track|collect|audit)[A-Za-z0-9_]*\s*\(/i;

const RE_UNWRAP_LOOP =
  /\b(?:while|for)\b[\s\S]{0,160}?\b[A-Za-z0-9_]*(?:inner|wrapped|target|delegate|underlying)[A-Za-z0-9_]*\b/i;

/**
 * Post-edit diff & test parity audit (`$0`, zero finish holds).
 * Fires when a production edit exhibits one of the 3 structural displacement patterns AND the
 * added test diff has not yet exercised the combined / round-trip / next-process reload check.
 */
export function detectDisplacedHookAndRoundTripParityGap({ cwd, baseRef = 'HEAD', diffText = null } = {}) {
  const patch = typeof diffText === 'string' ? diffText : runGitDiff(cwd, baseRef);
  if (!patch) return { triggered: false, triggers: [], bullets: [], primaryBullet: null };

  const sections = parseDiffSections(patch);
  const prodSections = sections.filter((s) => !s.isTest);
  const testSections = sections.filter((s) => s.isTest);
  if (prodSections.length === 0) {
    return { triggered: false, triggers: [], bullets: [], primaryBullet: null };
  }

  const addedTestsBlob = testSections.map((s) => s.addedText).join('\n');
  const testBlocks = splitAddedTestBlocks(addedTestsBlob);
  const prodFiles = cwd ? listWorkspaceCodeFiles(cwd).filter((r) => !isTestFilePath(r)) : [];
  const prodContents = new Map(prodFiles.map((rel) => [rel, readBoundedFile(cwd, rel)]));

  const triggers = [];
  const bullets = [];

  // 1. Displaced lifecycle hook without inner-target unwrapping or combined wrapper+instrumentation test
  const wrapperFile = prodFiles.find((r) => {
    const c = prodContents.get(r) ?? '';
    return RE_OUTER_WRAPPER_DEF.test(c) && RE_INNER_TARGET_REF.test(c);
  });
  if (wrapperFile) {
    for (const sec of prodSections) {
      const removedAccounting = RE_ACCOUNTING_STMT.test(sec.removedText);
      const addedAccounting = RE_ACCOUNTING_STMT.test(sec.addedText);
      const unwrapsInner = RE_UNWRAP_LOOP.test(sec.addedText) || RE_INNER_TARGET_REF.test(sec.addedText);

      if (removedAccounting && addedAccounting && !unwrapsInner) {
        const hasCombinedBlock = testBlocks.some(
          (blk) =>
            /\b(?:shield|guard|bulkhead|deadline|wrapper|proxy)\b/i.test(blk) &&
            /(?:@[A-Za-z_][A-Za-z0-9_]*|\b(?:attach|use|decorate|intercept|middleware|span|hook)[A-Za-z0-9_]*)/i.test(blk),
        );
        if (!hasCombinedBlock) {
          triggers.push(`post_edit:displaced_hook_composition:${sec.path}`);
          bullets.push(
            `[repair-composition-and-roundtrip-audit] \`${sec.path}\` relocated accounting/inspection across lifecycle functions while \`${wrapperFile}\` wraps targets in an outer guard/proxy, without unwrapping inner targets or testing both mechanisms together. Add and run ONE test combining custom instrumentation WITH the outer wrapper from \`${wrapperFile}\` enabled simultaneously.`,
          );
        }
      }
    }
  }

  // 2. Override/force precedence edit in resolver without serialize+reload round-trip test
  const serializerFile = prodFiles.find((r) => isSerializerModule(r, prodContents.get(r) ?? ''));
  if (serializerFile) {
    const editedOverrideLogic = prodSections.some(
      (s) =>
        s.path !== serializerFile &&
        /\b(?:force|forced|override\w*|precedence|inherit\w*|scope)\b/i.test(s.addedText),
    );
    const updatedSerializerOrPrivateChoice = prodSections.some(
      (s) => s.path === serializerFile || RE_PRIVATE_SELECTION_FIELD.test(s.addedText),
    );
    const hasRoundTripBlock = testBlocks.some(
      (blk) => RE_SERIALIZE_WRITE_FN.test(blk) && RE_SERIALIZE_LOAD_FN.test(blk),
    );
    if (editedOverrideLogic && (!updatedSerializerOrPrivateChoice || !hasRoundTripBlock)) {
      triggers.push(`post_edit:resolution_persistence_roundtrip:${serializerFile}`);
      bullets.push(
        `[repair-composition-and-roundtrip-audit] Override/precedence resolution changed while persisted serialization lives in \`${serializerFile}\`, and either internal serialized fields were left untouched or no single test verified overridden round-trip reload. Run ONE test on an overridden input asserting \`resolved decision == serialized output == reloaded decision\`.`,
      );
    }
  }

  // 3. Interrupted loop execution error-path edit without persistence flush or fresh-reader test
  const pair = findPerStepPersistencePair(prodFiles, prodContents);
  if (pair) {
    for (const sec of prodSections) {
      if (sec.path !== pair.loopFile) continue;
      const touchesErrorOrPartialState = sec.hunks.some(
        (h) =>
          /\b(?:catch\b|except\b|err\s*!=\s*nil)\b/.test(h.raw) &&
          h.added.some((ln) => ln.trim().length > 0),
      );
      const flushesOnInterrupt =
        /(?:\?\.|\.)\s*(?:save|Save|write[A-Za-z0-9_]*|Write[A-Za-z0-9_]*|persist[A-Za-z0-9_]*|Persist[A-Za-z0-9_]*|AfterBatch|OnAbort|afterBatch|onAbort|after_batch|on_abort)\s*(?:\?\.)?\s*\(/.test(
          sec.addedText,
        );
      const hasFreshReaderBlock = testBlocks.some((blk) => RE_STORE_READER_API.test(blk));
      if (touchesErrorOrPartialState && (!flushesOnInterrupt || !hasFreshReaderBlock)) {
        triggers.push(`post_edit:interrupted_checkpoint_durability:${sec.path}`);
        bullets.push(
          `[repair-composition-and-roundtrip-audit] \`${sec.path}\` modified partial/error handling in a per-step checkpointed loop, but either did not flush the updated state through \`${pair.loaderFile}\` before returning or did not verify reload via a fresh reader instance. Persist the updated state on early error return and verify with a fresh reader from \`${pair.loaderFile}\`.`,
        );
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
