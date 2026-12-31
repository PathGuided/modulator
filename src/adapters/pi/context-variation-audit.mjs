// Language-agnostic $0-LLM Context-Variation & Binding-Mode Falsification Audit
// (`context-variation-falsification`).
//
// Grounded in Jackson Microbenchmark 002 & 003 (`3 -> 3`, outer prefix lost in `o_geo_lat -> geo_lat`,
// `emp_h_lat -> h_lat`, `s_from_t_tax_id -> t_tax_id` while non-final `a_b_value` and `emp_w_mail` passed)
// and validated across 6 languages in Wave 4A Study 9 (`PR #968`):
// 1. Tight contextual diff trigger (`0` false triggers on flat utilities): activates ONLY when
//    modified production hunks touch hierarchical prefix, namespace, scope, unwrapping, or
//    transform-chaining/plan-caching code.
// 2. Single-scenario executable-body linkage: trims each test block to its executable method/callback
//    body (excluding trailing helper class/record declarations placed below a test method) and requires
//    ONE single test scenario to exercise >= 2 distinct outer prefixes on the same nested tail with
//    instance reuse inside that same test body.
// 3. Operation-scoped early/static binding variation: when modified production code touches pre-bound
//    or cached property writers / static-vs-dynamic handler lookup, requires that same two-parent test
//    body to exercise early/static binding on the asserted outer prefixes (not borrowed from another
//    test or from unused fixture declarations above or below the test).
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';

const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt)$/i;
const HIERARCHICAL_CONTEXT_TERM_RE =
  /\b(?:NameTransformer|chainedTransformer|JsonUnwrapped|parentPrefix|outerPrefix|activePrefix|prefixStack|scopeStack|currentNs|contextStack|planCache|compiledCache|nameTransformer|_nameTransformer|_boundSerializer|boundSerializer)\b/i;
const HIERARCHICAL_UNWRAPPING_TYPE_RE = /\bUnwrapping[A-Z]\w*/;
const HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE =
  /\b(?:prefix|namespace)\b[\s\S]{0,240}\b(?:Serializer|Encoder|Mapper|Flattener|Compiler|Writer|Emitter|parent|child|outer|inner|nested|chained|inherit|recursive|delegate|unwrapp?\w*)\b|\b(?:Serializer|Encoder|Mapper|Flattener|Compiler|Writer|Emitter)\b[\s\S]{0,240}\b(?:prefix|namespace)\b/i;

const UPDATE_REPLAY_DIFF_RE =
  /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate)\b/i;

const EARLY_OR_CACHED_BINDING_DIFF_RE =
  /\b(?:Unwrapping\w*Writer|_serializer\b|_boundSerializer\b|boundSerializer\b|_findAndAddDynamic|findValueSerializer|USE_STATIC_TYPING|staticTyping|StaticTyping|planCache|compiledCache|cachedSerializer|staticSerializer|createContextual)\b|\b(?:Bean)?PropertyWriter\b[\s\S]{0,200}\brename\s*\(/;

const STATIC_BINDING_MODE_IN_BODY_RE =
  /\b(?:Typing\.STATIC|staticTyping\s*:\s*true|static_typing\s*[:=]\s*[Tt]rue|StaticTyping\s*:\s*true|sealed\s*:\s*true|Sealed\s*:\s*true|frozen\s*:\s*true|frozen\s*=\s*True|prebound\s*:\s*true|earlyBind\s*:\s*true|Object\.freeze\s*\(|compileSchema|precompile)\b|\bas\s+const\b/;

function hasStaticBindingMode(body) {
  // Keep quoted output keys for prefix detection, but never treat them as configuration.
  const code = body.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  return (
    STATIC_BINDING_MODE_IN_BODY_RE.test(code) ||
    /\b(?:enable|with)\s*\([^();]*\bUSE_STATIC_TYPING\b/.test(code) ||
    /\bconfigure\s*\(\s*[\w.]*\bUSE_STATIC_TYPING\s*,\s*true\s*\)/.test(code)
  );
}

const NON_PREFIX_OUTERS = new Set(['http', 'https', 'node', 'file', 'test']);

function addedSource(diff) {
  return String(diff ?? '')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('+') && !line.startsWith('+++ '))
    .map((line) => line.slice(1))
    .join('\n');
}

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectChangedProdDiffAndTests(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodDiff: '', changedTests: [] };
  let prodDiff = '';
  const changedTests = [];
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

    const prodPaths = [];
    for (const rel of [...candidatePaths].sort()) {
      const abs = join(cwd, rel);
      if (!existsSync(abs)) continue;
      if (isBaselineTestFilePath(rel)) {
        const text = readAuditSource(cwd, rel);
        if (text) changedTests.push({ path: rel, text });
      } else if (CODE_EXT_RE.test(rel)) {
        prodPaths.push(rel);
      }
    }

    if (prodPaths.length > 0) {
      const trackedPaths = prodPaths.filter((p) => !untrackedSet.has(p));
      const trackedDiff =
        trackedPaths.length > 0
          ? execFileSync(
              'git',
              ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--', ...trackedPaths],
              {
                cwd,
                encoding: 'utf8',
                timeout: 1500,
                maxBuffer: 4 * 1024 * 1024,
                stdio: ['ignore', 'pipe', 'ignore'],
                windowsHide: true,
              },
            )
          : '';
      const untrackedText = prodPaths
        .filter((p) => untrackedSet.has(p))
        .map((p) => readAuditSource(cwd, p) ?? '')
        .join('\n');
      prodDiff = [addedSource(trackedDiff), untrackedText].join('\n');
    }
  } catch {
    return { prodDiff: '', changedTests: [] };
  }
  return { prodDiff, changedTests };
}

function isHierarchicalContextDiff(prodDiff) {
  if (!prodDiff || !prodDiff.trim()) return false;
  return (
    HIERARCHICAL_CONTEXT_TERM_RE.test(prodDiff) ||
    HIERARCHICAL_UNWRAPPING_TYPE_RE.test(prodDiff) ||
    HIERARCHICAL_PREFIX_PLUS_PROPAGATION_RE.test(prodDiff)
  );
}

/**
 * Trim a `splitIntoTestBlocks` slice to ONLY the executable body of the test method or callback,
 * stopping at its closing `}` so trailing unused helper/fixture class declarations placed below a
 * Java/Kotlin/C#/Go/Rust test method are never mistaken for executed test code.
 */
export function extractExecutableTestBody(rawBlockBody, filePath = '') {
  const src = String(rawBlockBody ?? '');
  if (!src.trim() || /\.py$/i.test(filePath) || /^\s*(?:async\s+)?def\s+test_/m.test(src)) {
    return src;
  }

  let parenDepth = 0;
  let braceDepth = 0;
  let bodyStart = -1;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    // Skip line comments
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    // Skip block comments
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    // Skip string / char / template literals
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (bodyStart === -1) {
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === '{') {
        // In JS/TS `test('name', () => { ... })`, the callback `{` sits at `parenDepth === 1` after `=>` or `function`.
        // In Java/Kotlin/C#/Go/Rust `@Test void foo() { ... }`, the method `{` sits at `parenDepth === 0`
        // (while `@Test(expected = Foo.class)` or annotation array `{...}` sits at `parenDepth >= 1` without `=>`/`function`).
        const before = src.slice(Math.max(0, i - 48), i);
        const isJsCallbackOpen = parenDepth >= 1 && /(?:=>|function\s*\([^)]*\))\s*$/.test(before);
        if (parenDepth === 0 || isJsCallbackOpen) {
          bodyStart = i + 1;
          braceDepth = 1;
        }
      }
    } else {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') {
        braceDepth -= 1;
        if (braceDepth === 0) {
          return src.slice(bodyStart, i);
        }
      }
    }
    i += 1;
  }

  return bodyStart !== -1 ? src.slice(bodyStart) : src;
}

const INSTANCE_CTOR_PATTERNS = [
  // JS / TS: `const enc = new RecordEncoder(...)` or `let mapper = createMapper(...)`
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:new\s+[A-Z]\w*|create[A-Z]\w*)\s*\(/g,
  // Java / Kotlin / C#: `ObjectMapper mapper = new ObjectMapper(...)` or `val mapper = ObjectMapper()`
  /\b(?:final\s+|val\s+|var\s+)?(?:[A-Z][\w<>]*\s+)?([a-z_]\w*)\s*=\s*(?:new\s+[A-Z][\w<>]*|[A-Z]\w*(?:\.(?:builder|shared|create)\w*)?\s*\()/g,
  // Python: `encoder = RecordEncoder(...)`
  /^[ \t]*([a-z_]\w*)\s*=\s*[A-Z]\w*\s*\(/gm,
  // Go: `enc := NewEncoder(...)` or `enc := &Encoder{...}`
  /\b([a-z_]\w*)\s*:=\s*(?:&?[A-Z]\w*\s*\{|(?:\w+\.)?New[A-Z]\w*\s*\()/g,
  // Rust: `let mut enc = Encoder::new(...)`
  /\blet\s+(?:mut\s+)?([a-z_]\w*)\s*=\s*[A-Z][\w:]*::(?:new|default|with_\w+|builder)\s*\(/g,
];

const INVOKE_METHODS_PATTERN =
  '(?:serialize|writeValueAsString|writeValue|readerForUpdating|readValue|updateValue|encode|dumps?|flatten|compile|render|write|project|map|transform|process)';

function blockHasInstanceReuse(body) {
  if (!body) return false;
  const candidateVars = new Set(['mapper', 'MAPPER', 'objectMapper', 'serializer', 'encoder', 'flattener', 'compiler']);
  for (const re of INSTANCE_CTOR_PATTERNS) {
    for (const m of body.matchAll(re)) {
      if (m[1]) candidateVars.add(m[1]);
    }
  }
  for (const varName of candidateVars) {
    const callRe = new RegExp(`\\b${escapeRegExp(varName)}\\.${INVOKE_METHODS_PATTERN}(?:::<[^>]+>)?\\s*\\(`, 'gi');
    const matches = body.match(callRe);
    if (matches && matches.length >= 2) return true;
  }
  return false;
}

/**
 * Index early-bound symbols across languages AND Java/Kotlin `@JsonUnwrapped` outer-parent prefix bindings
 * (`Parent --(prefix)--> Branch --> Leaf` where `Branch` or `Leaf` is `final` / `record` / `Typing.STATIC`).
 */
function inspectFileEarlyBoundDeclarations(fileText) {
  const earlyBoundTypes = new Set();
  const nonUnwrapEarlySymbols = new Set();

  for (const m of fileText.matchAll(/\b(?:final\s+(?:static\s+)?class|(?:static\s+)?final\s+class|record)\s+([A-Z]\w*)\b/g)) {
    earlyBoundTypes.add(m[1]);
  }
  for (const m of fileText.matchAll(/@JsonSerialize\s*\([^)]*Typing\.STATIC[^)]*\)[\s\S]{0,120}?\bclass\s+([A-Z]\w*)\b/g)) {
    earlyBoundTypes.add(m[1]);
  }

  // Non-`@JsonUnwrapped` cross-language immutable/early-bound value declarations (Kotlin `data class`,
  // JS/TS `Object.freeze` / `sealed: true`, Python `@dataclass(frozen=True)` / `NamedTuple`, Go `Sealed: true`, Rust `#[derive(Serialize)] struct`)
  const crossLangPatterns = [
    /\b(?:data\s+class|sealed\s+class)\s+([A-Z][A-Za-z0-9_]*)\b/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:Object\.freeze\s*\(|(?:define\w*|create\w*|compile\w*)?\s*\(\s*\{[^;]{0,320}\b(?:sealed|frozen|staticTyping|earlyBind|prebound)\s*:\s*true|\{[^;]{0,320}\b(?:sealed|frozen|staticTyping|earlyBind|prebound)\s*:\s*true)/g,
    /@dataclass\s*\([^)]*frozen\s*=\s*True[^)]*\)\s*(?:\r?\n)+\s*class\s+([A-Z][A-Za-z0-9_]*)\b/g,
    /\bclass\s+([A-Z][A-Za-z0-9_]*)\s*\(\s*NamedTuple\s*\)/g,
    /\b(?:var|const)\s+([A-Za-z_][\w]*)\s*=\s*[A-Z]\w*\s*\{[^}]{0,240}\b(?:Sealed|StaticTyping|Frozen)\s*:\s*true/g,
    /#\[derive\([^\]]*Serialize[^\]]*\)\]\s*(?:pub\s+)?struct\s+([A-Z][A-Za-z0-9_]*)\b/g,
  ];
  for (const re of crossLangPatterns) {
    for (const m of String(fileText ?? '').matchAll(re)) {
      if (m[1]) nonUnwrapEarlySymbols.add(m[1]);
    }
  }

  const unwrapEdges = new Map();
  let hasAnyJsonUnwrapped = false;
  const typeHeaderRe = /\b(?:class|record)\s+([A-Z]\w*)\b[^{]*\{/g;
  for (const type of fileText.matchAll(typeHeaderRe)) {
    const start = type.index + type[0].length;
    let depth = 1;
    let members = '';
    for (let i = start; i < fileText.length && depth > 0; i += 1) {
      const ch = fileText[i];
      if (depth === 1) members += ch;
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
    }
    const declaration = `${type[0]}\n${members}`;
    const edges = [];
    for (const [, options, child] of declaration.matchAll(
      /@JsonUnwrapped(?:\s*\(([^)]*)\))?(?:\s*@[A-Za-z_]\w*(?:\s*\([^)]*\))?)*\s+(?:public\s+|private\s+|protected\s+|final\s+)*([A-Z]\w*)\s+[A-Za-z_]\w*/g,
    )) {
      hasAnyJsonUnwrapped = true;
      const prefix = /\bprefix\s*=\s*"([^"]+)"/.exec(options ?? '')?.[1];
      edges.push({ child, prefix });
    }
    unwrapEdges.set(type[1], edges);
  }

  const earlyBoundParents = [];
  for (const [parent, branches] of unwrapEdges) {
    for (const { child: branch, prefix } of branches) {
      const leaves = unwrapEdges.get(branch) ?? [];
      if (prefix && leaves.some(({ child }) => earlyBoundTypes.has(branch) || earlyBoundTypes.has(child))) {
        earlyBoundParents.push({ parent, prefix: prefix.toLowerCase() });
      }
    }
  }

  // Only allow direct `record`/`final class` symbol matching when the file does NOT use `@JsonUnwrapped`
  // (when `@JsonUnwrapped` is present, `earlyBoundParents` strictly verifies 2-level prefix alignment!).
  if (!hasAnyJsonUnwrapped) {
    for (const t of earlyBoundTypes) nonUnwrapEarlySymbols.add(t);
  }

  return { earlyBoundParents, nonUnwrapEarlySymbols };
}

export function analyzeTestContextDiversity({ testFiles = [], prodDiff = '' } = {}) {
  const allBlocks = [];
  const allExplicitPrefixes = new Set();
  let hasTwoParentsSameLeaf = false;
  let hasTwoParentsWithReuse = false;
  let hasTwoLevelMultiParentBlock = false;
  let hasTwoLevelMultiParentWithReuse = false;
  let hasNestedEarlyBindingVariation = false;
  let hasReusedInstance = false;
  let hasReadUpdateWrite = false;

  for (const tf of testFiles) {
    const filePath = tf?.path ?? '';
    const fileText = String(tf?.text ?? '');
    const rawBlocks = splitIntoTestBlocks(fileText, filePath);
    const effectiveBlocks =
      rawBlocks.length > 0
        ? rawBlocks.map((b) => ({ name: b.name, body: extractExecutableTestBody(b.body, filePath) }))
        : [{ name: '<file>', body: fileText }];
    allBlocks.push(...effectiveBlocks);

    const filePrefixes = new Set();
    for (const m of fileText.matchAll(/\b(?:prefix|outerPrefix|outer_prefix|namespace|ns)\s*[:=]\s*["'`]([A-Za-z0-9_.:/-]+)["'`]/g)) {
      filePrefixes.add(m[1]);
      allExplicitPrefixes.add(m[1]);
    }

    const { earlyBoundParents, nonUnwrapEarlySymbols } = inspectFileEarlyBoundDeclarations(fileText);

    for (const blk of effectiveBlocks) {
      const body = String(blk?.body ?? '');
      if (!body.trim()) continue;

      const blockReuse = blockHasInstanceReuse(body);
      if (blockReuse) hasReusedInstance = true;

      if (
        /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate|roundTrip)\b/i.test(body) &&
        /\b(?:writeValueAsString|writeValue|serialize|write|encode|dumps?)\b/i.test(body)
      ) {
        hasReadUpdateWrite = true;
      }

      const nestedPrefixPairs = [];
      let blockHasTwoParents = false;

      // 1. Within-body 3+-segment prefixed keys (quoted, backslash-escaped JSON `\"o_geo_lat\"`,
      //    or unquoted JS/TS object-literal `{ o_geo_lat: 1 }`) sharing a 2+-segment inner tail
      //    or >=3-char leaf tail across >= 2 distinct outer prefixes inside THIS SINGLE TEST BODY.
      const outerByTail = new Map();
      const recordThreeSegKey = (outerRaw, sep, tailRaw) => {
        const outerBase = outerRaw.toLowerCase();
        if (NON_PREFIX_OUTERS.has(outerBase)) return;
        const outerWithSep = `${outerBase}${sep}`;
        const tail = tailRaw.toLowerCase();
        const segs = tail.split(sep).filter(Boolean);
        if (segs.length < 2) return;
        const leafTail = segs[segs.length - 1];
        for (const key of [tail, ...(leafTail.length >= 3 ? [`leaf:${leafTail}`] : [])]) {
          if (!outerByTail.has(key)) outerByTail.set(key, new Set());
          outerByTail.get(key).add(outerWithSep);
        }
      };

      for (const m of body.matchAll(/\\?["'`]([a-z][a-z0-9]*)([_.:/-])([a-z][a-z0-9]*\2[a-z0-9_.:/-]+)\\?["'`]/gi)) {
        recordThreeSegKey(m[1], m[2], m[3]);
      }
      for (const m of body.matchAll(/(?:[{,]\s*)([a-z][a-z0-9]*)_([a-z][a-z0-9]*_[a-z0-9_]+)\s*:/gi)) {
        recordThreeSegKey(m[1], '_', m[2]);
      }

      for (const outers of outerByTail.values()) {
        if (outers.size >= 2) {
          blockHasTwoParents = true;
          nestedPrefixPairs.push(outers);
        }
      }

      // 2. Within-body explicit declared prefixes attaching to the exact same suffix in ONE test body
      if (filePrefixes.size >= 2 && (!blockHasTwoParents || nestedPrefixPairs.length === 0)) {
        const suffixesToPrefixes = new Map();
        for (const pfx of filePrefixes) {
          const escPfx = escapeRegExp(pfx);
          const quotedRe = new RegExp(`\\\\?["'\`]${escPfx}([A-Za-z0-9_.:/-]+)\\\\?["'\`]`, 'g');
          for (const m of body.matchAll(quotedRe)) {
            const suffix = m[1];
            if (!suffixesToPrefixes.has(suffix)) suffixesToPrefixes.set(suffix, new Set());
            suffixesToPrefixes.get(suffix).add(pfx);
          }
          const objKeyRe = new RegExp(`(?:[{,]\\s*)${escPfx}([A-Za-z0-9_]+)\\s*:`, 'g');
          for (const m of body.matchAll(objKeyRe)) {
            const suffix = m[1];
            if (!suffixesToPrefixes.has(suffix)) suffixesToPrefixes.set(suffix, new Set());
            suffixesToPrefixes.get(suffix).add(pfx);
          }
        }
        for (const [suffix, pfxSet] of suffixesToPrefixes.entries()) {
          if (pfxSet.size >= 2) {
            blockHasTwoParents = true;
            const suffixHasInnerPrefix =
              [...filePrefixes].some((inner) => !pfxSet.has(inner) && suffix.startsWith(inner) && suffix.length > inner.length) ||
              /^[A-Za-z0-9]+[_.:/-][A-Za-z0-9]+/.test(suffix);
            if (suffixHasInnerPrefix) {
              nestedPrefixPairs.push(new Set([...pfxSet].map((p) => p.toLowerCase())));
            }
          }
        }
      }

      if (blockHasTwoParents) {
        hasTwoParentsSameLeaf = true;
        if (blockReuse) hasTwoParentsWithReuse = true;
      }

      if (nestedPrefixPairs.length > 0) {
        hasTwoLevelMultiParentBlock = true;
        if (blockReuse) hasTwoLevelMultiParentWithReuse = true;

        // Early-binding evidence MUST come from THIS executable test body on the asserted outer prefixes!
        const usedEarlyPrefixes = new Set(
          earlyBoundParents
            .filter(({ parent }) => new RegExp(`\\bnew\\s+${escapeRegExp(parent)}\\b|\\b${escapeRegExp(parent)}\\s*[(.]`).test(body))
            .map(({ prefix }) => prefix),
        );
        const matchesEarlyUnwrapPrefixes = nestedPrefixPairs.some(
          (pair) => [...pair].filter((prefix) => usedEarlyPrefixes.has(prefix)).length >= 2,
        );
        const usesCrossLangEarlySymbol = [...nonUnwrapEarlySymbols].some((sym) =>
          new RegExp(`(?<!\\b(?:class|record|struct)\\s+)\\b${escapeRegExp(sym)}\\b`).test(body),
        );
        const usesRustConcretePlusDyn =
          /\bBox\s*<\s*dyn\b|&\s*dyn\b/.test(body) &&
          /\b(?:serialize|encode|flatten|write|compile|render|map)\s*::<[A-Z]\w*>/i.test(body);

        const bodyExercisesEarlyBinding =
          hasStaticBindingMode(body) ||
          matchesEarlyUnwrapPrefixes ||
          usesCrossLangEarlySymbol ||
          usesRustConcretePlusDyn;

        if (blockReuse && bodyExercisesEarlyBinding) {
          hasNestedEarlyBindingVariation = true;
        }
      }
    }
  }

  if (!hasReadUpdateWrite) {
    const joined = testFiles.map((f) => String(f?.text ?? '')).join('\n');
    if (
      /\b(?:readerForUpdating|updateValue|readAndUpdate|applyPatch|replayChanges|deserializeAndUpdate|mergeUpdate)\b/i.test(joined) &&
      /\b(?:writeValueAsString|writeValue|serialize|write|encode|dumps?)\b/i.test(joined)
    ) {
      hasReadUpdateWrite = true;
    }
  }

  const needsReadUpdateWrite = UPDATE_REPLAY_DIFF_RE.test(prodDiff);
  const needsNestedBindingVariation = EARLY_OR_CACHED_BINDING_DIFF_RE.test(prodDiff);

  return {
    blockCount: allBlocks.length,
    hasTwoParentsSameLeaf,
    hasTwoParentsWithReuse,
    hasTwoLevelMultiParentBlock,
    hasTwoLevelMultiParentWithReuse,
    hasReusedInstance,
    needsReadUpdateWrite,
    hasReadUpdateWrite,
    needsNestedBindingVariation,
    hasNestedEarlyBindingVariation,
    explicitPrefixCount: allExplicitPrefixes.size,
  };
}

export function analyzeContextVariationFalsification({
  cwd = null,
  baseRef = 'HEAD',
  prodDiffOverride = null,
  testFilesOverride = null,
} = {}) {
  const empty = {
    triggered: false,
    reason: 'flat_or_non_contextual_diff',
    diversity: null,
    bullets: [],
  };
  const { prodDiff, changedTests } =
    prodDiffOverride !== null && testFilesOverride !== null
      ? {
          prodDiff: /^(?:diff --git |@@ |[+-])/m.test(prodDiffOverride)
            ? addedSource(prodDiffOverride)
            : prodDiffOverride,
          changedTests: testFilesOverride,
        }
      : collectChangedProdDiffAndTests(cwd, baseRef);

  if (!isHierarchicalContextDiff(prodDiff)) return empty;
  if (!Array.isArray(changedTests) || changedTests.length === 0) {
    return { ...empty, reason: 'no_changed_tests_yet' };
  }

  const diversity = analyzeTestContextDiversity({ testFiles: changedTests, prodDiff });
  const missing = [];
  if (diversity.needsNestedBindingVariation) {
    if (!diversity.hasTwoLevelMultiParentBlock) {
      missing.push(
        'exercising the same 2-level nested path (`outer -> branch -> leaf`) under two different outer parents/prefixes in a single test scenario (holding the nested data fixed and asserting both composed `outer_inner_leaf` keys)',
      );
    }
    if (!diversity.hasTwoLevelMultiParentWithReuse) {
      missing.push(
        'reusing one serializer/mapper/encoder instance across those two 2-level outer contexts in the same test scenario',
      );
    }
    if (!diversity.hasNestedEarlyBindingVariation) {
      missing.push(
        'crossing that 2-level two-parent test with an early/statically-bound leaf (`final class`, `record`, `data class`, `sealed: true`, `Object.freeze`, `USE_STATIC_TYPING` / `staticTyping: true`, or `@dataclass(frozen=True)`) alongside a dynamic/mutable leaf so pre-bound inner handlers cannot drop the outer prefix',
      );
    }
  } else {
    if (!diversity.hasTwoParentsSameLeaf) {
      missing.push(
        'reusing the same leaf/nested type under two different outer parents/prefixes in a single test scenario (holding the leaf input fixed and asserting the exact outer-key change)',
      );
    }
    if (!diversity.hasTwoParentsWithReuse) {
      missing.push(
        'exercising both a fresh and a reused serializer/mapper/compiler instance across those two outer contexts in the same test',
      );
    }
  }
  if (diversity.needsReadUpdateWrite && !diversity.hasReadUpdateWrite) {
    missing.push('comparing direct serialization/execution against read -> update -> write replay');
  }

  if (missing.length === 0) {
    return {
      triggered: false,
      reason: 'context_variation_covered',
      diversity,
      bullets: [],
    };
  }

  return {
    triggered: true,
    reason:
      diversity.needsNestedBindingVariation && !diversity.hasNestedEarlyBindingVariation
        ? 'nested_binding_mode_myopia'
        : 'single_context_myopia',
    diversity,
    bullets: [
      `- Context-variation falsification gap: current nested/prefix tests leave outer-context composition under-verified across execution paths (missing: ${missing.join('; ')}).`,
    ],
  };
}

export function createContextVariationTracker() {
  let firstGreenNotesDelivered = 0;
  let lastDecision = null;

  function reset() {
    firstGreenNotesDelivered = 0;
    lastDecision = null;
  }

  function peekFirstGreenBullets(analysis) {
    if (analysis) {
      lastDecision = {
        triggered: Boolean(analysis.triggered),
        reason: analysis.reason ?? null,
        needsNestedBindingVariation: Boolean(analysis.diversity?.needsNestedBindingVariation),
        hasTwoLevelMultiParentBlock: Boolean(analysis.diversity?.hasTwoLevelMultiParentBlock),
        hasTwoLevelMultiParentWithReuse: Boolean(analysis.diversity?.hasTwoLevelMultiParentWithReuse),
        hasNestedEarlyBindingVariation: Boolean(analysis.diversity?.hasNestedEarlyBindingVariation),
      };
    }
    if (firstGreenNotesDelivered >= 1 || !analysis?.triggered) return [];
    return analysis.bullets.slice(0, 1);
  }

  function markFirstGreenNoteDelivered() {
    firstGreenNotesDelivered += 1;
  }

  function maybeBuildFirstGreenNote(analysis) {
    const bullets = peekFirstGreenBullets(analysis);
    if (bullets.length === 0) return null;
    markFirstGreenNoteDelivered();
    return [
      '[context-variation-falsification] Verify outer-context propagation beyond a single static nesting shape:',
      ...bullets,
    ].join('\n');
  }

  function getState() {
    return { firstGreenNotesDelivered, lastDecision };
  }

  return {
    reset,
    peekFirstGreenBullets,
    markFirstGreenNoteDelivered,
    maybeBuildFirstGreenNote,
    getState,
  };
}

export function formatContextVariationAuditBlock(analysis) {
  if (!analysis?.triggered) return '';
  return [
    'Hierarchical context / prefix-chaining falsification warning: a passing 2-level nested test on non-final classes or separate 1-level tests can still drop outer prefixes when an inner handler/serializer is bound early (`final` class, `record`, `sealed: true`, static typing, or cached property writer) or replayed through read->update->write.',
    ...analysis.bullets,
  ].join('\n');
}
