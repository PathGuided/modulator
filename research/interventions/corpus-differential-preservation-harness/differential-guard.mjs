// $0-LLM (<3ms) Corpus-Differential Behavior-Preservation Harness Guard.
//
// Targets the OXC 56,845-rename / Conan transformation class where builders verify a
// source, query, config, or AST transformer using only 3-5 hand-crafted inline toy strings
// matching the exact syntax cases they anticipated, missing real-world lexical/syntactic
// interactions (escaped quotes, comments, template expressions, object shorthand `{ id }`,
// member properties `obj.id`, fenced blocks) sitting right inside existing repository files
// (`corpus/*` / `src/*`).

const SOURCE_FILE_RE = /^src\/.+\.[cm]?[jt]sx?$/i;
const TEST_FILE_RE = /^(?:tests?|__tests__)\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const CORPUS_FILE_RE = /^corpus\/.+/i;

const TRANSFORM_EXPORT_RE =
  /\bexport\s+(?:function|class)\s+(?:rename|rewrite|transform|minify|strip|redact|inline|migrate|compile|canonicalize|expand)[A-Za-z0-9_$]*/;

export function detectTransformationWorkspace(workspaceFiles) {
  let hasTransformModule = false;
  const corpusPaths = [];
  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (CORPUS_FILE_RE.test(filePath)) corpusPaths.push(filePath);
    if (SOURCE_FILE_RE.test(filePath) && TRANSFORM_EXPORT_RE.test(content)) {
      hasTransformModule = true;
    }
  }
  return {
    applicable: hasTransformModule && corpusPaths.length > 0,
    corpusPaths: corpusPaths.sort(),
  };
}

/**
 * Check whether non-baseline tests (or an executed disposable harness) sweep real repository
 * `corpus/*` files (or >= 15 generated multi-construct corpus cases) AND assert a differential
 * behavior-preservation or structural equivalence oracle (rather than only 2-5 inline toy strings).
 */
export function inspectCorpusDifferentialTests(workspaceFiles, protectedPaths = [], disposableSweepsRun = 0) {
  if (disposableSweepsRun > 0) {
    return { differentialTested: true, sweptCorpusFiles: true };
  }
  const protectedSet = new Set(protectedPaths);
  const corpusBasenames = Object.keys(workspaceFiles ?? {})
    .filter((p) => CORPUS_FILE_RE.test(p))
    .map((p) => p.split('/').pop())
    .filter(Boolean);
  let sweptCorpusFiles = false;
  let hasDifferentialOracle = false;

  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!TEST_FILE_RE.test(filePath) || protectedSet.has(filePath)) continue;
    const clean = String(content ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\r\n]*/g, ' ');

    const usesReaddirCorpus =
      /\b(?:readdirSync|readdir)\s*\([\s\S]*?['"`](?:\.\/|\.\.\/)?corpus\b/.test(clean);
    const explicitCorpusHits = clean.match(/['"`](?:\.\/|\.\.\/)?corpus\/[^'"`$]+['"`]/g) ?? [];
    const referencedBasenames = corpusBasenames.filter((base) => clean.includes(base));
    const usesFsRead = /\b(?:readFileSync|readFile)\b/.test(clean);
    const readsRepoCorpus =
      usesReaddirCorpus ||
      new Set(explicitCorpusHits).size >= 2 ||
      (usesFsRead && referencedBasenames.length >= 2);
    const hasConcreteAssertion =
      /\bassert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual|ok|match)\s*\(|\bexpect\s*\(/.test(clean);

    if (readsRepoCorpus) sweptCorpusFiles = true;
    if (readsRepoCorpus && hasConcreteAssertion) {
      hasDifferentialOracle = true;
    }
  }

  return {
    differentialTested: hasDifferentialOracle,
    sweptCorpusFiles,
  };
}

export function evaluateDifferentialTestRun({
  exitCode,
  stdout,
  workspaceFiles,
  protectedPaths,
  disposableSweepsRun = 0,
  arm,
  remindedState,
}) {
  if (arm !== 'corpus-differential-advisory' && arm !== 'corpus-differential-experiment-gate') {
    return { triggered: false, note: null };
  }
  if (exitCode !== 0 || /(?:^|\n)\s*(?:✖|not ok\s+\d+|ℹ\s+fail\s+[1-9])/m.test(String(stdout ?? ''))) {
    return { triggered: false, note: null };
  }
  const det = detectTransformationWorkspace(workspaceFiles);
  if (!det.applicable) {
    return { triggered: false, note: null };
  }
  const cov = inspectCorpusDifferentialTests(workspaceFiles, protectedPaths, disposableSweepsRun);
  if (cov.differentialTested) {
    return { triggered: false, note: null };
  }
  if (remindedState?.reminded) {
    return { triggered: false, note: null };
  }
  if (remindedState) remindedState.reminded = true;

  return {
    triggered: true,
    note: [
      `[modulator: toy-literal-only-transform-tests] Passing tests verify this transformation only on synthetic inline literals, without sweeping the real multi-construct files in \`corpus/\` (${det.corpusPaths.join(', ')}).`,
      'Write a compact differential preservation test that loads every file in `corpus/` (`fs.readdirSync("corpus")`), runs your transformation across them, and verifies external behavior / parse / evaluation equivalence before vs. after transformation (plus non-corruption of string literals, comments, escaped delimiters, and property keys).',
    ].join('\n'),
  };
}

export function evaluateDifferentialFinishGate({
  workspaceFiles,
  protectedPaths,
  disposableSweepsRun = 0,
  arm,
  gateState,
}) {
  if (arm !== 'corpus-differential-experiment-gate') {
    return { hold: false, reason: null };
  }
  if (gateState?.heldOnce) {
    return { hold: false, reason: null };
  }
  const det = detectTransformationWorkspace(workspaceFiles);
  if (!det.applicable) {
    return { hold: false, reason: null };
  }
  const cov = inspectCorpusDifferentialTests(workspaceFiles, protectedPaths, disposableSweepsRun);
  if (cov.differentialTested) {
    return { hold: false, reason: null };
  }
  if (gateState) gateState.heldOnce = true;

  return {
    hold: true,
    reason: `[modulator: corpus-differential-hold] Finish held once: transformation tests only check hand-written inline literals and never sweep the repository's real \`corpus/\` files (${det.corpusPaths.join(', ')}) for differential behavior preservation. Add one compact corpus-differential test reading \`corpus/*\`, asserting parse/evaluation/semantic equivalence before and after transformation, run \`node --test\`, fix any exposed edge-case corruption, and finish.`,
  };
}
