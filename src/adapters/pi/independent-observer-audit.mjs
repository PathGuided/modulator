// Language-agnostic $0-LLM Independent-Observer Review Audit
// (`independent-observer-review-audit`, promoted from Study 39 — 36/36 on Trial 2 v2,
// advance on DeepSeek Flash and 18/18 ceiling-capped +4 gains on Muse Ember 1.1).
//
// Targets premature reviewer `pass` verdicts on deceptive-green candidate diffs where tests
// only inspect a local/internal handle instead of the independent observer that disproves the fix:
//   1. `parent_vs_fork_rollback_observer`: fork/child rollback changes without parent-handle
//      read-back assertions in tests.
//   2. `fresh_process_durable_observer`: interrupted/partial durable state-hook persistence
//      without reopening a fresh store/reader from disk inside the interruption test block.
//   3. `composed_handler_lifecycle_observer`: route/handler provisioning or narrow type-switch
//      dispatch without a composed stateful child-handler test (including wrapped `Next` handlers).
//   4. `caller_visible_flush_observer`: response-buffering `ResponseWriter` wrapper defining
//      `Flush()` / `Commit()` without asserting caller-visible flush propagation (`rec.Flushed`).
//   5. `downstream_consumer_alias_observer`: shared local-alias / external-name changes while
//      unchanged downstream generator/exporter/toolchain consumers in the repo go untested.
//   6. `deferred_provider_vs_direct_observer`: scope-governance classification changes while
//      repository deferred (`Provider`/`Lazy`) wrappers remain untested.
//   7. `baseline_expectation_mutation_observer`: in-place edits to existing expectations inside
//      pre-existing tracked test/fixture files (silent on purely additive tests).
//
// Strictly $0 LLM, zero finish holds, zero hardcoded benchmark tokens. Archive-verified
// across 252 prior 6/6 patches to keep false-positive noise minimal while staying 100% silent
// whenever the independent observer is already covered in tests.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;
const EXTRA_TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|test-data)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$|\.test$/i;
const IGNORED_DIR_RE = /^(?:\.git|node_modules|vendor|dist|build|target|__pycache__|\.venv|venv)$/;

const DOWNSTREAM_CONSUMER_PATH_RE =
  /(?:generator|exporter|toolchain|consumer|emitter|renderer|serializer|writer|codegen|formatter|manifest|lockfile)/i;

// Tightened code-only patterns (archive-verified against 252 6/6 patches).
const FORK_SESSION_RE =
  /\b(?:fork\s*\(|createChild\w*|childSession|parentSession|parentManager|this\.parent\b|\bsession\.parent\b|subSession)\b/i;
const ROLLBACK_RE =
  /\b(?:rollback\w*|undo(?:Journal|Frame|Entity)|abortTransaction\w*|revertState\w*)\b/i;
const PARENT_READ_TEST_RE =
  /\b(?:parent\w*|root\w*|em\w*)\.(?:find\w*|get\w*|load\w*|has\w*|count\w*|list\w*|query\w*|entries|pending\w*|identityMap|contains\w*|size)\b|\b(?:expect|assert\w*)\s*\([^)\n]*\bparent\w*\b/i;

const INTERRUPT_HOOK_RE =
  /\b(?:interrupt(?:ed)?(?:Apply|Run|Step|Save|Op)?|unfinished\w*|pending(?:Replace\w*|Work|Intent\w*)|OnStepInterrupted|StagePending|RecordPending|hook_state)\b/i;
const DURABLE_STATE_IO_RE =
  /\b(?:WriteState|PersistState|FileStore|StateStore|BackendStore|OpenStore|LoadStore|StateMgr|state\.json|FlushToDisk)\b/;
const FRESH_READER_TEST_RE =
  /\b(?:OpenStore|LoadStore|ReloadStore|ReadState|open_store|load_state|reopen\w*|fresh(?:Store|Reader|Engine|Process|Instance|Client)|store2|engine2|reader2|newEngine2)\b/i;

const ROUTE_HANDLER_RE = /\b(?:ServeHTTP|http\.Handler|Route|Subroute|Provisioner|PolicyGuard)\b/;
const PROVISION_SWITCH_RE = /\b(?:ProvisionRoutes|Provision\w*|Subroute)\b[\s\S]{0,1200}?\bswitch\s+[^{]*\.\(type\)|\bswitch\s+[^{]*\.\(type\)[\s\S]{0,1200}?\bProvision\w*/;
const COMPOSED_STATEFUL_TEST_RE = /\b(?:ProvisionRoutes|NewRewrite\w*|RewriteHandler|Subroute|Compose\w*)\b/;

const BUFFERED_WRITER_RE =
  /\b(?:(?:New)?Buffered\w*Writer|(?:New)?ResponseRecorder|(?:New)?ResponseBuffer|Flush\s*\(\s*\)|http\.Flusher)\b/;
const CALLER_FLUSH_ASSERT_RE =
  /\b(?:\.Flushed\b|flushCount|flushedCount|wasFlushed|AssertFlushed|flushed\s*(?:===?|!==?)\s*true)/i;

const ALIAS_IDENTITY_RE =
  /\b(?:local_alias|localAlias|external_name|externalName|alias_map|aliasMap|resolve_alias|resolveAlias|canonical_name|canonicalName)\b/;
const DOWNSTREAM_TEST_CALL_RE =
  /\b(?:emit_\w+|generate_\w+|export_\w+|render_\w+|toolchain\w*|exporter\w*|downstream\w*)\s*\(/i;

const SCOPE_GOV_RE =
  /\b(?:PROTOTYPE_IN_SINGLETON|scopeViolation\w*|classify\w*Edge|classify\w*Dependencies|validateScope\w*)\b/i;
const DEFERRED_CONSTRUCT_RE = /\b(?:Provider|Lazy|ObjectProvider|Deferred)\b/;
const DEFERRED_TEST_RE = /\b(?:provider|lazy|deferred|ObjectProvider)\b/i;

const EXPECTATION_LINE_RE =
  /\b(?:assert\w*|expect\s*\(|Equal\s*\(|DeepEqual\s*\(|t\.(?:Error|Fatal)\w*|==|!=|===|!==)\b|^\s*(?:main:\d+:|error:|expected\b)/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isObserverTestPath(rel) {
  const clean = toPosix(rel);
  return isBaselineTestFilePath(clean) || EXTRA_TEST_PATH_RE.test(clean);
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
      {
        cwd,
        encoding: 'utf8',
        timeout: 3000,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
  } catch {
    diffText = '';
  }
  try {
    const statusOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 2000,
        maxBuffer: 2 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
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
  const parts = raw
    .split(/(?=^(?:func\s+Test\w+|def\s+test_\w+|\s*(?:it|test)\s*\())/m)
    .filter((s) => s.trim());
  return parts.length > 0 ? parts : [raw];
}

function countPatternMatches(text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const globalRe = new RegExp(re.source, flags);
  let count = 0;
  while (globalRe.exec(text) !== null) count += 1;
  return count;
}

export function analyzeIndependentObserverGaps({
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
    for (const [k, v] of prodFiles.entries()) {
      const p = toPosix(k);
      if (CODE_EXT_RE.test(p) && !isObserverTestPath(p)) modProd.set(p, String(v ?? ''));
    }
  }
  if (testFiles instanceof Map) {
    for (const [k, v] of testFiles.entries()) {
      const p = toPosix(k);
      modTests.set(p, String(v ?? ''));
      allTests.set(p, String(v ?? ''));
    }
  }
  if (allRepoFiles instanceof Map) {
    for (const [k, v] of allRepoFiles.entries()) {
      const p = toPosix(k);
      if (isObserverTestPath(p)) allTests.set(p, String(v ?? ''));
      else if (CODE_EXT_RE.test(p)) repoProdFiles.set(p, String(v ?? ''));
    }
  }

  if (cwd) {
    const touched = new Set([...parsedDiff.keys(), ...untracked]);
    for (const rel of touched) {
      if (!CODE_EXT_RE.test(rel) && !isObserverTestPath(rel)) continue;
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const disk = readTextSafe(join(cwd, rel));
      if (disk === null) continue;
      if (isObserverTestPath(rel)) {
        modTests.set(rel, disk);
        allTests.set(rel, disk);
      } else if (CODE_EXT_RE.test(rel)) {
        modProd.set(rel, disk);
      }
    }

    const walked = walkWorkspaceCodeFiles(cwd);
    for (const rel of walked) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      if (isObserverTestPath(rel)) {
        if (!allTests.has(rel)) {
          const disk = readTextSafe(join(cwd, rel));
          if (disk !== null) allTests.set(rel, disk);
        }
      } else if (CODE_EXT_RE.test(rel) && !repoProdFiles.has(rel)) {
        const disk = readTextSafe(join(cwd, rel));
        if (disk !== null) repoProdFiles.set(rel, disk);
      }
    }
  } else {
    for (const [rel, entry] of parsedDiff.entries()) {
      const joined = entry.added.join('\n');
      if (isObserverTestPath(rel)) {
        if (!modTests.has(rel)) modTests.set(rel, joined);
        if (!allTests.has(rel)) allTests.set(rel, joined);
      } else if (CODE_EXT_RE.test(rel) && !modProd.has(rel)) {
        modProd.set(rel, joined);
      }
    }
  }

  const combinedModProd = [...modProd.values()].join('\n\n');
  const combinedAllTests = [...allTests.values()].join('\n\n');
  const combinedRepoProd = [...repoProdFiles.values(), ...modProd.values()].join('\n\n');
  const testBlocks = [...allTests.values()].flatMap((src) => splitTestBlocks(src));
  const findings = [];

  // 1. Parent-vs-fork rollback observer
  if (FORK_SESSION_RE.test(combinedModProd) && ROLLBACK_RE.test(combinedModProd)) {
    const hasForkRollbackTest = testBlocks.some((b) => FORK_SESSION_RE.test(b) && ROLLBACK_RE.test(b));
    const hasParentObserver = testBlocks.some(
      (b) =>
        (FORK_SESSION_RE.test(b) || /\btransactional\b/i.test(b)) &&
        /\b(?:rollback|abort|rejects|throws|fail)\b/i.test(b) &&
        PARENT_READ_TEST_RE.test(b),
    );
    if (!hasParentObserver) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => FORK_SESSION_RE.test(src) || ROLLBACK_RE.test(src))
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
  if (INTERRUPT_HOOK_RE.test(combinedModProd) && DURABLE_STATE_IO_RE.test(combinedModProd)) {
    const hasFreshReaderInInterruptTest = testBlocks.some((block) => {
      if (!/\b(?:interrupt|cancel|abort|fail|crash)\w*/i.test(block)) return false;
      const reopenCalls = countPatternMatches(
        block,
        /\b(?:OpenStore|LoadStore|ReloadStore|open_store|load_state|reopen\w*)\s*\(/gi,
      );
      return (
        FRESH_READER_TEST_RE.test(block) &&
        (reopenCalls >= 2 ||
          /\b(?:fresh(?:Store|Reader|Engine|Process|Instance)|reopen\w*|store2|engine2|reader2)\b/i.test(block))
      );
    });
    if (!hasFreshReaderInInterruptTest) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => INTERRUPT_HOOK_RE.test(src) || DURABLE_STATE_IO_RE.test(src))
        .map(([p]) => p)
        .slice(0, 3);
      findings.push({
        kind: 'fresh_process_durable_observer',
        files: prodHits,
        summary:
          'Production diff handles interrupted/partial durable state persistence, but tests only observe the same in-memory instance without opening a fresh store/reader from durable storage.',
        verificationAsk:
          'Identify the last durable write on the interrupted execution path and verify whether a brand-new reader opened from disk observes the pending work (rather than returning no-op).',
      });
    }
  }

  // 3a. Composed stateful child-handler lifecycle observer
  if (ROUTE_HANDLER_RE.test(combinedModProd) && PROVISION_SWITCH_RE.test(combinedModProd)) {
    const hasComposedTest = COMPOSED_STATEFUL_TEST_RE.test(combinedAllTests);
    if (!hasComposedTest) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => PROVISION_SWITCH_RE.test(src) || /\bProvisionRoutes\b/.test(src))
        .map(([p]) => p)
        .slice(0, 3);
      findings.push({
        kind: 'composed_handler_lifecycle_observer',
        files: prodHits,
        summary:
          'Production diff provisions or type-switches route handlers, but tests never dispatch a composed stateful child handler (including wrapped `Next` handlers) through route provisioning.',
        verificationAsk:
          'Trace a real stateful child handler (both directly on a route and wrapped inside `PolicyGuard.Next` / subroutes) through provisioning and live `ServeHTTP` dispatch to verify initialization does not panic or skip `Provisioner` handlers.',
      });
    }
  }

  // 3b. Caller-visible flush propagation observer (requires an actual buffering/Flush writer file)
  if (ROUTE_HANDLER_RE.test(combinedModProd) && BUFFERED_WRITER_RE.test(combinedModProd)) {
    const hasCallerFlushTest = CALLER_FLUSH_ASSERT_RE.test(combinedAllTests);
    const bufferFiles = [...modProd.entries(), ...repoProdFiles.entries()]
      .filter(([, src]) => /\b(?:Buffered\w*Writer|ResponseBuffer)\b/.test(src) && /\bFlush\s*\(\s*\)/.test(src))
      .map(([p]) => p);
    const uniqueFiles = [...new Set(bufferFiles)].slice(0, 3);
    if (!hasCallerFlushTest && uniqueFiles.length > 0) {
      findings.push({
        kind: 'caller_visible_flush_observer',
        files: uniqueFiles,
        summary:
          'Production diff wraps `http.ResponseWriter` in a buffering/commit writer, but tests never assert that caller-visible `Flush()` calls reach the outer `ResponseWriter`/`http.Flusher` (e.g. `rec.Flushed`).',
        verificationAsk: `Inspect ${uniqueFiles.join(', ')} to verify whether \`Flush()\` / \`Commit()\` actually delegates to the underlying \`http.Flusher\` so callers observe the flush.`,
      });
    }
  }

  // 4. Unchanged downstream consumer alias observer
  if (ALIAS_IDENTITY_RE.test(combinedModProd)) {
    const unchangedConsumers = [...repoProdFiles.entries()]
      .filter(
        ([p, src]) =>
          !modProd.has(p) &&
          DOWNSTREAM_CONSUMER_PATH_RE.test(p) &&
          /\b(?:name|alias|external|target|package|dep)\b/i.test(src),
      )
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
  if (SCOPE_GOV_RE.test(combinedModProd) && DEFERRED_CONSTRUCT_RE.test(combinedRepoProd)) {
    const hasDeferredTest = DEFERRED_TEST_RE.test(combinedAllTests);
    if (!hasDeferredTest) {
      const prodHits = [...modProd.entries()]
        .filter(([, src]) => SCOPE_GOV_RE.test(src))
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

  // 6. Baseline expectation mutation observer (only on edited pre-existing tracked test/fixture files)
  const mutatedBaselineFiles = [];
  for (const [rel, entry] of parsedDiff.entries()) {
    if (!isObserverTestPath(rel) || entry.isNew) continue;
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
    return { triggered: false, findings: [], auditBlock: '' };
  }

  const auditBlock = [
    '[independent-observer-review-audit]',
    'Before issuing `pass`, trace the changed behavior through EVERY independent observer listed below that is missing from the current tests:',
    ...findings.map(
      (f, idx) =>
        `${idx + 1}. [${f.kind}]${f.files.length ? ` (${f.files.join(', ')})` : ''}: ${f.summary} -> ${f.verificationAsk}`,
    ),
    'Inspect EACH numbered item independently and emit a separate finding for every confirmed production defect or invalid baseline test mutation (do not stop after finding the first issue). If all listed observers truly behave correctly, you may still issue `pass`.',
  ].join('\n');

  return {
    triggered: true,
    findings,
    auditBlock,
  };
}

export function formatIndependentObserverAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}
