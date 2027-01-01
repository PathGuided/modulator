// Language-agnostic $0-LLM Lifecycle Consumer Entry-Point & Request-Provenance Pair Audit
// (`lifecycle-and-provenance-audit`, Study 29 — promoted from PR #1005).
//
// Three $0 structural + test-falsification checks (zero hardcoded benchmark/task tokens):
//   1. `lifecycle_consumer_vs_synthetic_double`:
//      Fires when production code loops over child handlers/plugins/middlewares and only
//      provisions/initializes specific concrete types via a narrow type-switch or `instanceof`
//      check instead of the generic lifecycle interface (`Provisioner` / `Initializer` /
//      `Configurable`), while tests lack a standalone setup -> live dispatch check on a real
//      stateful handler.
//   2. `explicit_refresh_vs_implicit_lazy_load_pair`:
//      Fires when a lazy-load policy check is invoked unconditionally without guarding against
//      explicit refresh/reload/alternate-path operations, while tests lack a paired check covering
//      both explicit refresh on an expired relation (allowed) and implicit lazy access (denied).
//   3. `explicit_vs_derived_provenance_and_nested_kind_pair`:
//      Fires when trigger-derived action targets are appended in-place into an explicit-request
//      slice/set (erasing request provenance on unchanged-trigger cancellation) OR when a
//      `member_field` symbol kind is overwritten to `env_field`/`env_method` based solely on
//      root/ancestor environment membership without paired root-vs-nested tests.
//
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory (at most twice after
// a clear and reversal) and/or `$0` isolated-reviewer audit block (`<= 2` deliveries/build,
// `0` mandatory finish holds).

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { parseUnifiedPatch, stripCommentsAndStrings } from './boundary-purity-audit.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|ex|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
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

function loadCheckoutSource(pf, cwd) {
  if (cwd && pf?.path && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (typeof disk === 'string') {
      return pf.path.endsWith('.rs') ? splitRustInlineTestTail(disk, pf.path).prodSource : disk;
    }
  }
  return String(pf?.withContext ?? pf?.added ?? '');
}

function attachPatchContext(patchText, parsedEntries) {
  if (!patchText || !Array.isArray(parsedEntries) || parsedEntries.length === 0) return parsedEntries;
  const contextByPath = new Map();
  const hunkHeadersByPath = new Map();
  let curPath = null;
  let buf = [];
  const flush = () => {
    if (curPath && buf.length > 0) {
      const prev = contextByPath.get(curPath);
      contextByPath.set(curPath, prev ? `${prev}\n${buf.join('\n')}` : buf.join('\n'));
    }
    buf = [];
  };
  for (const line of String(patchText).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flush();
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      curPath = m ? toPosix(m[2].trim()) : null;
      continue;
    }
    if (!curPath) continue;
    if (line.startsWith('@@ ')) {
      const hm = /^@@ [^@]+ @@\s*(.+)$/.exec(line);
      if (hm && hm[1].trim()) {
        const list = hunkHeadersByPath.get(curPath) ?? [];
        // Multiple hunks may belong to a single existing test.
        const signature = hm[1].trim();
        if (list.at(-1) !== signature) {
          list.push(signature);
          hunkHeadersByPath.set(curPath, list);
          buf.push(signature);
        }
      }
      continue;
    }
    if (
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('\\ No newline')
    ) {
      continue;
    }
    if (line.startsWith('+') || line.startsWith(' ')) {
      buf.push(line.slice(1));
    }
  }
  flush();
  return parsedEntries.map((entry) => ({
    ...entry,
    ...(contextByPath.has(entry.path) ? { withContext: contextByPath.get(entry.path) } : {}),
    ...(hunkHeadersByPath.has(entry.path) ? { hunkHeaders: hunkHeadersByPath.get(entry.path) } : {}),
  }));
}

function collectWorkspaceProdAndTestChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], testFiles: [] };
  const prodByPath = new Map();
  const testByPath = new Map();
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw.replace(/^"|"$/g, ''));
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { ...entry, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { inlineTestSource } = splitRustInlineTestTail(diskText, entry.path);
        prodByPath.set(entry.path, entry);
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isTestOrFixturePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) {
          prodByPath.set(rel, { path: rel, isTest: false, added: prodSource, removed: '' });
        }
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

// ============================================================================
// Sub-check A: Lifecycle Consumer vs Synthetic Test Double
// ============================================================================

const NARROW_HANDLER_LIFECYCLE_RE =
  /(?:for\s+[^\n]*\b(?:Handlers|handlers|plugins|middlewares|range\s+(?:\w+\.)*\w+Handlers(?=\s*\())\b[\s\S]{0,220}switch\s+\w+\s*:=\s*\w+\.\(type\)\s*\{[\s\S]{0,420}\.(?:Provision|Initialize|Setup|Configure)\s*\(|for\s*\(\s*(?:const|let)\s+\w+\s+of\s+[^\n)]*(?:handlers|plugins|middlewares)[^\n)]*\)\s*\{[\s\S]{0,260}\binstanceof\b[\s\S]{0,240}\.(?:init|initialize|provision|setup)\s*\()/;

const GENERIC_INTERFACE_PROVISION_RE =
  /(?:\.\(\s*[A-Za-z0-9_.]*(?:Provisioner|Initializer|Configurable)\s*\)|typeof\s+\w+\.(?:init|initialize|provision|setup)\s*===?\s*['"]function['"]|hasattr\s*\([^,]+,\s*['"](?:init|initialize|provision|setup)['"]\))/;

const EXCLUDED_EXTERNAL_PKG_SET = new Set([
  'http', 'httptest', 'url', 'tls', 'net', 'context', 'sync', 'time', 'json',
  'regexp', 'bytes', 'strings', 'reflect', 'os', 'io', 'testing', 'atomic',
  'filepath', 'errors', 'fmt', 'slices', 'maps', 'strconv', 'math', 'sort',
]);

const NON_HANDLER_TYPE_PREFIX_RE = /^(?:Mock|Dummy|Fake|Stub|Noop|Synthetic|Test)/;

const NON_HANDLER_TYPE_SUFFIX_RE =
  /(?:Context|Config|Configuration|Options|Option|Settings|Request|Response|Recorder|Writer|Reader|Buffer|Plan|Report|Summary|Result|Decision|Outcome|Budget|Budgets|Limit|Limits|Policy|Rule|Rules|Matcher|Match|Error|Err|Event|Entry|Log|Logger|Metric|Metrics|Stats|State|Snapshot|Store|Token|Header|Headers|Cookie|Client|Transport|Conn|Listener|ServerConfig)$/;

const CONTROL_FLOW_HEADER_BRACE_RE =
  /\b(?:if|for|switch|select)\b([^\n{;]*)\{/g;

const QUALIFIED_STRUCT_LITERAL_RE =
  /&?([a-z][a-z0-9_]*)\.([A-Z]\w*)\s*\{(?!\s*["'`])/g;

const STATEFUL_CONSUMER_EXPR_RE =
  /\b(?:new\s+([A-Z]\w*(?:Rewriter|Handler|Middleware|Plugin|Processor))\s*\(|&?((?:HeaderRewriter|AuditRewriter|RealHandler|StatefulPlugin|BuiltInRewriter|[A-Z]\w*(?:Rewriter|Plugin|Processor)))\s*\{(?!\s*["'`]))/g;

const HANDLER_COLLECTION_PREFIX_RE =
  /\b(?:Handlers|handlers|Plugins|plugins|Middlewares|middlewares|Middleware|middleware|Routes|routes|Chain|chain|Steps|steps|Filters|filters|Interceptors|interceptors)\b[\s\S]{0,160}$/;

const HANDLER_REGISTRATION_CALL_PREFIX_RE =
  /(?:\.(?:Use|Register|Add|Append|Wrap|Attach|With|Install)[A-Za-z0-9_]*|\b(?:append|setupHandlers|NewPipeline|createPipeline|buildPipeline|runPipeline))\s*\([^;{}]{0,140}$/i;

function maskControlFlowHeaderBraces(code) {
  return String(code ?? '').replace(CONTROL_FLOW_HEADER_BRACE_RE, (full) => {
    // Preserve exact string length so character offsets remain stable if needed.
    return `${' '.repeat(Math.max(0, full.length - 1))} `;
  });
}

function isRealConcreteHandlerType(pkgName, typeName) {
  if (!typeName || NON_HANDLER_TYPE_PREFIX_RE.test(typeName) || NON_HANDLER_TYPE_SUFFIX_RE.test(typeName)) {
    return false;
  }
  if (pkgName && EXCLUDED_EXTERNAL_PKG_SET.has(pkgName)) {
    return false;
  }
  return true;
}

function variableWiredIntoHandlerPipeline(maskedCode, varName) {
  if (!varName) return false;
  const esc = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const inCollectionRe = new RegExp(
    `\\b(?:Handlers|handlers|Plugins|plugins|Middlewares|middlewares|Middleware|middleware|Routes|routes|Chain|chain|Steps|steps|Filters|filters|Interceptors|interceptors)\\s*(?::|=)\\s*(?:\\[\\][A-Za-z0-9_.*]+\\s*\\{|\\[)[^}\\]]*\\b${esc}\\b`,
  );
  if (inCollectionRe.test(maskedCode)) return true;

  const inAppendRe = new RegExp(
    `\\bappend\\s*\\([^)]*\\b(?:Handlers|handlers|Plugins|plugins|Middlewares|middlewares|Routes|routes)\\b[^)]*,[^)]*\\b${esc}\\b`,
  );
  if (inAppendRe.test(maskedCode)) return true;

  const inRegisterRe = new RegExp(
    `(?:\\.(?:Use|Register|Add|Append|Wrap|Attach|With|Install)[A-Za-z0-9_]*|\\b(?:setupHandlers|NewPipeline|createPipeline|buildPipeline|runPipeline))\\s*\\([^)]*\\b${esc}\\b`,
    'i',
  );
  return inRegisterRe.test(maskedCode);
}

function extractNarrowlyHandledTypeNames(prodSources) {
  const handled = new Set();
  for (const src of prodSources) {
    for (const m of String(src ?? '').matchAll(/switch\s+\w+\s*:=\s*\w+\.\(type\)\s*\{([\s\S]{0,520})/g)) {
      for (const cm of m[1].matchAll(/\bcase\s+([^:]+):/g)) {
        for (const tm of cm[1].matchAll(/\*?(?:[a-z][a-z0-9_]*\.)?([A-Z]\w*)/g)) {
          handled.add(tm[1]);
        }
      }
    }
    for (const m of String(src ?? '').matchAll(/\binstanceof\s+([A-Z]\w*)/g)) {
      handled.add(m[1]);
    }
  }
  return handled;
}

function testBlockLinksRealChildHandler(noComments, narrowlyHandledTypes = new Set()) {
  const masked = maskControlFlowHeaderBraces(noComments);
  const candidates = [];

  for (const m of masked.matchAll(QUALIFIED_STRUCT_LITERAL_RE)) {
    const [, pkgName, typeName] = m;
    if (!narrowlyHandledTypes.has(typeName) && isRealConcreteHandlerType(pkgName, typeName)) {
      candidates.push({ index: m.index });
    }
  }
  for (const m of masked.matchAll(STATEFUL_CONSUMER_EXPR_RE)) {
    const typeName = m[1] || m[2];
    if (!narrowlyHandledTypes.has(typeName) && isRealConcreteHandlerType('', typeName)) {
      candidates.push({ index: m.index });
    }
  }

  for (const cand of candidates) {
    const prefix = masked.slice(Math.max(0, cand.index - 180), cand.index);
    if (
      HANDLER_COLLECTION_PREFIX_RE.test(prefix) ||
      HANDLER_REGISTRATION_CALL_PREFIX_RE.test(prefix)
    ) {
      return true;
    }
    const assignMatch =
      /(?:^|[;\n{]\s*)(?:(?:const|let|var)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?::=|=)\s*[^;\n]{0,40}$/.exec(prefix);
    if (assignMatch && variableWiredIntoHandlerPipeline(masked, assignMatch[1])) {
      return true;
    }
  }
  return false;
}

function evaluateSubcheckATests(testFiles, narrowlyHandledTypes = new Set()) {
  let hasRealStatefulConsumerTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const invokesSetupAndDispatch =
        /\b(?:Provision|Setup|Initialize|Configure|setupHandlers|setup)\s*\(/i.test(noComments) &&
        /\b(?:ServeHTTP|Dispatch|Handle|runPipeline|execute)\s*\(/i.test(noComments);
      const hasAssertion =
        /\b(?:assert|expect|require|t\.Error|t\.Fatal|t\.Fail|!=|===)\b/.test(noComments);
      const usesRealStatefulHandler =
        hasAssertion && testBlockLinksRealChildHandler(noComments, narrowlyHandledTypes);
      if (invokesSetupAndDispatch && usesRealStatefulHandler) {
        hasRealStatefulConsumerTest = true;
      }
    }
  }
  return { hasRealStatefulConsumerTest, satisfied: hasRealStatefulConsumerTest };
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  const flaggedSources = [];
  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    if (NARROW_HANDLER_LIFECYCLE_RE.test(noComments) && !GENERIC_INTERFACE_PROVISION_RE.test(noComments)) {
      flaggedFiles.push(pf.path);
      flaggedSources.push(noComments);
    }
  }

  if (flaggedFiles.length === 0) return null;
  const narrowlyHandledTypes = extractNarrowlyHandledTypeNames(flaggedSources);
  const cov = evaluateSubcheckATests(testFiles, narrowlyHandledTypes);
  if (cov.satisfied) return null;

  return {
    trigger: 'lifecycle_consumer_vs_synthetic_double',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet: `- [lifecycle-and-provenance-audit:lifecycle_consumer_vs_synthetic_double] ${flaggedFiles.slice(0, 2).join(', ')} loops over child handlers/plugins and only provisions/initializes specific concrete types via a narrow type-switch or \`instanceof\` check, skipping arbitrary lifecycle-implementing handlers. Synthetic zero-dependency test doubles mask this gap while real stateful handlers fail on uninitialized state during dispatch. Provision any child implementing the generic lifecycle interface (once, guarding against double-provisioning) and add a test running standalone setup -> live dispatch with a real stateful handler.`,
  };
}

// ============================================================================
// Sub-check B: Explicit Refresh Misclassified as Implicit Lazy Load
// ============================================================================

const LAZY_CHECK_CALL_RE = /\b(?:_?check_lazy_load|checkLazyLoad|enforce_lazy_load|enforceLazyLoad|intercept_lazy_load)\s*\(/;
// Generic SQL-emission permission bits (such as `SQL_OK` or `NO_RAISE`) only indicate
// whether SQL may be emitted, NOT whether the caller explicitly requested `refresh`/`reload`.
const EXPLICIT_REFRESH_GUARD_RE =
  /(?:\bif\b[^\n]*\b(?:alternate_effective_path|is_explicit_refresh|isExplicitRefresh|explicit_refresh|explicitRefresh|from_refresh|fromRefresh|in_refresh|inRefresh|populate_existing|skip_lazy_check|allow_lazy|allowLazy)\b|(?:!|not\s+)(?:[A-Za-z0-9_.]*(?:is_explicit_refresh|isExplicitRefresh|explicit_refresh|explicitRefresh|from_refresh|fromRefresh|in_refresh|inRefresh|allow_lazy|allowLazy))\s*(?:&&|\band\b|:))/;

const SCALAR_LOADER_CONTEXT_RE =
  /\b(?:_?load_scalar\w*|loadScalar\w*|scalar_loader\w*|_?load_expired\w*|loadExpired\w*|refresh_scalar\w*)\b/;

function blockCoversScalarOrWholeRefresh(noComments) {
  const refreshCalls = [...noComments.matchAll(/\b(?:refresh|reload)\s*\(([^)]*)\)/gi)];
  if (refreshCalls.length === 0) return false;

  for (const m of refreshCalls) {
    const args = m[1] ?? '';
    const listMatch = /(?:(?:attribute_names|attrs|fields)\s*=\s*)?\[([^\]]*)\]/.exec(args);
    if (!listMatch) {
      // Whole-instance `refresh(obj)` refreshes scalar attributes directly.
      return true;
    }
    const attrNames = [...listMatch[1].matchAll(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g)].map((x) => x[1]);
    if (attrNames.length === 0) continue;
    for (const attr of attrNames) {
      const escaped = attr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const usedAsSizedCollection = new RegExp(
        `(?:\\blen\\s*\\(\\s*[A-Za-z_][\\w.]*\\.${escaped}\\s*\\)|\\.${escaped}\\.(?:append|extend|add|push)\\s*\\(|\\.${escaped}\\.length\\b)`,
      ).test(noComments);
      if (!usedAsSizedCollection) {
        return true;
      }
    }
  }
  return false;
}

function evaluateSubcheckBTests(testFiles, { hasScalarLoaderSite = false } = {}) {
  let hasPairedRefreshAndLazyTest = false;
  let hasPairedScalarRefreshTest = false;
  for (const tf of testFiles) {
    const source = tf.withContext ?? tf.added;
    const blocks = splitIntoTestBlocks(source, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: source }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const hasRefresh = /\b(?:refresh|reload)\s*\(/i.test(noComments);
      const hasLazyDenial =
        /\b(?:assertRaises|pytest\.raises|assert\.throws|toThrow|Policy\w*Error|denied)\b/i.test(noComments) &&
        /\b(?:lazy|implicit|expire\w*)\b/i.test(noComments);
      if (hasRefresh && hasLazyDenial) {
        hasPairedRefreshAndLazyTest = true;
        if (blockCoversScalarOrWholeRefresh(noComments)) {
          hasPairedScalarRefreshTest = true;
        }
      }
    }
  }
  const satisfied = hasScalarLoaderSite
    ? hasPairedRefreshAndLazyTest && hasPairedScalarRefreshTest
    : hasPairedRefreshAndLazyTest;
  return {
    hasPairedRefreshAndLazyTest,
    hasPairedScalarRefreshTest,
    hasScalarLoaderSite,
    satisfied,
  };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const flaggedFiles = [];
  let hasScalarLoaderSite = false;
  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    const lines = noComments.split(/\r?\n/);
    const headerHint = Array.isArray(pf.hunkHeaders) ? pf.hunkHeaders.join('\n') : '';
    let fileFlagged = false;
    for (let i = 0; i < lines.length; i++) {
      if (!LAZY_CHECK_CALL_RE.test(lines[i])) continue;
      if (/^\s*(?:export\s+)?(?:async\s+)?(?:def|function|func)\s+/.test(lines[i])) continue;
      const contextWindow = lines.slice(Math.max(0, i - 6), Math.min(lines.length, i + 3)).join('\n');
      if (!EXPLICIT_REFRESH_GUARD_RE.test(contextWindow)) {
        if (!fileFlagged) {
          flaggedFiles.push(pf.path);
          fileFlagged = true;
        }
        const enclosingWindow = lines.slice(Math.max(0, i - 45), i + 1).join('\n');
        if (
          SCALAR_LOADER_CONTEXT_RE.test(enclosingWindow) ||
          SCALAR_LOADER_CONTEXT_RE.test(headerHint) ||
          /(?:^|\/)(?:loading|state)\.(?:py|m?js|ts|go|rs)$/i.test(pf.path)
        ) {
          hasScalarLoaderSite = true;
        }
      }
    }
  }

  if (flaggedFiles.length === 0) return null;
  const cov = evaluateSubcheckBTests(testFiles, { hasScalarLoaderSite });
  if (cov.satisfied) return null;

  return {
    trigger: 'explicit_refresh_vs_implicit_lazy_load_pair',
    files: flaggedFiles.slice(0, 2),
    testCoverage: cov,
    bullet: `- [lifecycle-and-provenance-audit:explicit_refresh_vs_implicit_lazy_load_pair] ${flaggedFiles.slice(0, 2).join(', ')} calls a lazy-load policy check without an explicit-refresh allowance guard (generic SQL-emission permission bits do not distinguish caller-initiated refresh from implicit lazy loads), or tests only exercise collection refresh while leaving scalar/resident-expired attribute refresh uncovered. Scope an explicit-refresh allowance across both relationship and scalar attribute loaders, and add a single paired test block with a resident-then-expired related object comparing explicit \`refresh\`/\`reload\` (allowed) against implicit lazy access (denied) on equivalent expired state.`,
  };
}

// ============================================================================
// Sub-check C: Merged Explicit vs Derived Action Provenance & Nested Kind Overwrite
// ============================================================================

const MERGED_EXPLICIT_PROVENANCE_RE =
  /(?:([A-Za-z_][A-Za-z0-9_]*)\.(forceReplace|explicitReplace|explicitTargets|requestedActions)\s*=\s*append\s*\(\s*\1\.\2\b|this\.(forceReplace|explicitReplace|explicitTargets|requestedActions)\.(?:push|add)\s*\(|self\.(force_replace|explicit_replace|explicit_targets|requested_actions)\.(?:append|add)\s*\()/;

const TRIGGER_CONTEXT_RE = /(?:trigger|triggered|derived)/i;

const MEMBER_KIND_INIT_RE = /\bkind\s*:?=\s*[A-Za-z0-9_.:]*(?:MemberField|member_field|MEMBER_FIELD)\b/;
const ENV_ROOT_OVERWRITE_RE =
  /\b(?:envRooted|env_rooted|rootInEnv|root_in_env|isEnvRoot|is_env_root|ancestorInEnv)\b[\s\S]{0,160}\bkind\s*=\s*[A-Za-z0-9_.:]*(?:EnvField|env_field|ENV_FIELD|EnvMethod|env_method|ENV_METHOD)\b/;

function evaluateModeC1Tests(testFiles) {
  let hasPairedExplicitVsDerivedTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const mentionsExplicitAndUnchanged =
        /\b(?:explicit|forceReplace|force_replace|userRequest|user_request)\b/i.test(noComments) &&
        /\b(?:unchanged|same|noop|no_op|cancel|skipped)\b/i.test(noComments) &&
        /\b(?:trigger|triggered|derived)\b/i.test(noComments);
      const hasAssertion = /\b(?:assert|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|!=|===)\b/.test(noComments);
      if (mentionsExplicitAndUnchanged && hasAssertion) {
        hasPairedExplicitVsDerivedTest = true;
      }
    }
  }
  return { hasPairedExplicitVsDerivedTest, satisfied: hasPairedExplicitVsDerivedTest };
}

function evaluateModeC2Tests(testFiles) {
  let hasRootAndNestedKindPair = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const checksEnvKind = /\b(?:SymbolKindEnvField|env_field|ENV_FIELD)\b/.test(noComments);
      const checksMemberKind = /\b(?:SymbolKindMemberField|member_field|MEMBER_FIELD)\b/.test(noComments);
      const checksNestedPath = /["'][A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*["']/.test(noComments);
      if (checksEnvKind && checksMemberKind && checksNestedPath) {
        hasRootAndNestedKindPair = true;
      }
    }
  }
  return { hasRootAndNestedKindPair, satisfied: hasRootAndNestedKindPair };
}

function checkSubcheckC(prodFiles, testFiles, { cwd = null } = {}) {
  const mergedFiles = [];
  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    if (MERGED_EXPLICIT_PROVENANCE_RE.test(noComments) && TRIGGER_CONTEXT_RE.test(noComments)) {
      mergedFiles.push(pf.path);
    }
  }
  if (mergedFiles.length > 0) {
    const cov = evaluateModeC1Tests(testFiles);
    if (!cov.satisfied) {
      return {
        trigger: 'explicit_vs_derived_provenance_and_nested_kind_pair',
        mode: 'merged_provenance',
        files: mergedFiles.slice(0, 2),
        testCoverage: cov,
        bullet: `- [lifecycle-and-provenance-audit:explicit_vs_derived_provenance_and_nested_kind_pair] ${mergedFiles.slice(0, 2).join(', ')} mutates/appends trigger-derived candidates directly into the explicit-request slice/field, erasing provenance between user-requested actions and derived trigger actions. If a trigger resolves unchanged at apply time, cancellation can wrongly cancel an explicit user request. Keep explicit request targets separate from derived trigger targets, and add a paired test with identical unchanged-trigger input comparing without explicit request (no-op) vs with explicit request (executes replacement).`,
      };
    }
  }

  const overwriteFiles = [];
  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    const lines = noComments.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!MEMBER_KIND_INIT_RE.test(lines[i])) continue;
      const win = lines.slice(i, Math.min(lines.length, i + 18)).join('\n');
      if (ENV_ROOT_OVERWRITE_RE.test(win)) {
        overwriteFiles.push(pf.path);
        break;
      }
    }
  }
  if (overwriteFiles.length > 0) {
    const cov = evaluateModeC2Tests(testFiles);
    if (!cov.satisfied) {
      return {
        trigger: 'explicit_vs_derived_provenance_and_nested_kind_pair',
        mode: 'ancestor_kind_overwrite',
        files: overwriteFiles.slice(0, 2),
        testCoverage: cov,
        bullet: `- [lifecycle-and-provenance-audit:explicit_vs_derived_provenance_and_nested_kind_pair] ${overwriteFiles.slice(0, 2).join(', ')} classifies a member-access node as \`member_field\` and then overwrites its \`kind\` with \`env_field\`/\`env_method\` whenever its root/ancestor identifier is in the environment. Preserve \`member_field\`/\`member_method\` for nested member accesses while classifying the root identifier as \`env_field\`, and add a single probe asserting BOTH root (\`env_field\`) and 2-level nested member (\`a.b.c\` -> \`member_field\`) names and kinds side by side.`,
      };
    }
  }

  return null;
}

/**
 * Analyze workspace or explicit patch diff for narrow lifecycle consumer provisioning,
 * explicit-refresh vs implicit-lazy-load conflation, and merged explicit/derived provenance gaps.
 */
export function analyzeLifecycleAndProvenance({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = attachPatchContext(patchText, parseUnifiedPatch(patchText));
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceProdAndTestChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const findings = [];
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd });
  if (subB) findings.push(subB);
  const subC = checkSubcheckC(prod, tests, { cwd });
  if (subC) findings.push(subC);
  const bullets = findings.map((f) => f.bullet);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    bullets,
    primaryBullet: bullets[0] ?? '',
    auditBlock:
      bullets.length > 0
        ? [
            '[lifecycle-and-provenance-audit] Unverified lifecycle consumer provisioning or request/action provenance gap(s):',
            ...bullets,
            'Verify generic lifecycle interface provisioning and paired explicit-vs-implicit provenance coverage before approving.',
          ].join('\n')
        : '',
  };
}

export function formatLifecycleAndProvenanceAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createLifecycleAndProvenanceTracker() {
  let deliveries = 0;
  let clearedSinceLastDelivery = false;

  const observeCleanIfClear = (snapshot) => {
    if (deliveries === 1 && snapshot && !snapshot.triggered) {
      clearedSinceLastDelivery = true;
    }
  };

  const canDeliver = () => deliveries === 0 || (deliveries === 1 && clearedSinceLastDelivery);

  return {
    reset() {
      deliveries = 0;
      clearedSinceLastDelivery = false;
    },
    observeSnapshot(snapshot) {
      observeCleanIfClear(snapshot);
    },
    peekFirstGreenBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    peekRepairBullets(snapshot) {
      observeCleanIfClear(snapshot);
      if (!canDeliver() || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markRepairNoteDelivered() {
      deliveries += 1;
      clearedSinceLastDelivery = false;
    },
    getState() {
      return {
        greenNoteDelivered: deliveries > 0,
        deliveries,
        clearedSinceLastDelivery,
      };
    },
  };
}
