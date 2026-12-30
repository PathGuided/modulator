// Study 14: Post-Operation State & Resource Residual Cues (QuickJS-safe, zero LLM calls)
// Drops brittle ancestor-walk regex completely; focuses strictly on:
//   Arm A (`GENERAL_POST_OP_LENS`): fixed 2-sentence post-operation & negative-boundary prompt lens (0 static triggers)
//   Arm B (`detectPostOpResidualCues`): tightly-gated $0 diff + test precondition cues:
//     1. `[lifetime-quiescence-check]` — background workers/frameworks/contexts/timers/session-scoped pointer registries
//        created in prod diff without post-return quiescence or repeated flip cleanup tests.
//     2. `[no-effect-unset-control]` — spec requires absent/unconfigured/disabled/unset/rollback/no-op behavior,
//        prod diff edits session/connection/config/rollback/reconfigure entrypoints, and tests omit post-operation
//        no-effect checks on modified entrypoints or subproject/follow-up flush state.

export const GENERAL_POST_OP_LENS =
  'Post-operation & negative-boundary check: Before approving, verify (1) that any newly created background workers, contexts, timers, or session-scoped caches/pointers reach full quiescence and leave no stale state after the call returns or across repeated state flips, and (2) that unconfigured, unset, disabled, or rolled-back paths produce zero side effects (no lazy allocations, stale subproject options, or spurious follow-up writes) across every modified public entrypoint.';

const BACKGROUND_OR_SESSION_LIFETIME_PATTERNS = [
  { label: 'goroutine/worker spawn', re: /\b(?:go\s+func\s*\(|tokio::spawn\s*\(|ThreadPoolExecutor\s*\(|new\s+Worker\s*\()/ },
  { label: 'framework/recorder lifecycle', re: /\b(?:NewFramework|NewBroadcaster|NewRecorder|EventBroadcaster|StartInformers)\s*\(/ },
  { label: 'interval/timer lifecycle', re: /\b(?:setInterval|time\.NewTicker|NewTimer)\s*\(/ },
  { label: 'session/cache persistent pointer registry', re: /\b(?:CacheMemoryContext|TopMemoryContext|MemoryContextAlloc\s*\(\s*CacheMemoryContext|sessionPointerCache|static\s+[A-Za-z0-9_*]+\s+[a-zA-Z_][A-Za-z0-9_]*List\s*=)/ },
];

const QUIESCENCE_TEST_RE =
  /\b(?:NumGoroutine|goroutineCount|activeWorkers|activeTimers|getActiveHandles|recorder\.Stopped|EventBroadcaster\.Shutdown|isQuiescent|quiesce|deny.*allow.*deny|allow.*deny.*allow|assertNoLeaked|assertSessionClean|checkLeaked|leakedHandles)\b/i;

const NO_EFFECT_SPEC_RE =
  /\b(?:unconfigured|absent|disabled|unset|rollback|roll\s+back|no[- ]op|no[- ]effect|no\s+spurious\s+(?:sql|update|write)|without\s+(?:allocating|configuring|enabling)|leave\s+.*\s+unchanged|default\s+when\s+unset)\b/i;

const ENTRYPOINT_PROD_RE =
  /\b(?:after_execute|before_execute|on_execute|session\.info|Session|Connection|rollback|reconfigure|unset_option|set_option|subproject|__originalEntityData|flush|UnitOfWork|coredata)\b/;

const POST_OP_NO_EFFECT_TEST_RE =
  /\b(?:after_execute.*assert\s+.*not\s+in|execute\([^)]*\)[\s\S]{0,180}(?:is\s+None|not\s+in\s+session\.info|ledger\s+is\s+None)|subproject[\s\S]{0,160}(?:reconfigure|unset|default)|(?:queries|sqlLog|executedSql|statements)[\s\S]{0,140}(?:length|len|toHaveLength|==\s*0|not\s+toContain\s*\(\s*['"`]update)|noSpuriousUpdate|assertNoUpdateAfterRollback)\b/i;

function extractAddedLines(diffText) {
  return String(diffText || '')
    .split(/\r?\n/)
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n');
}

function extractProdLines(prodDiff) {
  const raw = String(prodDiff || '');
  if (/^\+/m.test(raw)) return extractAddedLines(raw);
  return raw;
}

export function detectLifetimeQuiescenceCue({ prodDiff = '', testDiff = '', filePath = '' } = {}) {
  const addedProd = extractProdLines(prodDiff);
  if (!addedProd.trim()) return { triggered: false, reasons: [], cueBlock: '' };

  const matchedKinds = [];
  for (const p of BACKGROUND_OR_SESSION_LIFETIME_PATTERNS) {
    if (p.re.test(addedProd)) matchedKinds.push(p.label);
  }
  if (matchedKinds.length === 0) return { triggered: false, reasons: [], cueBlock: '' };

  // If prod diff explicitly pairs the lifetime with a derived cancel + Wait/Shutdown/Reset or tests verify quiescence, suppress.
  const hasDerivedShutdown =
    (/\b(?:WithCancel|WithTimeout)\s*\(/.test(addedProd) && /\bdefer\s+cancel\s*\(\s*\)/.test(addedProd) && /\b(?:Shutdown|Wait|Close|Stop)\s*\(/.test(addedProd)) ||
    (/\bclearInterval\s*\(/.test(addedProd) && /\b(?:on\s*\(\s*['"`](?:close|abort)['"`]|finally\s*\{)/.test(addedProd));
  const testVerifiesQuiescence = QUIESCENCE_TEST_RE.test(String(testDiff || ''));

  if (hasDerivedShutdown && testVerifiesQuiescence) {
    return { triggered: false, reasons: [], cueBlock: '' };
  }
  if (testVerifiesQuiescence) {
    return { triggered: false, reasons: [], cueBlock: '' };
  }

  const cueBlock = [
    `[lifetime-quiescence-check]`,
    `- File: ${filePath || '(production diff)'}`,
    `- Prod diff introduces or modifies long-lived runtime state: ${matchedKinds.join(', ')}.`,
    `- Submitted tests verify immediate return output/status but do NOT verify post-operation quiescence (worker/goroutine/timer/recorder shutdown after call return, or clean state across repeated deny -> allow -> deny session transitions).`,
    `- Reviewer check: inspect whether background resources or session-scoped pointers outlive the operation or leak stale state on the next call, and request changes if teardown/quiescence is missing or unverified.`,
  ].join('\n');

  return { triggered: true, reasons: matchedKinds, cueBlock };
}

export function detectNoEffectUnsetCue({ spec = '', prodDiff = '', testDiff = '', filePath = '' } = {}) {
  const specText = String(spec || '');
  if (!NO_EFFECT_SPEC_RE.test(specText)) return { triggered: false, reasons: [], cueBlock: '' };

  const addedProd = extractProdLines(prodDiff);
  if (!ENTRYPOINT_PROD_RE.test(addedProd)) return { triggered: false, reasons: [], cueBlock: '' };

  const testText = String(testDiff || '');
  if (POST_OP_NO_EFFECT_TEST_RE.test(testText)) {
    return { triggered: false, reasons: [], cueBlock: '' };
  }

  // Require at least one concrete post-operation side-effect risk in prod diff (lazy init/alloc, option/subproject map, or snapshot restore)
  const risks = [];
  if (/\b(?:_ensure_|setdefault|session\.info\[|allocate|createLedger|initTracker)\b/.test(addedProd)) {
    risks.push('lazy state allocation on session/execution hook');
  }
  if (/\b(?:subproject|coredata|options\[|reconfigure|unset_option)\b/.test(addedProd)) {
    risks.push('option/reconfigure state propagation across root vs subproject');
  }
  if (/\b(?:__originalEntityData|rollback|Object\.assign|snapshot)\b/.test(addedProd)) {
    risks.push('rollback snapshot restoration vs follow-up flush/SQL side effects');
  }
  if (risks.length === 0) return { triggered: false, reasons: [], cueBlock: '' };

  const cueBlock = [
    `[no-effect-unset-control]`,
    `- File: ${filePath || '(production diff)'}`,
    `- Spec constrains absent/unconfigured/disabled/unset/rollback no-effect behavior, and prod diff touches: ${risks.join('; ')}.`,
    `- Submitted tests do NOT assert post-operation no-effect on all modified entrypoints (e.g., after SQL execution on an unconfigured session, in subprojects after reconfigure/unset, or verifying zero spurious follow-up SQL UPDATEs after rollback).`,
    `- Reviewer check: verify whether unconfigured, unset, or rolled-back paths allocate hidden state, retain stale subproject values, or trigger spurious follow-up writes, and request changes if so.`,
  ].join('\n');

  return { triggered: true, reasons: risks, cueBlock };
}

export function detectPostOpResidualCues({ spec = '', prodDiff = '', testDiff = '', filePath = '' } = {}) {
  const blocks = [];
  const fired = [];
  const lq = detectLifetimeQuiescenceCue({ prodDiff, testDiff, filePath });
  if (lq.triggered) {
    blocks.push(lq.cueBlock);
    fired.push('lifetime-quiescence-check');
  }
  const ne = detectNoEffectUnsetCue({ spec, prodDiff, testDiff, filePath });
  if (ne.triggered) {
    blocks.push(ne.cueBlock);
    fired.push('no-effect-unset-control');
  }
  return {
    triggered: blocks.length > 0,
    fired,
    cueBlock: blocks.join('\n\n'),
  };
}
