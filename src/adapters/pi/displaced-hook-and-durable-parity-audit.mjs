// Displaced-Hook Composition, Resolution-Serialization Round-Trip & Durable Checkpoint Parity Audit
// (`displaced-hook-and-durable-roundtrip-parity`).
//
// Grounded in Study 34 (Wave 10B, PR #1015, `advance` on `deepseek/deepseek-flash`: `12/16 -> 16/16`,
// `+4` valid gains, `3` distinct improved tasks, `0` losses, `0/4` [0.0%] control false prompts,
// `0.91x` cost-per-pass, `96 -> 90` turns; `hold` on sprinter `meta/muse-ember-1.1` where stock
// already passed `15/16`).
//
// Fixture-independent, zero-LLM-cost ($0) workspace-and-diff structural parity audit addressing
// three post-F0 repair displacement modes:
//   1. Displaced lifecycle hook across outer wrapper/proxy layers (`displaced_hook_composition`)
//   2. In-memory override resolution vs serialized artifact & reload (`resolution_persistence_roundtrip`)
//   3. Interrupted execution in-memory return vs next-process durable checkpoint (`interrupted_checkpoint_durability`)

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, posix } from 'node:path';

const GIT_TIMEOUT_MS = 3_000;
const MAX_SCAN_FILES = 96;
const MAX_FILE_BYTES = 96 * 1024;
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.ex']);

const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$|Test\.java$/i;

export function isParityTestFilePath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return RE_TEST_PATH.test(norm);
}

function walkBoundedDir(cwd, startRelDir, seen, maxDepth = 3) {
  const walk = (relDir, depth) => {
    if (depth > maxDepth || seen.size >= MAX_SCAN_FILES) return;
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries = [];
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (seen.size >= MAX_SCAN_FILES) break;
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
      } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase()) && !isParityTestFilePath(rel)) {
        seen.add(rel);
      }
    }
  };
  walk(startRelDir, 0);
}

/**
 * Mega-repo-safe production file collector: prioritizes cited finding files, changed files,
 * and sibling modules in their enclosing and parent package directories before falling back
 * to a bounded root scan on small repositories.
 */
function collectRelevantProductionFiles(cwd, findings = [], changedFiles = []) {
  if (!cwd || !existsSync(cwd)) return [];
  const seen = new Set();
  const seedDirs = new Set();

  const addSeedPath = (raw) => {
    const clean = String(raw ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
    if (!clean) return;
    if (
      CODE_EXTS.has(extname(clean).toLowerCase()) &&
      !isParityTestFilePath(clean) &&
      existsSync(join(cwd, clean))
    ) {
      seen.add(clean);
    }
    const dir = posix.dirname(clean);
    if (dir && dir !== '.') {
      seedDirs.add(dir);
      const parent = posix.dirname(dir);
      if (parent && parent !== '.') seedDirs.add(parent);
    }
  };

  for (const f of findings) addSeedPath(f?.path ?? f?.file);
  for (const c of changedFiles) addSeedPath(c);

  for (const dir of seedDirs) {
    if (seen.size >= MAX_SCAN_FILES) break;
    walkBoundedDir(cwd, dir, seen, 2);
  }
  if (seen.size < 24) {
    walkBoundedDir(cwd, '', seen, 4);
  }
  return [...seen];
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
  /\b(?:new\s+Proxy\s*\(|ProxyFactory\b|Advised\b|(?:shield|guard|wrap|proxy|decorate)With[A-Z][A-Za-z0-9_]*\s*\(|(?:shield|guard|wrap|proxy)_with_[a-z0-9_]+\s*\()/;
const RE_INNER_TARGET_LINK =
  /\b(?:WRAPPED_TARGET|_wrapped_target|wrapped_target|_inner_target|inner_target|_inner_callable|inner_callable|targetSource|TargetSource|getTargetSource)\b/;

function isOuterWrapperModule(content) {
  if (!content) return false;
  return RE_OUTER_WRAPPER_DEF.test(content) && RE_INNER_TARGET_LINK.test(content);
}

const RE_FINDING_LIFECYCLE_STAGE =
  /\b(?:post[-_ ]?(?:init|processor)|pre[-_ ]?init|afterBeanInstantiation|bootstrap|early[- ]created|precompiled|expose|exposure|finalize|lifecycle)\b/i;

const RE_FINDING_LIFECYCLE_INSTRUMENTATION =
  /\b(?:middleware\w*|advisor\w*|advice|interceptor\w*|hook\w*|decorator\w*|proxy|wrapper|instrument\w*|span\w*|count\w*|metric\w*|accounting|audit\w*)\b/i;

const RE_FINDING_LIFECYCLE_BYPASS_VERB =
  /\b(?:bypass\w*|skip\w*|omit\w*|miss\w*|drop\w*|lose\w*|never\s+(?:record|count|track|register|invoke|run)\w*)\b/i;

const RE_FINDING_GRAPH_CYCLE_ONLY =
  /\b(?:cycle\w*|circular|acyclic|topological)\b/i;

const RE_FINDING_OVERRIDE_PRECEDENCE =
  /\b(?:force\b|forced\b|override\w*|precedence\b|supersede\w*|higher[- ]priority|transitive\s+traversal)\b/i;

const RE_FINDING_DEPENDENCY_RESOLUTION_DOMAIN =
  /\b(?:version\w*|candidate\w*|node\w*|package\w*|dependenc(?:y|ies)|requirement\w*|graph|transitive|lock(?:file)?|manifest)\b/i;

const RE_SERIALIZER_FILENAME =
  /(?:^|\/)(?:lockfile|manifest|[^/]*[_-](?:lock|lockfile|manifest))\.[A-Za-z0-9]+$/i;
const RE_SERIALIZE_WRITE_FN =
  /\b(?:serialize|dump|write_?lock|to_?lock|write_?manifest)[A-Za-z0-9_]*\b/i;
const RE_SERIALIZE_LOAD_FN =
  /\b(?:reload|load_?lock|from_?lock|parse_?lock|load_?manifest|reload_?manifest|load)[A-Za-z0-9_]*\b/i;
const RE_PRIVATE_SELECTION_FIELD =
  /(?:\.|\[['"])_[A-Za-z0-9_]*(?:candidate|selection|chosen|choice|picked|raw|winner|alternative)[A-Za-z0-9_]*/i;

const RE_FINDING_INTERRUPTED_EXECUTION =
  /\b(?:abort\w*|interrupt\w*|stops?\s+early|returns?\s+early|mid-(?:run|batch|apply)|partial\s+(?:failure|state)|later\s+step\s+(?:fails|throws)|step\s+error)\b/i;

const RE_DIRECT_PERSIST_IN_LOOP =
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s]+\s+in\s+|for\s+[^{]+\{)[\s\S]{0,650}?\.\s*(?:save|Save|write[A-Za-z0-9_]*|Write[A-Za-z0-9_]*|persist[A-Za-z0-9_]*|Persist[A-Za-z0-9_]*|checkpoint[A-Za-z0-9_]*|Checkpoint[A-Za-z0-9_]*)\s*\(/;

const RE_STEP_HOOK_IN_LOOP =
  /(?:for\s*\([^)]*\)|for\s+[A-Za-z0-9_,\s]+\s+in\s+|for\s+[^{]+\{)[\s\S]{0,750}?(?:\?\.|\.)\s*(?:AfterStep|OnStep[A-Za-z0-9_]*|PostState[A-Za-z0-9_]*|PersistState|onStep[A-Za-z0-9_]*|afterStep|after_step|on_step[A-Za-z0-9_]*)\s*(?:\?\.)?\s*\(/;

const RE_DISK_PERSIST_IMPL =
  /\b(?:WriteFile|writeFileSync|json\.dump|os\.WriteFile)\b|\.\s*(?:Save|writeCheckpoint|save_checkpoint|WriteCheckpoint|WriteState)\s*\(/;

const RE_STORE_READER_API =
  /\b(?:Open[A-Z][A-Za-z0-9_]*|open_[a-z0-9_]+|[A-Z][A-Za-z0-9_]*\.open\b|readLatest\b|Load\s*\(\s*\)|RefreshState\s*\(\s*\)|read_latest\b)/;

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

function extractExportedOrDefinedSymbols(content) {
  const syms = new Set();
  if (!content) return syms;
  const re =
    /\b(?:export\s+(?:async\s+)?(?:function|class|const|let)|def|func(?:\s*\([^)]+\))?|class|interface|type|struct)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/g;
  for (const m of content.matchAll(re)) {
    syms.add(m[1]);
  }
  return syms;
}

function filesHaveConcreteCounterpartLink(
  sourcePath,
  sourceContent,
  counterpartPath,
  counterpartContent,
  changedSet,
  prodContents,
) {
  if (!counterpartPath) return false;
  if (sourcePath && sourcePath === counterpartPath) return true;
  if (changedSet?.has(counterpartPath)) return true;

  const counterpartStem = posix.basename(counterpartPath).replace(/\.[^.]+$/, '');
  const sourceStem = sourcePath ? posix.basename(sourcePath).replace(/\.[^.]+$/, '') : '';
  if (counterpartStem.length >= 4 && sourceContent && new RegExp(`\\b${counterpartStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(sourceContent)) {
    return true;
  }
  if (sourceStem.length >= 4 && counterpartContent && new RegExp(`\\b${sourceStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(counterpartContent)) {
    return true;
  }

  const counterpartSyms = extractExportedOrDefinedSymbols(counterpartContent);
  for (const sym of counterpartSyms) {
    const symRe = new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (sourceContent && symRe.test(sourceContent)) return true;
    for (const chPath of changedSet ?? []) {
      if (chPath === counterpartPath) continue;
      const chBody = prodContents.get(chPath) ?? '';
      if (chBody && symRe.test(chBody)) return true;
    }
  }

  const sourceSyms = extractExportedOrDefinedSymbols(sourceContent);
  for (const sym of sourceSyms) {
    const symRe = new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (counterpartContent && symRe.test(counterpartContent)) return true;
  }

  for (const m of (counterpartContent ?? '').matchAll(
    /(?:\.|\[['"])(_[A-Za-z0-9_]*(?:candidate|selection|chosen|choice|picked|raw|winner|alternative)[A-Za-z0-9_]*)/gi,
  )) {
    const field = m[1];
    if (sourceContent && sourceContent.includes(field)) return true;
    for (const chPath of changedSet ?? []) {
      if ((prodContents.get(chPath) ?? '').includes(field)) return true;
    }
  }

  return false;
}

function isPerStepLoopContent(content) {
  return Boolean(content) && (RE_DIRECT_PERSIST_IN_LOOP.test(content) || RE_STEP_HOOK_IN_LOOP.test(content));
}

function findPerStepPersistencePair(
  prodFiles,
  prodContents,
  preferredPath = '',
  { requirePreferredLoop = false, changedSet = null } = {},
) {
  let loopFile = null;
  if (preferredPath && isPerStepLoopContent(prodContents.get(preferredPath) ?? '')) {
    loopFile = preferredPath;
  } else if (requirePreferredLoop && preferredPath) {
    const preferredBody = prodContents.get(preferredPath) ?? '';
    loopFile =
      prodFiles.find((rel) => {
        if (!changedSet?.has(rel)) return false;
        const c = prodContents.get(rel) ?? '';
        return (
          isPerStepLoopContent(c) &&
          filesHaveConcreteCounterpartLink(preferredPath, preferredBody, rel, c, changedSet, prodContents)
        );
      }) ?? null;
  } else if (!requirePreferredLoop) {
    loopFile = prodFiles.find((rel) => isPerStepLoopContent(prodContents.get(rel) ?? '')) ?? null;
  }
  if (!loopFile) return null;

  const loopContent = prodContents.get(loopFile) ?? '';
  const loaderCandidates = prodFiles.filter((rel) => {
    const c = prodContents.get(rel) ?? '';
    return RE_STORE_READER_API.test(c) && RE_DISK_PERSIST_IMPL.test(c);
  });
  const loaderFile = requirePreferredLoop
    ? loaderCandidates.find((rel) =>
        filesHaveConcreteCounterpartLink(
          loopFile,
          loopContent,
          rel,
          prodContents.get(rel) ?? '',
          changedSet,
          prodContents,
        ),
      ) ?? null
    : loaderCandidates[0] ?? null;
  if (!loaderFile) return null;
  return { loopFile, loaderFile };
}

/**
 * Inspect blocking review findings against workspace production files before delivering the repair prompt.
 * Returns `{ annotations: Map<findingIndex, string>, triggered: boolean, triggers: string[] }`.
 */
export function annotateFindingsWithWorkspaceParityChecks(
  findings = [],
  { cwd = null, changedFiles = [] } = {},
) {
  const byIdx = new Map();
  const triggers = [];
  if (!cwd || !Array.isArray(findings) || findings.length === 0) {
    return { annotations: byIdx, triggered: false, triggers };
  }

  const changedSet = new Set(
    (changedFiles ?? [])
      .map((c) => String(c ?? '').replaceAll('\\', '/').replace(/^\.\//, '').trim())
      .filter(Boolean),
  );
  const prodFiles = collectRelevantProductionFiles(cwd, findings, changedFiles);
  if (prodFiles.length === 0) {
    return { annotations: byIdx, triggered: false, triggers };
  }
  const prodContents = new Map(prodFiles.map((rel) => [rel, readBoundedFile(cwd, rel)]));
  const isCompactWorkspace = prodFiles.length <= 12;

  for (let i = 0; i < findings.length; i += 1) {
    if (byIdx.size >= 3) break;
    const f = findings[i];
    if (!f || String(f.severity ?? 'blocking').toLowerCase() !== 'blocking') continue;
    const text = [f.summary, f.detail, f.evidence, f.correction].filter(Boolean).join('\n');
    const citedPath = String(f.path ?? f.file ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
    const citedContent = citedPath ? (prodContents.get(citedPath) ?? readBoundedFile(cwd, citedPath)) : '';

    // 1. Displaced lifecycle hook + outer wrapper/proxy layer
    const matchesLifecycleHookDisplacement =
      RE_FINDING_LIFECYCLE_STAGE.test(text) &&
      RE_FINDING_LIFECYCLE_INSTRUMENTATION.test(text) &&
      RE_FINDING_LIFECYCLE_BYPASS_VERB.test(text) &&
      (!RE_FINDING_GRAPH_CYCLE_ONLY.test(text) || /\b(?:proxy|wrapper|advisor|middleware|interceptor)\b/i.test(text)) &&
      (!citedContent || RE_ACCOUNTING_STMT.test(citedContent));

    if (matchesLifecycleHookDisplacement) {
      const wrapperCandidates = prodFiles.filter((rel) => {
        const body = prodContents.get(rel) ?? '';
        if (!isOuterWrapperModule(body)) return false;
        if (
          filesHaveConcreteCounterpartLink(citedPath, citedContent, rel, body, changedSet, prodContents)
        ) {
          return true;
        }
        return isCompactWorkspace && /__internal_|INTERNAL_/i.test(body);
      });
      const wrapperFile =
        wrapperCandidates.find((rel) => /__internal_|INTERNAL_/i.test(prodContents.get(rel) ?? '')) ??
        wrapperCandidates.find((rel) => rel !== citedPath) ??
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
    const isPureOptionsFinding =
      /\boptions?\b/i.test(text) && !/\b(?:lock(?:file)?|manifest|candidate\w*|version\w*)\b/i.test(text);
    const isOptionsOnlyModule = /(?:^|\/)options?\.[A-Za-z0-9]+$/i.test(citedPath);
    const citedHasResolverSignal =
      !citedContent ||
      /\b(?:resolve[A-Za-z0-9_]*|transitive[A-Za-z0-9_]*|override[A-Za-z0-9_]*|precedence|dependenc|reqs?\b|candidates?\b|nodes?\b)\b/i.test(
        citedContent,
      );

    if (
      RE_FINDING_OVERRIDE_PRECEDENCE.test(text) &&
      RE_FINDING_DEPENDENCY_RESOLUTION_DOMAIN.test(text) &&
      !isPureOptionsFinding &&
      !isOptionsOnlyModule &&
      citedHasResolverSignal
    ) {
      const serializerFile = prodFiles.find((rel) => {
        if (rel === citedPath) return false;
        const body = prodContents.get(rel) ?? '';
        if (!isSerializerModule(rel, body)) return false;
        if (
          filesHaveConcreteCounterpartLink(citedPath, citedContent, rel, body, changedSet, prodContents)
        ) {
          return true;
        }
        return (
          isCompactWorkspace &&
          citedPath &&
          posix.dirname(citedPath).split('/')[0] === posix.dirname(rel).split('/')[0]
        );
      });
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
      const pair = findPerStepPersistencePair(prodFiles, prodContents, citedPath, {
        requirePreferredLoop: true,
        changedSet,
      });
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
      isTest: isParityTestFilePath(path),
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
    /(?=^\s*(?:(?:async\s+)?function\s+test\w*|it\s*\(|test\s*\(|def\s+test_[A-Za-z0-9_]+|func\s+Test[A-Za-z0-9_]+|@Test\b))/m,
  );
  return parts.map((p) => p.trim()).filter(Boolean);
}

const RE_ACCOUNTING_STMT =
  /\.(?:set|add|push|append)\s*\(|\[[^\]]+\]\s*=|\b(?:record|count|track|collect|audit)[A-Za-z0-9_]*\s*\(/i;

const RE_UNWRAP_LOOP =
  /\b(?:while|for)\b[\s\S]{0,160}?\b[A-Za-z0-9_]*(?:inner|wrapped|target|delegate|underlying|targetSource)[A-Za-z0-9_]*\b/i;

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

function buildSnapshotSections(preMap, postMap) {
  const allPaths = new Set([...preMap.keys(), ...postMap.keys()]);
  const sections = [];
  for (const rel of allPaths) {
    const before = preMap.get(rel) ?? '';
    const after = postMap.get(rel) ?? '';
    if (before === after) continue;
    const beforeSet = new Set(before.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const afterSet = new Set(after.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const added = after
      .split(/\r?\n/)
      .filter((l) => l.trim() && !beforeSet.has(l.trim()));
    const removed = before
      .split(/\r?\n/)
      .filter((l) => l.trim() && !afterSet.has(l.trim()));
    if (added.length === 0 && removed.length === 0) continue;
    sections.push({
      path: rel,
      isTest: isParityTestFilePath(rel),
      hunks: [{ headerCtx: '', added, removed, raw: `${removed.join('\n')}\n${added.join('\n')}` }],
      addedText: added.join('\n'),
      removedText: removed.join('\n'),
    });
  }
  return sections;
}

function extractAccountingTargets(text) {
  const targets = new Set();
  for (const m of String(text ?? '').matchAll(
    /(?:([A-Za-z_][A-Za-z0-9_]*)\s*\.(?:set|add|push|append)\s*\(|\b(record|count|track|collect|audit)[A-Za-z0-9_]*\s*\()/gi,
  )) {
    const id = (m[1] || m[2] || '').trim();
    if (id) targets.add(id);
  }
  return targets;
}

/**
 * Post-review repair diff & test parity audit (`$0`, zero finish holds).
 * Supports both pre-repair -> post-repair cross-file content snapshots (`preRepairFiles` + `postRepairFiles`,
 * covering moves across files and edits to newly created files) and unified git diffs (`diffText` / `baseRef`).
 */
export function detectDisplacedHookAndRoundTripParityGap({
  cwd = null,
  baseRef = 'HEAD',
  diffText = null,
  changedFiles = [],
  preRepairFiles = null,
  postRepairFiles = null,
} = {}) {
  const preMap = toFileMap(preRepairFiles);
  const postMap = toFileMap(postRepairFiles);
  const sections =
    preMap && postMap
      ? buildSnapshotSections(preMap, postMap)
      : (() => {
          const patch = typeof diffText === 'string' ? diffText : runGitDiff(cwd, baseRef);
          return patch ? parseDiffSections(patch) : [];
        })();
  const prodSections = sections.filter((s) => !s.isTest);
  const testSections = sections.filter((s) => s.isTest);
  if (prodSections.length === 0) {
    return { triggered: false, triggers: [], bullets: [], primaryBullet: null };
  }

  const addedTestsBlob = testSections.map((s) => s.addedText).join('\n');
  const testBlocks = splitAddedTestBlocks(addedTestsBlob);
  const seedFiles = [...changedFiles, ...prodSections.map((s) => s.path)];
  const prodFiles =
    postMap
      ? [...new Set([...[...postMap.keys()].filter((p) => !isParityTestFilePath(p)), ...(cwd ? collectRelevantProductionFiles(cwd, [], seedFiles) : [])])]
      : cwd
        ? collectRelevantProductionFiles(cwd, [], seedFiles)
        : [];
  const prodContents = new Map(
    prodFiles.map((rel) => [rel, postMap?.get(rel) ?? (cwd ? readBoundedFile(cwd, rel) : '')]),
  );

  const triggers = [];
  const bullets = [];

  // 1. Displaced lifecycle hook without inner-target unwrapping or combined wrapper+instrumentation test
  //    Supports both same-file relocation and cross-file moves (including into newly created files).
  const wrapperFile = prodFiles.find((r) => isOuterWrapperModule(prodContents.get(r) ?? ''));
  if (wrapperFile) {
    const removedAccountingSections = prodSections.filter((s) => RE_ACCOUNTING_STMT.test(s.removedText));
    const addedAccountingSections = prodSections.filter((s) => RE_ACCOUNTING_STMT.test(s.addedText));
    if (removedAccountingSections.length > 0 && addedAccountingSections.length > 0) {
      const removedTargets = new Set(
        removedAccountingSections.flatMap((s) => [...extractAccountingTargets(s.removedText)]),
      );
      const matchingAddedSection = addedAccountingSections.find((s) => {
        const addedTargets = extractAccountingTargets(s.addedText);
        if (removedTargets.size === 0 || addedTargets.size === 0) return true;
        return [...addedTargets].some((t) => removedTargets.has(t));
      });
      const anyUnwrapsInner = addedAccountingSections.some(
        (s) => RE_UNWRAP_LOOP.test(s.addedText) || RE_INNER_TARGET_LINK.test(s.addedText),
      );
      if (matchingAddedSection && !anyUnwrapsInner) {
        const hasCombinedBlock = testBlocks.some(
          (blk) =>
            /\b(?:shield|guard|bulkhead|deadline|wrapper|proxy|concurrency)\b/i.test(blk) &&
            /(?:@[A-Za-z_][A-Za-z0-9_]*|\b(?:attach|use|decorate|intercept|middleware|span|hook|advisor)[A-Za-z0-9_]*)/i.test(blk),
        );
        if (!hasCombinedBlock) {
          triggers.push(`post_edit:displaced_hook_composition:${matchingAddedSection.path}`);
          bullets.push(
            `[repair-composition-and-roundtrip-audit] \`${matchingAddedSection.path}\` relocated accounting/inspection across lifecycle functions while \`${wrapperFile}\` wraps targets in an outer guard/proxy, without unwrapping inner targets or testing both mechanisms together. Add and run ONE test combining custom instrumentation WITH the outer wrapper from \`${wrapperFile}\` enabled simultaneously.`,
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
        /\b(?:force|forced|override\w*|precedence|inherit\w*)\b/i.test(s.addedText),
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
