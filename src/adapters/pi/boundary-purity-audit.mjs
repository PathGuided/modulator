// Language-agnostic $0-LLM Repair-Boundary Purity & Structured CLI Stdout Contract Audit
// (`boundary-purity-audit`, Study 24 — promoted from PR #999).
//
// Two $0 structural + test-falsification checks (zero hardcoded benchmark/task tokens):
//   1. `cli_structured_stdout_subprocess_gap`:
//      Fires when a structured-stdout CLI entry point (`--format json` / JSON serialization on
//      `stdout`) is paired with child-project/subproject manifest evaluation or shell-quietness
//      swapping while tests lack a clean-subprocess CLI check parsing the ENTIRE raw `stdout`
//      directly (`JSON.parse(stdout)` / `json.loads(stdout)` / `Jason.decode!(stdout)` without
//      slicing prefix lines).
//   2. `lazy_import_or_process_state_purity_gap`:
//      Fires when a global-cached lazy import or post-F0 delta-added function-local lazy import
//      is introduced inside a runtime governed by an explicit loaded-module / process-state
//      purity contract (`sys.modules` / `require.cache`) without a fresh cold-subprocess purity
//      test snapshotting module state before and after the lifecycle.
//
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory (`<= 1` delivery/build)
// and/or `$0` isolated-reviewer audit block (`<= 2` deliveries/build, `0` mandatory finish holds).

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|ex|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
}

/**
 * Strip comments and optionally strings (Rust-lifetime-safe when `filePath` ends with `.rs`).
 */
export function stripCommentsAndStrings(code, { stripStrings = true, filePath = '' } = {}) {
  const src = String(code ?? '');
  const isRust = /\.rs$/i.test(String(filePath));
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
        if (q !== '`' && src[i] === '\n') break;
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n && src[i] === q) {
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

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText ?? '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '' }];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = toPosix(header[2]);
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: isTestOrFixturePath(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
    });
  }
  return files;
}

function loadCheckoutSource(pf, cwd) {
  if (cwd && pf?.path && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (typeof disk === 'string') {
      return pf.path.endsWith('.rs') ? splitRustInlineTestTail(disk, pf.path).prodSource : disk;
    }
  }
  return String(pf?.added ?? '');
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
// Sub-check A: CLI Structured Stdout Subprocess Contract Gap
// ============================================================================

const CLI_ENTRYPOINT_PATH_RE =
  /(?:^|\/)(?:bin|cmd|cli|tasks?)\/|(?:cli|main|command|task)[._-]?[a-z0-9]*\.(?:mjs|cjs|js|ts|py|go|rs|ex)$/i;

const STRUCTURED_STDOUT_RE =
  /(?:(?:--format|format.*json|encode_json|to_json|JSON\.stringify|json\.dumps|json\.Marshal|serde_json)[\s\S]{0,600}(?:IO\.puts|stdout\.write|console\.log|fmt\.Print|print\(|shell\(\)\.info)|(?:IO\.puts|stdout\.write|console\.log|fmt\.Print|print\(|shell\(\)\.info)[\s\S]{0,600}(?:encode_json|to_json|JSON\.stringify|json\.dumps|json\.Marshal|formatted|json))/i;

const CHILD_MANIFEST_OR_SHELL_HAZARD_RE =
  /(?:(?:eval_?child|child_?project|child_?manifest|subproject|workspace_?member|load_?child|loadChildManifest|evalChildManifest|eval_?subproject|evaluateProjectManifest|load_?project_?file|LoadManifestFile)[\s\S]{0,400}(?:eval_file|evaluate|in_project|import\(|require\(|exec|spawn|run|shell|stdout|fmt\.Print|print\(|console\.log|load|read|quiet|manifest)|(?:previous_shell|shell\([^)]*Quiet|Shell\.Quiet)[\s\S]{0,300}(?:eval_file|project|apply|run)|(?:child_app|child_dir|sub_dir|workspace_dir)[\s\S]{0,240}(?:Code\.eval_file|in_project|execFile|subprocess|os\.system))/i;

const SUBPROCESS_INVOCATION_RE =
  /\b(?:System\.cmd|execFileSync|spawnSync|execSync|subprocess\.run|subprocess\.check_output|subprocess\.Popen|exec\.Command|Command::new)\s*\(/;

const DIRECT_WHOLE_STDOUT_PARSE_RE =
  /\b(?:JSON\.parse|json\.loads|Jason\.decode!|Jason\.decode|json\.Unmarshal|serde_json::from_str)\s*\(\s*(?:[A-Za-z0-9_.]*(?:stdout|raw_stdout|rawStdout|output|out)(?:\.trim\(\)|\.strip\(\))?)\s*(?:,|\))/;

const SLICED_STDOUT_PARSE_RE =
  /(?:indexOf\s*\(\s*["'][\[{]["']|\.index\s*\(\s*["'][\[{]["']|\.split\s*\([^)]*\)\s*\[|re\.search\s*\([^)]*stdout)/;

function evaluateSubcheckATests(testFiles) {
  let hasCleanSubprocessDirectParse = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true, filePath: tf.path });
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });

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
  if (!cwd) return [];
  const found = [];
  const queue = [''];
  let visited = 0;
  while (queue.length > 0 && visited < 60 && found.length < 2) {
    const rel = queue.shift();
    const abs = rel ? join(cwd, rel) : cwd;
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const name = ent.name;
      if (
        name === '.git' ||
        name === 'node_modules' ||
        name === '__pycache__' ||
        name === 'tests' ||
        name === 'test' ||
        name.startsWith('.')
      ) {
        continue;
      }
      const childRel = rel ? `${rel}/${name}` : name;
      if (!resolveInsideCheckout(cwd, childRel).ok) continue;
      if (ent.isDirectory()) {
        if (childRel.split('/').length <= 3) queue.push(childRel);
      } else if (ent.isFile() && CLI_ENTRYPOINT_PATH_RE.test(childRel)) {
        visited += 1;
        const src = readAuditSource(cwd, childRel);
        if (!src) continue;
        const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: childRel });
        if (STRUCTURED_STDOUT_RE.test(noComments)) {
          found.push(childRel);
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
    const src = loadCheckoutSource(pf, cwd);
    const clean = stripCommentsAndStrings(src, { stripStrings: true, filePath: pf.path });
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });

    if (
      (CLI_ENTRYPOINT_PATH_RE.test(pf.path) ||
        /\b(?:OptionParser|argparse|flag\.String|process\.argv|via_.*cli)\b/.test(clean)) &&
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
    bullet: `- [boundary-purity-audit:cli_structured_stdout_subprocess_gap] ${files.join(', ')} pairs a structured-stdout CLI entry point with child-project/subproject manifest evaluation or shell output handling, but tests do not run the public CLI in a clean child process and parse the ENTIRE raw stdout directly (\`JSON.parse(stdout)\` / \`json.loads(stdout)\` without slicing prefix lines). Verify that child-project loading never writes banners or diagnostics to stdout ahead of structured output, and add a clean-subprocess CLI test on a multi-project fixture parsing raw stdout directly.`,
  };
}

// ============================================================================
// Sub-check B: Lazy Import / Process-State Purity Gap
// ============================================================================

const PURITY_CONTRACT_RE =
  /\b(?:sys\.modules|require\.cache|module[-_ ]?set\s+purity|no\s+side[-_ ]?effect\s+imports?|unchanged\s+loaded[-_ ]?module|loaded[-_ ]?module\s+set|zero\s+global\s+state\s+mutation|process[-_ ]?state\s+purity|does\s+not\s+load\s+new\s+modules)\b/i;

const GLOBAL_LAZY_IMPORT_CACHE_RE =
  /(?:^[ \t]+global\s+_[A-Za-z0-9_]+[^\n]*\n(?:[ \t]*if\s+_[A-Za-z0-9_]+\s+is\s+None\s*:\s*\n)?[ \t]+(?:import\s+[A-Za-z0-9_.]+|from\s+[A-Za-z0-9_.]+\s+import\s+)|(?:let|var)\s+_[A-Za-z0-9_]+\s*=\s*null\s*;[\s\S]{0,220}if\s*\(\s*!_[A-Za-z0-9_]+\s*\)[\s\S]{0,120}(?:require|req|import)\s*\()/m;

export function extractIndentedLazyImports(code, path = '') {
  const hits = [];
  const isJsTs = /\.(?:m?js|cjs|tsx?)$/i.test(path);
  const clean = stripCommentsAndStrings(code, { stripStrings: false, filePath: path });
  for (const ln of clean.split(/\r?\n/)) {
    const indentRe = isJsTs ? /^[ \t]{2,}/ : /^[ \t]{4,}/;
    if (!indentRe.test(ln)) continue;
    const m =
      /^[ \t]+(?:import\s+([A-Za-z0-9_.]+)|from\s+([A-Za-z0-9_.]+)\s+import\s+|.*=\s*(?:importlib\.import_module|__import__|require|req)\s*\(\s*["']([^"']+)["']|.*createRequire\s*\([^)]*\)\s*\(\s*["']([^"']+)["'])/.exec(
        ln,
      );
    if (m) hits.push(m[1] || m[2] || m[3] || m[4]);
  }
  return hits;
}

export function extractWorkspaceLazyImports({ cwd = null, baseRef = 'HEAD', patchText = '' } = {}) {
  const out = new Set();
  const prod = patchText
    ? parseUnifiedPatch(patchText).filter((f) => !f.isTest)
    : collectWorkspaceProdAndTestChanges(cwd, baseRef).prodFiles;
  for (const pf of prod) {
    for (const imp of extractIndentedLazyImports(pf.added, pf.path)) {
      out.add(imp);
    }
  }
  return out;
}

function evaluateSubcheckBTests(testFiles) {
  let hasColdSubprocessPurityTest = false;

  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const cleanCode = stripCommentsAndStrings(blk.body, { stripStrings: true, filePath: tf.path });
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });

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

function checkSubcheckB(
  prodFiles,
  testFiles,
  { cwd = null, beforePatchText = '', beforeLazyImports = null, specText = '' } = {},
) {
  let combinedSpec = String(specText || '');
  if (!combinedSpec && cwd && resolveInsideCheckout(cwd, 'SPEC.md').ok) {
    combinedSpec = readAuditSource(cwd, 'SPEC.md') || '';
  }

  const allTestText = testFiles.map((f) => f.added).join('\n');
  const hasPurityContract =
    PURITY_CONTRACT_RE.test(combinedSpec) ||
    PURITY_CONTRACT_RE.test(allTestText) ||
    prodFiles.some((f) => /sys\.modules\.get\(|require\.cache/.test(f.added));

  if (!hasPurityContract) return null;

  let beforeImports = null;
  if (beforeLazyImports instanceof Set) {
    beforeImports = beforeLazyImports;
  } else if (beforePatchText) {
    beforeImports = new Set();
    for (const bf of parseUnifiedPatch(beforePatchText).filter((f) => !f.isTest)) {
      for (const imp of extractIndentedLazyImports(bf.added, bf.path)) beforeImports.add(imp);
    }
  }

  const flaggedFiles = [];
  const flaggedImports = [];

  for (const pf of prodFiles) {
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });

    if (GLOBAL_LAZY_IMPORT_CACHE_RE.test(noComments)) {
      flaggedFiles.push(pf.path);
      flaggedImports.push(...extractIndentedLazyImports(noComments, pf.path));
      continue;
    }

    if (beforeImports !== null) {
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
    bullet: `- [boundary-purity-audit:lazy_import_or_process_state_purity_gap] ${flaggedFiles.slice(0, 2).join(', ')} introduces a function-local / global-cached lazy import inside a runtime with a module-set / process-state purity contract, and tests do not verify cold-process purity. Loading a module lazily during scope entry or inspection mutates \`sys.modules\` / \`require.cache\` in fresh processes even when warm tests pass. Avoid lazy runtime imports (use pure built-in/pre-loaded primitives instead) and add a fresh cold-subprocess test snapshotting \`set(sys.modules)\` / \`require.cache\` before and after the full lifecycle to assert zero unexpected delta.`,
  };
}

/**
 * Analyze workspace or explicit patch diff for CLI structured-stdout subprocess purity and
 * cold-process module-set purity hazards (`boundary-purity-audit`).
 */
export function analyzeBoundaryPurityAndStdoutContract({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  beforePatchText = '',
  beforeLazyImports = null,
  specText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = parseUnifiedPatch(patchText);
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
  const subB = checkSubcheckB(prod, tests, {
    cwd,
    beforePatchText,
    beforeLazyImports,
    specText,
  });
  if (subB) findings.push(subB);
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
            '[boundary-purity-audit] Unverified process-boundary CLI stdout or cold-interpreter module-set purity gap(s):',
            ...bullets,
            'Verify clean child-process CLI raw stdout parsing and cold-interpreter module-set non-mutation before approving.',
          ].join('\n')
        : '',
  };
}

export function formatBoundaryPurityAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createBoundaryPurityTracker() {
  let greenNoteDelivered = false;
  let preReviewLazyImports = null;

  return {
    reset() {
      greenNoteDelivered = false;
      preReviewLazyImports = null;
    },
    snapshotBeforeReview({ cwd = null, baseRef = 'HEAD' } = {}) {
      if (preReviewLazyImports !== null) return;
      preReviewLazyImports = extractWorkspaceLazyImports({ cwd, baseRef });
    },
    getPreReviewLazyImports() {
      return preReviewLazyImports;
    },
    peekFirstGreenBullets(snapshot) {
      if (greenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      greenNoteDelivered = true;
    },
    peekRepairBullets(snapshot) {
      if (greenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markRepairNoteDelivered() {
      greenNoteDelivered = true;
    },
    getState() {
      return {
        greenNoteDelivered,
        hasPreReviewSnapshot: preReviewLazyImports !== null,
        preReviewLazyImportCount: preReviewLazyImports ? preReviewLazyImports.size : 0,
      };
    },
  };
}
