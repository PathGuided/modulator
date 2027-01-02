// Study 39 Prototype: Language-agnostic $0-LLM Independent-Observer Review Audit
// (`independent-observer-review-audit`).
//
// Targets premature reviewer `pass` verdicts on deceptive-green patches where tests
// only inspect a local/internal caller instead of the independent observer that would
// disprove the fix:
//   1. `parent_vs_fork_rollback_observer`: forked/child rollback tested only on the fork,
//      never asserting read-back through the parent session/manager.
//   2. `fresh_process_durable_observer`: interrupted/checkpoint state persistence tested
//      only against the same in-memory instance, never opening a fresh reader from disk.
//   3. `composed_handler_flush_observer`: response-buffering / route-provisioning wrapper
//      tested only with isolated stubs, never exercising a composed stateful child handler
//      and asserting caller-visible flush propagation.
//   4. `downstream_consumer_alias_observer`: shared local-alias / external-name changes
//      tested only through the new resolver entry point while an unchanged downstream
//      generator/exporter/consumer goes unverified.
//   5. `deferred_provider_vs_direct_observer`: scope-governance / dependency classifier
//      tested only on direct edges while deferred (`Provider`/`Lazy`) wrappers exist in
//      the codebase and remain untested.
//   6. `baseline_expectation_mutation_observer`: existing tracked baseline test or fixture
//      expectations were altered in-place rather than merely extended, requiring the
//      reviewer to compare old vs new expectations against the governing specification.
//
// Strictly $0 LLM, zero finish holds, zero hardcoded benchmark tokens. Stays 100% silent
// whenever the independent observer is already covered in tests.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;
const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|test-data)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$|\.test$/i;
const IGNORED_DIR_RE = /^(?:\.git|node_modules|vendor|dist|build|target|__pycache__|\.venv|venv)$/;

const DOWNSTREAM_CONSUMER_PATH_RE = /(?:generator|exporter|toolchain|consumer|emitter|renderer|serializer|writer|codegen|formatter|manifest|lockfile)/i;

const FORK_RE = /\b(?:fork|createChild|childSession|parentSession|parentManager|this\.parent|parent\.|subSession)\b/i;
const ROLLBACK_RE = /\b(?:rollback\w*|undo(?:Journal|Frame|Entity)?|abortTransaction\w*|revertState\w*)\b/i;
const PARENT_READ_TEST_RE = /\bparent\w*\.(?:find\w*|get\w*|load\w*|has\w*|count\w*|list\w*|query\w*|entries|pending\w*|identityMap|contains\w*|size)\b|\b(?:expect|assert\w*)\s*\([^)\n]*\bparent\w*\b/i;

const INTERRUPT_RECOVERY_RE = /\b(?:interrupt\w*|cancel\w*|partial\w*|checkpoint\w*|pending(?:Replace\w*|Action\w*|Work|Intent\w*|Op\w*)|unfinished\w*|recover\w*)\b/i;
const DURABLE_IO_RE = /\b(?:Save|WriteFile|Persist\w*|FlushToDisk|FileStore|StateStore|BackendStore|OpenStore|LoadStore|ReadFile|save_state|load_state|writeFileSync|readFileSync|fs\.write|os\.WriteFile)\b/;
const FRESH_READER_TEST_RE = /\b(?:OpenStore|LoadStore|ReloadStore|ReadState|open_store|load_state|reopen\w*|fresh(?:Store|Reader|Engine|Process|Instance|Client)|store2|engine2|reader2|newEngine2)\b/i;

const HANDLER_BUFFER_RE = /\b(?:ResponseWriter|ServeHTTP|Buffered\w*Writer|Provision\w*|Subroute|Middleware|next\.ServeHTTP|http\.Flusher)\b/;
const FLUSH_OR_SWITCH_RE = /\b(?:Flush\s*\(|Flusher|Commit\s*\(|flushed|switch\s+[^{]*\.\(type\)|instanceof)\b/;
const COMPOSED_STATEFUL_TEST_RE = /\b(?:ProvisionRoutes|Provision\s*\(|NewRewrite\w*|RewriteHandler|Subroute|Compose\w*)\b/;
const CALLER_FLUSH_ASSERT_RE = /\b(?:\.Flushed\b|flushCount|flushedCount|wasFlushed|AssertFlushed|flushed\s*(?:===?|!==?)\s*true)/i;

const ALIAS_IDENTITY_RE = /\b(?:local_alias|localAlias|external_name|externalName|alias_map|aliasMap|resolve_alias|resolveAlias|canonical_name|canonicalName)\b/;
const DOWNSTREAM_TEST_CALL_RE = /\b(?:emit_\w+|generate_\w+|export_\w+|render_\w+|toolchain\w*|exporter\w*|downstream\w*)\s*\(/i;

const SCOPE_GOV_RE = /\b(?:PROTOTYPE_IN_SINGLETON|scopeViolation\w*|classify\w*Edge|classify\w*Dependency|validateScope\w*|governance\w*)\b/i;
const SCOPE_TERMS_RE = /\bprototype\b[\s\S]{0,600}\bsingleton\b|\bsingleton\b[\s\S]{0,600}\bprototype\b/i;
const DEFERRED_CONSTRUCT_RE = /\b(?:Provider|Lazy|ObjectProvider|Deferred|Factory)\b/;
const DEFERRED_TEST_RE = /\b(?:provider|lazy|deferred)\b/i;

const EXPECTATION_LINE_RE = /\b(?:assert\w*|expect\s*\(|Equal\s*\(|DeepEqual\s*\(|t\.(?:Error|Fatal)\w*|==|!=|===|!==)\b|^\s*(?:main:\d+:|error:|expected\b)/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isTestPath(rel) {
  return TEST_PATH_RE.test(toPosix(rel));
}

function readTextSafe(absPath, maxBytes = 256_000) {
  try {
    const st = statSync(absPath);
    if (!st.isFile() || st.size > maxBytes) return null;
    return readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }
}

function walkWorkspaceCodeFiles(root, relDir = '', out = [], limit = 250) {
  if (out.length >= limit) return out;
  let entries;
  try {
    entries = readdirSync(relDir ? join(root, relDir) : root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= limit) break;
    if (IGNORED_DIR_RE.test(entry.name)) continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walkWorkspaceCodeFiles(root, rel, out, limit);
    } else if (entry.isFile() && CODE_EXT_RE.test(entry.name)) {
      out.push(toPosix(rel));
    }
  }
  return out;
}

function parseDiffByFile(diffText) {
  const files = new Map();
  let cur = null;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      cur = m ? toPosix(m[2].trim()) : null;
      if (cur && !files.has(cur)) {
        files.set(cur, { added: [], removed: [], isNew: false });
      }
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('new file mode ')) {
      files.get(cur).isNew = true;
      continue;
    }
    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    if (line.startsWith('+')) files.get(cur).added.push(line.slice(1));
    else if (line.startsWith('-')) files.get(cur).removed.push(line.slice(1));
  }
  return files;
}

function collectGitWorkspaceContext(cwd, baseRef = 'HEAD') {
  let diffText = '';
  const untracked = [];
  try {
    diffText = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U3', baseRef || 'HEAD', '--'],
      { cwd, encoding: 'utf8', timeout: 3000, maxBuffer: 6 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    diffText = '';
  }
  try {
    const statusOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'],
      { cwd, encoding: 'utf8', timeout: 2000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.startsWith('?? ')) {
        const rel = toPosix(line.slice(3).trim().replace(/^"|"$/g, ''));
        if (rel) untracked.push(rel);
      }
    }
  } catch {
    // ignore
  }
  return { diffText, untracked };
}

function splitTestBlocks(text) {
  const raw = String(text ?? '');
  const parts = raw.split(/(?=^(?:func\s+Test\w+|def\s+test_\w+|\s*(?:it|test)\s*\())/m).filter((s) => s.trim());
  return parts.length > 0 ? parts : [raw];
}

function countPatternMatches(text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const globalRe = new RegExp(re.source, flags);
  let count = 0;
  while (globalRe.exec(text) !== null) count += 1;
  return count;
}

/**
 * Inspect a workspace or supplied diff/files for independent-observer gaps.
 * Returns `{ triggered, findings, promptBlock }`.
 */
export function evaluateIndependentObserverAudit({
  cwd = null,
  baseRef = 'HEAD',
  diffText = null,
  prodFiles = null,
  testFiles = null,
  allRepoFiles = null,
} = {}) {
  let resolvedDiff = diffText;
  let untracked = [];
  if (resolvedDiff === null && cwd) {
    const gitCtx = collectGitWorkspaceContext(cwd, baseRef);
    resolvedDiff = gitCtx.diffText;
    untracked = gitCtx.untracked;
  }

  const parsedDiff = parseDiffByFile(resolvedDiff ?? '');
  const modProd = new Map();
  const modTests = new Map();
  const allTests = new Map();
  const repoProdFiles = new Map();

  if (prodFiles instanceof Map) {
    for (const [k, v] of prodFiles.entries()) modProd.set(toPosix(k), String(v ?? ''));
  }
  if (testFiles instanceof Map) {
    for (const [k, v] of testFiles.entries()) {
      modTests.set(toPosix(k), String(v ?? ''));
      allTests.set(toPosix(k), String(v ?? ''));
    }
  }
  if (allRepoFiles instanceof Map) {
    for (const [k, v] of allRepoFiles.entries()) {
      const p = toPosix(k);
      if (isTestPath(p)) allTests.set(p, String(v ?? ''));
      else repoProdFiles.set(p, String(v ?? ''));
    }
  }

  if (cwd) {
    const touched = new Set([...parsedDiff.keys(), ...untracked]);
    for (const rel of touched) {
      if (!CODE_EXT_RE.test(rel) && !isTestPath(rel)) continue;
      const disk = readTextSafe(join(cwd, rel));
      if (disk === null) continue;
      if (isTestPath(rel)) {
        modTests.set(rel, disk);
        allTests.set(rel, disk);
      } else {
        modProd.set(rel, disk);
      }
    }

    // Walk workspace files to discover unchanged downstream consumers, deferred wrappers, and existing tests.
    const walked = walkWorkspaceCodeFiles(cwd);
    for (const rel of walked) {
      if (isTestPath(rel)) {
        if (!allTests.has(rel)) {
          const disk = readTextSafe(join(cwd, rel));
          if (disk !== null) allTests.set(rel, disk);
        }
      } else if (!repoProdFiles.has(rel)) {
        const disk = readTextSafe(join(cwd, rel));
        if (disk !== null) repoProdFiles.set(rel, disk);
      }
    }
  } else {
    for (const [rel, entry] of parsedDiff.entries()) {
      const joined = entry.added.join('\n');
      if (isTestPath(rel)) {
        if (!modTests.has(rel)) modTests.set(rel, joined);
        if (!allTests.has(rel)) allTests.set(rel, joined);
      } else if (!modProd.has(rel)) {
        modProd.set(rel, joined);
      }
    }
  }

  const combinedModProd = [...modProd.values()].join('\n\n');
  const combinedAllTests = [...allTests.values()].join('\n\n');
  const combinedRepoProd = [...repoProdFiles.values(), ...modProd.values()].join('\n\n');
  const findings = [];

  const testBlocks = [...allTests.values()].flatMap((src) => splitTestBlocks(src));

  // 1. Parent-vs-fork rollback observer
  if (FORK_RE.test(combinedModProd) && ROLLBACK_RE.test(combinedModProd)) {
    const hasForkRollbackTest = testBlocks.some((b) => FORK_RE.test(b) && ROLLBACK_RE.test(b));
    const hasParentObserver = testBlocks.some(
      (b) => (FORK_RE.test(b) || /\btransactional\b/i.test(b)) && /\b(?:rollback|abort|rejects|throws|fail)\b/i.test(b) && PARENT_READ_TEST_RE.test(b),
    );
    if (!hasParentObserver) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => FORK_RE.test(src) || ROLLBACK_RE.test(src))
        .map(([p]) => p)
        .slice(0, 3);
      findings.push({
        kind: 'parent_vs_fork_rollback_observer',
        files: prodHits,
        summary: hasForkRollbackTest
          ? 'Tests verify rollback on the forked/child handle, but no test reads back state through the parent session/manager after a failing forked transaction.'
          : 'Production diff touches fork/child rollback state without a parent-handle read-back assertion.',
        verificationAsk:
          'Trace an insert/mutation flushed inside a failing forked transaction and check whether the parent session/manager still observes the uncommitted entity or dirty queue after rollback.',
      });
    }
  }

  // 2. Fresh-process / durable-reload observer
  if (INTERRUPT_RECOVERY_RE.test(combinedModProd) && DURABLE_IO_RE.test(combinedModProd)) {
    const hasFreshReaderInInterruptTest = testBlocks.some((block) => {
      if (!/\b(?:interrupt|cancel|abort|fail|crash)\w*/i.test(block)) return false;
      const reopenCalls = countPatternMatches(
        block,
        /\b(?:OpenStore|LoadStore|ReloadStore|open_store|load_state|reopen\w*)\s*\(/gi,
      );
      return (
        FRESH_READER_TEST_RE.test(block) &&
        (reopenCalls >= 2 || /\b(?:fresh(?:Store|Reader|Engine|Process|Instance)|reopen\w*|store2|engine2|reader2)\b/i.test(block))
      );
    });
    if (!hasFreshReaderInInterruptTest) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => INTERRUPT_RECOVERY_RE.test(src) || DURABLE_IO_RE.test(src))
        .map(([p]) => p)
        .slice(0, 3);
      findings.push({
        kind: 'fresh_process_durable_observer',
        files: prodHits,
        summary:
          'Production diff handles interrupted/partial state persistence, but tests only observe the same in-memory instance without opening a fresh store/reader from durable storage.',
        verificationAsk:
          'Identify the last durable write on the interrupted execution path and verify whether a brand-new reader opened from disk observes the pending work (rather than returning no-op).',
      });
    }
  }

  // 3a. Composed stateful child-handler lifecycle observer
  if (HANDLER_BUFFER_RE.test(combinedModProd) && /\b(?:Provision\w*|Subroute|switch\s+[^{]*\.\(type\)|instanceof)\b/.test(combinedModProd)) {
    const hasComposedTest = COMPOSED_STATEFUL_TEST_RE.test(combinedAllTests);
    if (!hasComposedTest) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => /\b(?:Provision\w*|Subroute|switch\s+[^{]*\.\(type\))\b/.test(src))
        .map(([p]) => p)
        .slice(0, 3);
      findings.push({
        kind: 'composed_handler_lifecycle_observer',
        files: prodHits,
        summary:
          'Production diff provisions or switches over route handlers, but tests never dispatch a composed stateful child handler (including nested/wrapped `Next` handlers) through route provisioning.',
        verificationAsk:
          'Trace a real stateful child handler (both directly on a route and wrapped inside `PolicyGuard.Next` / subroutes) through provisioning and live `ServeHTTP` dispatch to verify initialization does not panic or skip `Provisioner` handlers.',
      });
    }
  }

  // 3b. Caller-visible flush propagation observer
  if (HANDLER_BUFFER_RE.test(combinedModProd) && /\b(?:Buffered\w*Writer|ResponseWriter|Flush\s*\(|Commit\s*\(|Flusher)\b/.test(combinedModProd)) {
    const hasCallerFlushTest = CALLER_FLUSH_ASSERT_RE.test(combinedAllTests);
    if (!hasCallerFlushTest) {
      const bufferFiles = [...modProd.entries(), ...repoProdFiles.entries()]
        .filter(([, src]) => /\b(?:Buffered\w*Writer|Flush\s*\(\s*\)|Commit\s*\(\s*\))\b/.test(src))
        .map(([p]) => p);
      const uniqueFiles = [...new Set(bufferFiles)].slice(0, 3);
      findings.push({
        kind: 'caller_visible_flush_observer',
        files: uniqueFiles,
        summary:
          'Production diff wraps `http.ResponseWriter` in a buffering/commit writer, but tests never assert that caller-visible `Flush()` calls reach the outer `ResponseWriter`/`http.Flusher` (e.g. `rec.Flushed`).',
        verificationAsk: `Inspect ${uniqueFiles.join(', ') || 'the response writer wrapper'} to verify whether \`Flush()\` / \`Commit()\` actually delegates to the underlying \`http.Flusher\` so callers observe the flush.`,
      });
    }
  }

  // 4. Unchanged downstream consumer alias observer
  if (ALIAS_IDENTITY_RE.test(combinedModProd)) {
    const unchangedConsumers = [...repoProdFiles.entries()]
      .filter(([p, src]) => !modProd.has(p) && DOWNSTREAM_CONSUMER_PATH_RE.test(p) && /\b(?:name|alias|external|target|package|dep)\b/i.test(src))
      .map(([p]) => p)
      .slice(0, 3);
    if (unchangedConsumers.length > 0 && !DOWNSTREAM_TEST_CALL_RE.test(combinedAllTests)) {
      findings.push({
        kind: 'downstream_consumer_alias_observer',
        files: unchangedConsumers,
        summary: `Production diff changes local-alias/external-name resolution while unchanged downstream consumer(s) (${unchangedConsumers.join(', ')}) are not exercised by tests.`,
        verificationAsk: `Inspect ${unchangedConsumers.join(', ')} to verify whether unchanged downstream consumers still observe the external/canonical package name instead of the local alias.`,
      });
    }
  }

  // 5. Deferred (`Provider`/`Lazy`) vs direct dependency governance observer
  if (
    (SCOPE_GOV_RE.test(combinedModProd) || SCOPE_TERMS_RE.test(combinedModProd)) &&
    DEFERRED_CONSTRUCT_RE.test(combinedRepoProd)
  ) {
    const hasDeferredTest = DEFERRED_TEST_RE.test(combinedAllTests);
    if (!hasDeferredTest) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => SCOPE_GOV_RE.test(src) || SCOPE_TERMS_RE.test(src))
        .map(([p]) => p)
        .slice(0, 3);
      findings.push({
        kind: 'deferred_provider_vs_direct_observer',
        files: prodHits,
        summary:
          'Production diff implements scope-governance classification while the codebase defines deferred (`Provider`/`Lazy`) wrappers that are not exercised in governance tests.',
        verificationAsk:
          'Compare direct vs deferred (`Provider`/`Lazy`) injection of the same scoped dependency in the classifier, and check that explain/diagnostic output attributes the application component namespace rather than the governance module.',
      });
    }
  }

  // 6. Baseline expectation mutation observer (only on edited pre-existing test/fixture files)
  const mutatedBaselineFiles = [];
  for (const [rel, entry] of parsedDiff.entries()) {
    if (!isTestPath(rel) || entry.isNew) continue;
    const removedExp = entry.removed.filter((l) => EXPECTATION_LINE_RE.test(l));
    const addedExp = entry.added.filter((l) => EXPECTATION_LINE_RE.test(l));
    if (removedExp.length > 0 && addedExp.length > 0) {
      mutatedBaselineFiles.push({
        path: rel,
        removedSample: removedExp[0].trim().slice(0, 120),
        addedSample: addedExp[0].trim().slice(0, 120),
      });
    }
  }
  if (mutatedBaselineFiles.length > 0) {
    const sample = mutatedBaselineFiles[0];
    findings.push({
      kind: 'baseline_expectation_mutation_observer',
      files: mutatedBaselineFiles.map((f) => f.path).slice(0, 3),
      summary: `Existing baseline test/fixture expectation was modified in ${sample.path} (\`${sample.removedSample}\` -> \`${sample.addedSample}\`).`,
      verificationAsk:
        'Green output after editing an existing expectation cannot independently confirm correctness; compare the original assertion, the edited value, and the governing specification before passing.',
    });
  }

  if (findings.length === 0) {
    return { triggered: false, findings: [], promptBlock: null };
  }

  const lines = [
    '[independent-observer-review-audit]',
    'Before issuing `pass`, trace the changed behavior through EVERY independent observer listed below that is missing from the current tests:',
    ...findings.map(
      (f, idx) =>
        `${idx + 1}. [${f.kind}]${f.files.length ? ` (${f.files.join(', ')})` : ''}: ${f.summary} -> ${f.verificationAsk}`,
    ),
    'Inspect EACH numbered item independently and emit a separate `findings` entry for every confirmed production defect or invalid baseline test mutation (do not stop after finding the first issue). If all listed observers truly behave correctly, you may still issue `pass`.',
  ];

  return {
    triggered: true,
    findings,
    promptBlock: lines.join('\n'),
  };
}
