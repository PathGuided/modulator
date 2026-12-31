// Study 24: Repair-Boundary Purity & Structured CLI Stdout Contract Audit
// Standalone, QuickJS-safe, zero LLM calls, 100% task-agnostic & benchmark-blind.
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory + $0 reviewer block
// (0 mandatory builder finish-refusal holds).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|test-data)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs|exs?)$|\.test$/i;

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '', raw }];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = header[2];
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      raw: chunk,
    });
  }
  return files;
}

/**
 * Strip comments and optionally strings (Rust-lifetime-safe when `isRust: true`).
 */
export function stripCommentsAndStrings(code, { stripStrings = true, isRust = false } = {}) {
  const src = String(code || '');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '#' && next !== '[') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (isRust && ch === "'" && /[A-Za-z_]/.test(next || '')) {
      let k = i + 1;
      while (k < n && /[A-Za-z0-9_]/.test(src[k])) k += 1;
      if (src[k] !== "'") {
        out += src.slice(i, k);
        i = k;
        continue;
      }
    }
    if ((ch === '"' || ch === "'") && src[i + 1] === ch && src[i + 2] === ch) {
      const q = ch;
      let lit = src.slice(i, i + 3);
      i += 3;
      while (i < n && !(src[i] === q && src[i + 1] === q && src[i + 2] === q)) {
        lit += src[i];
        i += 1;
      }
      lit += src.slice(i, i + 3);
      i += 3;
      out += stripStrings ? lit.replace(/[^\n]/g, ' ') : lit;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      let lit = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n) {
        lit += src[i];
        i += 1;
      }
      out += stripStrings ? ' "" ' : lit;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function loadSourceIfDisk(pf, cwd) {
  if (cwd) {
    const abs = join(cwd, pf.path);
    if (existsSync(abs)) {
      try {
        return readFileSync(abs, 'utf8');
      } catch {
        // fallback to added
      }
    }
  }
  return pf.added;
}

// ============================================================================
// Sub-check A: CLI Structured Stdout Subprocess Contract Gap
// ============================================================================

const CLI_ENTRYPOINT_PATH_RE =
  /(?:^|\/)(?:bin|cmd|cli|tasks?)\/|(?:cli|main|command|task)[._-]?[a-z0-9]*\.(?:mjs|cjs|js|ts|py|go|rs|ex)$/i;

const STRUCTURED_STDOUT_RE =
  /(?:(?:--format|format.*json|encode_json|to_json|JSON\.stringify|json\.dumps|json\.Marshal|serde_json)[\s\S]{0,600}(?:IO\.puts|stdout\.write|console\.log|fmt\.Print|print\(|shell\(\)\.info)|(?:IO\.puts|stdout\.write|console\.log|fmt\.Print|print\(|shell\(\)\.info)[\s\S]{0,600}(?:encode_json|to_json|JSON\.stringify|json\.dumps|json\.Marshal|formatted|json))/i;

// Dynamic child-project / subproject manifest evaluation or shell-quietness swapping that can emit
// banners/diagnostics onto stdout when run from a public CLI in a multi-project workspace.
const CHILD_MANIFEST_OR_SHELL_HAZARD_RE =
  /(?:(?:eval_?child|child_?project|child_?manifest|subproject|workspace_?member|load_?child|loadChildManifest|evalChildManifest|eval_?subproject|evaluateProjectManifest|load_?project_?file|LoadManifestFile)[\s\S]{0,400}(?:eval_file|evaluate|in_project|import\(|require\(|exec|spawn|run|shell|stdout|fmt\.Print|print\(|console\.log|load|read|quiet|manifest)|(?:previous_shell|shell\([^)]*Quiet|Shell\.Quiet)[\s\S]{0,300}(?:eval_file|project|apply|run)|(?:child_app|child_dir|sub_dir|workspace_dir)[\s\S]{0,240}(?:Code\.eval_file|in_project|execFile|subprocess|os\.system))/i;

const SUBPROCESS_INVOCATION_RE =
  /\b(?:System\.cmd|execFileSync|spawnSync|execSync|subprocess\.run|subprocess\.check_output|subprocess\.Popen|exec\.Command|Command::new)\s*\(/;

const DIRECT_WHOLE_STDOUT_PARSE_RE =
  /\b(?:JSON\.parse|json\.loads|Jason\.decode!|Jason\.decode|json\.Unmarshal|serde_json::from_str)\s*\(\s*(?:[A-Za-z0-9_.]*(?:stdout|raw_stdout|rawStdout|output|out)(?:\.trim\(\)|\.strip\(\))?)\s*(?:,|\))/;

// Reject sliced/regex-extracted stdout parsing (e.g., `stdout.slice(stdout.indexOf('{'))`)
const SLICED_STDOUT_PARSE_RE =
  /(?:indexOf\s*\(\s*["'][\[{]["']|\.index\s*\(\s*["'][\[{]["']|\.split\s*\([^)]*\)\s*\[|re\.search\s*\([^)]*stdout)/;

function evaluateSubcheckATests(testFiles) {
  let hasCleanSubprocessDirectParse = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true, isRust });
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|!=|==|===|!==)\b/.test(cleanCode);
      if (!hasAssertion) continue;

      if (
        SUBPROCESS_INVOCATION_RE.test(cleanCode) &&
        DIRECT_WHOLE_STDOUT_PARSE_RE.test(cleanCode) &&
        !SLICED_STDOUT_PARSE_RE.test(noComments)
      ) {
        hasCleanSubprocessDirectParse = true;
      }
    }
  }

  return {
    hasCleanSubprocessDirectParse,
    satisfied: hasCleanSubprocessDirectParse,
  };
}

function findRepoCliEntryPoints(cwd) {
  if (!cwd || !existsSync(cwd)) return [];
  const found = [];
  const queue = [''];
  let visited = 0;
  while (queue.length > 0 && visited < 60 && found.length < 2) {
    const rel = queue.shift();
    const abs = rel ? join(cwd, rel) : cwd;
    let names;
    try {
      names = readdirSync(abs);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name === '.git' || name === 'node_modules' || name === '__pycache__' || name === 'tests' || name === 'test') continue;
      const childRel = rel ? `${rel}/${name}` : name;
      const childAbs = join(cwd, childRel);
      let st;
      try {
        st = statSync(childAbs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (childRel.split('/').length <= 3) queue.push(childRel);
      } else if (st.isFile() && CLI_ENTRYPOINT_PATH_RE.test(childRel)) {
        visited += 1;
        try {
          const src = readFileSync(childAbs, 'utf8');
          const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust: /\.rs$/i.test(childRel) });
          if (STRUCTURED_STDOUT_RE.test(noComments)) {
            found.push(childRel);
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return found;
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  const cliFiles = [];
  const hazardFiles = [];

  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const isRust = /\.rs$/i.test(pf.path);
    const clean = stripCommentsAndStrings(src, { stripStrings: true, isRust });
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust });

    if (
      (CLI_ENTRYPOINT_PATH_RE.test(pf.path) || /\b(?:OptionParser|argparse|flag\.String|process\.argv|via_.*cli)\b/.test(clean)) &&
      STRUCTURED_STDOUT_RE.test(noComments)
    ) {
      cliFiles.push(pf.path);
    }

    if (CHILD_MANIFEST_OR_SHELL_HAZARD_RE.test(noComments)) {
      hazardFiles.push(pf.path);
    }
  }

  if (hazardFiles.length === 0) return null;
  if (cliFiles.length === 0 && cwd) {
    cliFiles.push(...findRepoCliEntryPoints(cwd));
  }
  if (cliFiles.length === 0) return null;

  const cov = evaluateSubcheckATests(testFiles);
  if (cov.satisfied) return null;

  const files = [...new Set([...cliFiles.slice(0, 1), ...hazardFiles.slice(0, 1)])];
  return {
    trigger: 'cli_structured_stdout_subprocess_gap',
    files,
    testCoverage: cov,
    bullet:
      `[boundary-purity-audit:cli_structured_stdout_subprocess_gap] ${files.join(', ')} pairs a structured-stdout CLI entry point with child-project/subproject manifest evaluation or shell output handling, but tests do not run the public CLI in a clean child process and parse the ENTIRE raw stdout directly (\`JSON.parse(stdout)\` / \`json.loads(stdout)\` without slicing prefix lines). Verify that child-project loading never writes banners or diagnostics to stdout ahead of structured output, and add a clean-subprocess CLI test on a multi-project fixture parsing raw stdout directly.`,
  };
}

// ============================================================================
// Sub-check B: Lazy Import / Process-State Purity Gap
// ============================================================================

// Repo/spec/patch declares a process-state / loaded-module-set purity contract
const PURITY_CONTRACT_RE =
  /\b(?:sys\.modules|require\.cache|module[-_ ]?set\s+purity|no\s+side[-_ ]?effect\s+imports?|unchanged\s+loaded[-_ ]?module|loaded[-_ ]?module\s+set|zero\s+global\s+state\s+mutation|process[-_ ]?state\s+purity|does\s+not\s+load\s+new\s+modules)\b/i;

// High-specificity lazy-import patterns that pollute cold process module sets on runtime entry:
// 1) Global-cached lazy import (`global _x` followed within 4 lines by indented `import ...` / `from ... import ...`)
// 2) Indented lazy import inside a runtime/scope/context/enter/policy/token/helper function when delta-added,
//    OR dynamic `importlib.import_module` / `createRequire` / `require(...)` assigned to a module-global cache inside a runtime function.
const GLOBAL_LAZY_IMPORT_CACHE_RE =
  /(?:^[ \t]+global\s+_[A-Za-z0-9_]+[^\n]*\n(?:[ \t]*if\s+_[A-Za-z0-9_]+\s+is\s+None\s*:\s*\n)?[ \t]+(?:import\s+[A-Za-z0-9_.]+|from\s+[A-Za-z0-9_.]+\s+import\s+)|(?:let|var)\s+_[A-Za-z0-9_]+\s*=\s*null\s*;[\s\S]{0,220}if\s*\(\s*!_[A-Za-z0-9_]+\s*\)[\s\S]{0,120}(?:require|req|import)\s*\()/m;

const ANY_INDENTED_LAZY_IMPORT_RE =
  /^[ \t]{4,}(?:import\s+[A-Za-z0-9_.]+|from\s+[A-Za-z0-9_.]+\s+import\s+[A-Za-z0-9_.*]+|[A-Za-z0-9_.]+\s*=\s*(?:importlib\.import_module|__import__|req|require)\s*\()/gm;

function extractIndentedLazyImports(code, path = '') {
  const hits = [];
  const isJsTs = /\.(?:m?js|cjs|tsx?)$/i.test(path);
  const clean = stripCommentsAndStrings(code, { stripStrings: false, isRust: /\.rs$/i.test(path) });
  const lines = clean.split(/\r?\n/);
  for (const ln of lines) {
    const indentRe = isJsTs ? /^[ \t]{2,}/ : /^[ \t]{4,}/;
    if (!indentRe.test(ln)) continue;
    const m =
      /^[ \t]+(?:import\s+([A-Za-z0-9_.]+)|from\s+([A-Za-z0-9_.]+)\s+import\s+|.*=\s*(?:importlib\.import_module|__import__|require|req)\s*\(\s*["']([^"']+)["']|.*createRequire\s*\([^)]*\)\s*\(\s*["']([^"']+)["'])/.exec(
        ln,
      );
    if (m) {
      hits.push(m[1] || m[2] || m[3] || m[4]);
    }
  }
  return hits;
}

function evaluateSubcheckBTests(testFiles) {
  let hasColdSubprocessPurityTest = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    const isRust = /\.rs$/i.test(tf.path);
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true, isRust });
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, isRust });

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|!=|==|===|!==)\b/.test(cleanCode);
      if (!hasAssertion) continue;

      const launchesFreshSubprocess =
        /\b(?:subprocess\.run|subprocess\.check_output|execFileSync|spawnSync|exec\.Command)\s*\(/.test(cleanCode) &&
        /\b(?:sys\.executable|python3?|process\.execPath|node)\b/.test(noComments);

      const snapshotsModulesOrEnv =
        /\b(?:sys\.modules|require\.cache|loaded_modules|process\.env)\b/.test(noComments) &&
        /\b(?:before|after|delta|diff|==|===|assertEqual|deepStrictEqual|deepEqual)\b/.test(noComments);

      if (launchesFreshSubprocess && snapshotsModulesOrEnv) {
        hasColdSubprocessPurityTest = true;
      }
    }
  }

  return {
    hasColdSubprocessPurityTest,
    satisfied: hasColdSubprocessPurityTest,
  };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null, beforePatchText = '', specText = '' } = {}) {
  // Check if spec, cwd SPEC.md, or patch establishes a module-set / process-state purity contract
  let combinedSpec = String(specText || '');
  if (!combinedSpec && cwd) {
    const sp = join(cwd, 'SPEC.md');
    if (existsSync(sp)) {
      try {
        combinedSpec = readFileSync(sp, 'utf8');
      } catch {
        // ignore
      }
    }
  }

  const allProdText = prodFiles.map((f) => loadSourceIfDisk(f, cwd)).join('\n');
  const allTestText = testFiles.map((f) => f.added).join('\n');
  const hasPurityContract =
    PURITY_CONTRACT_RE.test(combinedSpec) ||
    PURITY_CONTRACT_RE.test(allTestText) ||
    (prodFiles.some((f) => /sys\.modules\.get\(|_policy_register_module|require\.cache/.test(f.added)));

  if (!hasPurityContract) return null;

  // Determine newly introduced lazy imports if beforePatchText (F0) is provided
  const beforeImports = new Set();
  if (beforePatchText) {
    for (const bf of parseUnifiedPatch(beforePatchText).filter((f) => !f.isTest)) {
      for (const imp of extractIndentedLazyImports(bf.added, bf.path)) beforeImports.add(imp);
    }
  }

  const flaggedFiles = [];
  const flaggedImports = [];

  for (const pf of prodFiles) {
    const src = loadSourceIfDisk(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, isRust: /\.rs$/i.test(pf.path) });

    // Pattern 1: Global-cached lazy import (`global _x; if _x is None: import ...` or `let _x = null; ... require(...)`)
    if (GLOBAL_LAZY_IMPORT_CACHE_RE.test(noComments)) {
      flaggedFiles.push(pf.path);
      const imps = extractIndentedLazyImports(noComments, pf.path);
      flaggedImports.push(...imps);
      continue;
    }

    // Pattern 2 (delta mode F0 -> repair): ANY newly added function-local lazy import not in F0!
    if (beforePatchText) {
      const addedImps = extractIndentedLazyImports(pf.added, pf.path);
      const newlyAdded = addedImps.filter((imp) => !beforeImports.has(imp));
      if (newlyAdded.length > 0) {
        flaggedFiles.push(pf.path);
        flaggedImports.push(...newlyAdded);
      }
    }
  }

  if (flaggedFiles.length === 0) return null;

  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  return {
    trigger: 'lazy_import_or_process_state_purity_gap',
    files: flaggedFiles,
    flaggedImports: [...new Set(flaggedImports)],
    testCoverage: cov,
    bullet:
      `[boundary-purity-audit:lazy_import_or_process_state_purity_gap] ${flaggedFiles.slice(0, 2).join(', ')} introduces a function-local / global-cached lazy import inside a runtime with a module-set / process-state purity contract, and tests do not verify cold-process purity. Loading a module lazily during scope entry or inspection mutates \`sys.modules\` / \`require.cache\` in fresh processes even when warm tests pass. Avoid lazy runtime imports (use pure built-in/pre-loaded primitives instead) and add a fresh cold-subprocess test snapshotting \`set(sys.modules)\` / \`require.cache\` before and after the full lifecycle to assert zero unexpected delta.`,
  };
}

/**
 * Main $0 detector for Study 24.
 * Accepts `{ patchText, beforePatchText, cwd, specText, prodFiles, testFiles }`.
 */
export function detectBoundaryPurityAndStdoutContract({
  patchText = '',
  beforePatchText = '',
  cwd = null,
  specText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  const findings = [];
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd, beforePatchText, specText });
  if (subB) findings.push(subB);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    findings,
    primaryBullet: findings.length > 0 ? findings[0].bullet : '',
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
