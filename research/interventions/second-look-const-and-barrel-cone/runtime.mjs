/**
 * Two-Stage Production `second-look` Runtime (`Tool-Less Second-Look -> Conditional Multi-Turn Builder Repair`)
 * and $0-LLM (< 2ms) `extractTransitiveConstAndBarrelCone` (`maxLines: 55`) for Study CA-1
 * (`second-look-const-and-barrel-cone`).
 *
 * The control arms use the historical cone extractor. Prompt construction and
 * response parsing are shared with the production second-look implementation.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildSecondLookPrompt,
  formatSecondLookMessage,
  parseSecondLookPicks,
} from '../../../src/harness/second-look.mjs';
import { isTestFilePath } from '../../../src/habit-guards.mjs';
import { extractInterfaceCone } from './historical-cone.mjs';

export {
  buildSecondLookPrompt,
  extractInterfaceCone,
  formatSecondLookMessage,
  parseSecondLookPicks,
};

const RE_CONE_SOURCE = /\.(?:[cm]?[jt]sx?|exs?|py|go|rs)$/i;
const CONE_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'return', 'throw', 'try', 'catch',
  'const', 'let', 'var', 'function', 'class', 'new', 'typeof', 'instanceof', 'require', 'module', 'exports',
]);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizePosix(rawPath) {
  const cleaned = String(rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!cleaned) return '';
  const norm = posix.normalize(cleaned);
  if (norm === '.' || norm.startsWith('..') || norm.includes('/../')) return '';
  return norm;
}

export function extractBalancedJsonValues(text) {
  const src = String(text ?? '');
  const values = [];
  for (let i = 0; i < src.length; i++) {
    const startChar = src[i];
    if (startChar !== '[' && startChar !== '{') continue;
    let depth = 0;
    let quote = false;
    let esc = false;
    for (let j = i; j < src.length; j++) {
      const c = src[j];
      if (quote) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') quote = false;
        continue;
      }
      if (c === '"') {
        quote = true;
        continue;
      }
      if (c === '[' || c === '{') depth += 1;
      else if (c === ']' || c === '}') {
        depth -= 1;
        if (depth === 0) {
          const slice = src.slice(i, j + 1);
          try {
            values.push(JSON.parse(slice));
            i = j;
          } catch {
            // keep scanning
          }
          break;
        }
      }
    }
  }
  return values;
}

export function parseJsonActionCalls(rawText, maxPerTurn = 3) {
  const text = String(rawText ?? '');
  const candidates = [];
  for (const m of text.matchAll(/```(?:json|js|javascript)?\s*([\s\S]*?)```/gi)) {
    candidates.push(...extractBalancedJsonValues(m[1]));
  }
  if (candidates.length === 0) {
    candidates.push(...extractBalancedJsonValues(text));
  }
  const actions = [];
  for (const val of candidates) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === 'object' && typeof item.action === 'string') {
          actions.push(item);
        }
      }
    } else if (val && typeof val === 'object') {
      if (typeof val.action === 'string') {
        actions.push(val);
      } else if (Array.isArray(val.actions)) {
        for (const item of val.actions) {
          if (item && typeof item === 'object' && typeof item.action === 'string') {
            actions.push(item);
          }
        }
      }
    }
    if (actions.length > 0) break;
  }
  return actions.slice(0, maxPerTurn);
}

/**
 * Materialize `baseFiles` as a git commit and apply `candidateFiles` on top to produce
 * an exact `git diff HEAD` unified diff (`changeSnapshot` format) and run `coneFn(cwd, diff)`.
 */
export function materializeCandidateDiffAndCones(baseFiles, candidateFiles) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-ca1-cone-'));
  try {
    const writeMap = (m) => {
      for (const [rel, content] of m.entries()) {
        const full = join(dir, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content, 'utf8');
      }
    };
    writeMap(baseFiles);
    spawnSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
    spawnSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    spawnSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'base'],
      { cwd: dir, stdio: 'ignore' },
    );

    writeMap(candidateFiles);
    const diffRes = spawnSync(
      'git',
      ['diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--'],
      { cwd: dir, encoding: 'utf8' },
    );
    const diff = diffRes.stdout ?? '';

    const stockCone = extractInterfaceCone(dir, diff, { maxLines: 55 });
    const widerCone = extractInterfaceCone(dir, diff, { maxLines: 95 });
    const transitiveCone = extractTransitiveConstAndBarrelConeFromMap(candidateFiles, diff, {
      maxLines: 55,
    });

    return { diff, stockCone, widerCone, transitiveCone };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function resolveRelativeModule(fromRel, spec, fileMap) {
  const dir = fromRel.includes('/') ? fromRel.slice(0, fromRel.lastIndexOf('/')) : '';
  const cand = posix.normalize(dir ? `${dir}/${spec}` : spec);
  const probes = [
    cand,
    `${cand}.js`,
    `${cand}.mjs`,
    `${cand}.cjs`,
    `${cand}.ts`,
    `${cand}.tsx`,
    `${cand}/index.js`,
    `${cand}/index.mjs`,
    `${cand}/index.ts`,
  ];
  return probes.find((p) => fileMap.has(p)) ?? null;
}

function changedSourcePathsFromDiff(diff) {
  const paths = new Set();
  for (const m of String(diff ?? '').matchAll(/^diff --git a\/(.+?) b\/(.+?)$/gm)) {
    const candidate = m[2].replace(/^"|"$/g, '');
    if (RE_CONE_SOURCE.test(candidate) && !isTestFilePath(candidate)) {
      paths.add(candidate);
    }
  }
  return [...paths].sort();
}

function extractConstDeclarationBlocks(depLines, wantedSyms) {
  const wantedBlocks = [];
  const otherBlocks = [];

  for (let i = 0; i < depLines.length; i += 1) {
    const raw = depLines[i];
    const t = raw.trim();
    const m = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(t);
    if (!m) continue;
    const sym = m[1];
    const block = [`  L${i + 1}: ${t.slice(0, 140)}`];

    // If multi-line object/array/Object.freeze literal, capture up to 6 lines until balanced
    let depth = 0;
    let quote = null;
    const countDelims = (lineStr) => {
      for (let k = 0; k < lineStr.length; k += 1) {
        const ch = lineStr[k];
        if (quote) {
          if (ch === '\\') k += 1;
          else if (ch === quote) quote = null;
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
          quote = ch;
          continue;
        }
        if (ch === '/' && lineStr[k + 1] === '/') break;
        if (ch === '{' || ch === '[' || ch === '(') depth += 1;
        else if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      }
    };
    countDelims(t);
    let endIdx = i;
    while (depth > 0 && endIdx + 1 < depLines.length && block.length < 6) {
      endIdx += 1;
      const nextTrim = depLines[endIdx].trim();
      if (nextTrim) block.push(`  L${endIdx + 1}: ${nextTrim.slice(0, 140)}`);
      countDelims(nextTrim);
    }
    i = endIdx;

    if (wantedSyms.has(sym)) {
      wantedBlocks.push(...block);
    } else if (/^export\s+/.test(t)) {
      otherBlocks.push(...block);
    }
  }

  return { wantedBlocks, otherBlocks };
}

/**
 * $0-LLM (< 2ms) upgrade to `extractInterfaceCone` within the exact same `maxLines = 55` budget:
 *   1. Extracts imported `export const` / `Object.freeze` constant declarations (with unit/bounds
 *      values & comments) from untouched `importedFiles` and reserves up to 22 lines so callers
 *      never starve dependency contracts.
 *   2. Resolves `export { orig as alias } from './...'`, `export * from './...'`, `export * as ns`,
 *      and `import + export { orig as alias }` barrel hops (up to 2 hops) so actual 2-hop callers
 *      invoking aliased domain barrels are sliced ahead of pass-through barrel lines.
 */
export function extractTransitiveConstAndBarrelConeFromMap(
  rawFilesMap,
  diff,
  { maxLines = 55 } = {},
) {
  if (!rawFilesMap || typeof diff !== 'string' || !diff.trim() || maxLines <= 0) return '';
  const changedPaths = changedSourcePathsFromDiff(diff);
  if (!changedPaths.length) return '';

  const fileMap = new Map();
  for (const [rel, content] of [...rawFilesMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (RE_CONE_SOURCE.test(rel) && !isTestFilePath(rel)) {
      fileMap.set(rel, content);
    }
  }

  const changedSet = new Set(changedPaths);
  const exportsByFile = new Map(); // file -> Set<exportedSym>
  const importedSymsByDep = new Map(); // depPath -> Set<wantedSym>

  const addImportedWanted = (dep, sym) => {
    if (!importedSymsByDep.has(dep)) importedSymsByDep.set(dep, new Set());
    if (sym) importedSymsByDep.get(dep).add(sym);
  };

  for (const rel of changedPaths) {
    const src = fileMap.get(rel);
    if (!src) continue;
    const ext = extname(rel).toLowerCase();
    const syms = new Set();

    if (/\.[cm]?[jt]sx?$/.test(ext)) {
      for (const m of src.matchAll(/module\.exports\s*=\s*\{([^}]+)\}/g)) {
        for (const tok of m[1].split(',')) {
          const sym = tok.split(':')[0].trim();
          if (/^[A-Za-z_$][\w$]*$/.test(sym) && !CONE_KEYWORDS.has(sym)) syms.add(sym);
        }
      }
      for (const m of src.matchAll(/exports\.([A-Za-z_$][\w$]*)\s*=/g)) {
        if (!CONE_KEYWORDS.has(m[1])) syms.add(m[1]);
      }
      for (const m of src.matchAll(
        /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)\b/gm,
      )) {
        if (!CONE_KEYWORDS.has(m[1])) syms.add(m[1]);
      }
      for (const m of src.matchAll(/^\s*export\s*\{([^}]+)\}/gm)) {
        for (const part of m[1].split(',')) {
          const segs = part.trim().split(/\s+as\s+/).map((s) => s.trim()).filter(Boolean);
          const exported = segs[1] ?? segs[0];
          if (exported && /^[A-Za-z_$][\w$]*$/.test(exported) && !CONE_KEYWORDS.has(exported)) {
            syms.add(exported);
          }
        }
      }

      // Named imports: `import { A, B as C } from './...'`
      for (const m of src.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
        const hit = resolveRelativeModule(rel, m[2], fileMap);
        if (!hit) continue;
        addImportedWanted(hit, null);
        for (const part of m[1].split(',')) {
          const orig = part.trim().split(/\s+as\s+/)[0]?.trim();
          if (orig && /^[A-Za-z_$][\w$]*$/.test(orig)) addImportedWanted(hit, orig);
        }
      }
      // Namespace imports: `import * as cfg from './...'`
      for (const m of src.matchAll(/^\s*import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*['"](\.[^'"]+)['"]/gm)) {
        const hit = resolveRelativeModule(rel, m[2], fileMap);
        if (!hit) continue;
        addImportedWanted(hit, null);
        const ns = m[1];
        for (const pm of src.matchAll(new RegExp(`\\b${escapeRegExp(ns)}\\.([A-Za-z_$][\\w$]*)\\b`, 'g'))) {
          addImportedWanted(hit, pm[1]);
        }
      }
      // Default / bare / require imports
      for (const m of src.matchAll(/(?:require\(\s*|from\s+)['"](\.[^'"]+)['"]/g)) {
        const hit = resolveRelativeModule(rel, m[1], fileMap);
        if (hit) addImportedWanted(hit, null);
      }
    }
    exportsByFile.set(rel, syms);
  }

  // Propagate exported symbols through up to 2 barrel re-export hops across untouched files:
  // providerExports.get(filePath) -> Map<exportedSymName, { originSym, viaBarrel }>
  const providerExports = new Map();
  for (const [rel, syms] of exportsByFile.entries()) {
    const map = new Map();
    for (const s of syms) map.set(s, { originSym: s, viaBarrel: null });
    providerExports.set(rel, map);
  }

  const pureBarrelFiles = new Set();

  for (let hop = 0; hop < 2; hop += 1) {
    for (const [rel, src] of fileMap.entries()) {
      if (changedSet.has(rel)) continue;
      // Track local imports from already-known providers for `import { x } from ...; export { x as y }`
      const localFromProvider = new Map(); // localName -> { originSym, providerRel }
      for (const m of src.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
        const target = resolveRelativeModule(rel, m[2], fileMap);
        if (!target || !providerExports.has(target)) continue;
        const pMap = providerExports.get(target);
        for (const part of m[1].split(',')) {
          const [orig, local = orig] = part.trim().split(/\s+as\s+/).map((s) => s.trim());
          if (orig && pMap.has(orig)) {
            localFromProvider.set(local, {
              originSym: pMap.get(orig).originSym,
              providerRel: target,
            });
          }
        }
      }

      let addedBarrelExport = false;
      const ensureMap = () => {
        if (!providerExports.has(rel)) providerExports.set(rel, new Map());
        return providerExports.get(rel);
      };

      // 1. `export { orig, orig2 as alias2 } from './...'`
      for (const m of src.matchAll(/^\s*export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
        const target = resolveRelativeModule(rel, m[2], fileMap);
        if (!target || !providerExports.has(target)) continue;
        const pMap = providerExports.get(target);
        const rMap = ensureMap();
        for (const part of m[1].split(',')) {
          const [orig, alias = orig] = part.trim().split(/\s+as\s+/).map((s) => s.trim());
          if (orig && pMap.has(orig)) {
            rMap.set(alias, {
              originSym: pMap.get(orig).originSym,
              viaBarrel: `${rel}: ${pMap.get(orig).originSym} as ${alias}`,
            });
            addedBarrelExport = true;
          }
        }
      }

      // 2. `export * from './...'` and `export * as ns from './...'`
      for (const m of src.matchAll(
        /^\s*export\s*\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s*['"](\.[^'"]+)['"]/gm,
      )) {
        const target = resolveRelativeModule(rel, m[2], fileMap);
        if (!target || !providerExports.has(target)) continue;
        const pMap = providerExports.get(target);
        const rMap = ensureMap();
        const ns = m[1];
        if (ns) {
          for (const [expSym, info] of pMap.entries()) {
            rMap.set(`${ns}.${expSym}`, {
              originSym: info.originSym,
              viaBarrel: `${rel}: * as ${ns} (${info.originSym})`,
              namespaceSym: ns,
              memberSym: expSym,
            });
          }
        } else {
          for (const [expSym, info] of pMap.entries()) {
            rMap.set(expSym, {
              originSym: info.originSym,
              viaBarrel: `${rel}: * (${info.originSym})`,
            });
          }
        }
        addedBarrelExport = true;
      }

      // 3. `export { local as alias }` forwarding an imported binding
      for (const m of src.matchAll(/^\s*export\s*\{([^}]+)\}\s*;?\s*$/gm)) {
        for (const part of m[1].split(',')) {
          const [local, alias = local] = part.trim().split(/\s+as\s+/).map((s) => s.trim());
          if (local && localFromProvider.has(local)) {
            const info = localFromProvider.get(local);
            ensureMap().set(alias, {
              originSym: info.originSym,
              viaBarrel: `${rel}: ${info.originSym} as ${alias}`,
            });
            addedBarrelExport = true;
          }
        }
      }

      if (addedBarrelExport) {
        const nonExportLines = src
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('//') && !l.startsWith('export ') && !l.startsWith('import '));
        if (nonExportLines.length === 0) pureBarrelFiles.add(rel);
      }
    }
  }

  // Build Section 2 (`depBlocks`) FIRST so untouched `export const` & function contracts are never starved!
  const depSectionLines = [];
  for (const [depPath, wantedSyms] of [...importedSymsByDep.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (changedSet.has(depPath)) continue;
    const depLines = (fileMap.get(depPath) || '').split(/\r?\n/);
    const { wantedBlocks, otherBlocks } = extractConstDeclarationBlocks(depLines, wantedSyms);
    const fnSigLines = [];
    for (let i = 0; i < depLines.length; i += 1) {
      const t = depLines[i].trim();
      if (
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+|^(?:export\s+)?class\s+|^return\s+|^module\.exports\s*=/.test(
          t,
        )
      ) {
        fnSigLines.push(`  L${i + 1}: ${t.slice(0, 140)}`);
      }
    }
    const combined = [...wantedBlocks, ...fnSigLines, ...otherBlocks].slice(0, 10);
    if (combined.length > 0) {
      depSectionLines.push(`// Untouched imported dependency: ${depPath}`, ...combined);
    }
  }

  // Build Section 1 (`callerBlocks`), prioritizing real callers over pure pass-through barrels
  const realCallerBlocks = [];
  const barrelBlocks = [];

  const directExportedSyms = new Set();
  for (const syms of exportsByFile.values()) {
    for (const s of syms) directExportedSyms.add(s);
  }

  for (const [rel, src] of fileMap.entries()) {
    if (changedSet.has(rel)) continue;
    const localPatterns = [];
    const viaAnnotations = new Set();

    // Check imports in `rel` against `providerExports` (direct changed files + 1/2-hop barrels!)
    for (const m of src.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
      const target = resolveRelativeModule(rel, m[2], fileMap);
      if (!target || !providerExports.has(target)) continue;
      const pMap = providerExports.get(target);
      for (const part of m[1].split(',')) {
        const [imported, local = imported] = part.trim().split(/\s+as\s+/).map((s) => s.trim());
        if (!imported) continue;
        if (pMap.has(imported)) {
          const info = pMap.get(imported);
          localPatterns.push(new RegExp(`\\b${escapeRegExp(local)}\\b`));
          if (info.viaBarrel) viaAnnotations.add(info.viaBarrel);
        } else {
          // Namespace object exported by barrel (`export * as pricing from ...` -> `import { pricing } from ...`)
          for (const [k, info] of pMap.entries()) {
            if (info.namespaceSym === imported && info.memberSym) {
              localPatterns.push(
                new RegExp(`\\b${escapeRegExp(local)}\\.${escapeRegExp(info.memberSym)}\\b`),
              );
              if (info.viaBarrel) viaAnnotations.add(info.viaBarrel);
            }
          }
        }
      }
    }

    for (const m of src.matchAll(
      /^\s*import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*['"](\.[^'"]+)['"]/gm,
    )) {
      const target = resolveRelativeModule(rel, m[2], fileMap);
      if (!target || !providerExports.has(target)) continue;
      const pMap = providerExports.get(target);
      const ns = m[1];
      for (const [expSym, info] of pMap.entries()) {
        if (!expSym.includes('.')) {
          localPatterns.push(new RegExp(`\\b${escapeRegExp(ns)}\\.${escapeRegExp(expSym)}\\b`));
          if (info.viaBarrel) viaAnnotations.add(info.viaBarrel);
        }
      }
    }

    // Fallback direct symbol match (for barrels or CommonJS callers)
    for (const s of [...directExportedSyms].slice(0, 30)) {
      localPatterns.push(new RegExp(`\\b${escapeRegExp(s)}\\b`));
    }

    if (localPatterns.length === 0) continue;

    const lines = src.split(/\r?\n/);
    const hitIndices = [];
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!pureBarrelFiles.has(rel) && trimmed.startsWith('import ')) continue;
      if (localPatterns.some((rx) => rx.test(lines[i]))) hitIndices.push(i);
    }
    if (hitIndices.length === 0) continue;

    const snippetSet = new Set();
    const radiusAfter = pureBarrelFiles.has(rel) ? 1 : 3;
    for (const idx of hitIndices) {
      for (let k = Math.max(0, idx - 1); k <= Math.min(lines.length - 1, idx + radiusAfter); k += 1) {
        snippetSet.add(k);
      }
    }
    const maxPerCaller = pureBarrelFiles.has(rel) ? 4 : 9;
    const ordered = [...snippetSet].sort((a, b) => a - b).slice(0, maxPerCaller);
    const viaSuffix = viaAnnotations.size > 0 ? ` (via ${[...viaAnnotations][0]})` : '';
    const block = [
      `// Untouched workspace caller/consumer: ${rel}${viaSuffix}`,
      ...ordered.map((k) => `  L${k + 1}: ${lines[k].slice(0, 140)}`),
    ];

    if (pureBarrelFiles.has(rel)) barrelBlocks.push(block);
    else realCallerBlocks.push(block);
  }

  // Budget allocation within `maxLines` (55): reserve up to 22 lines for `depSectionLines`
  const reservedDepCap = Math.min(depSectionLines.length, Math.min(22, Math.floor(maxLines * 0.42)));
  const callerBudget = maxLines - reservedDepCap;

  const outCallerLines = [];
  for (const block of [...realCallerBlocks, ...barrelBlocks]) {
    if (outCallerLines.length >= callerBudget) break;
    const avail = callerBudget - outCallerLines.length;
    if (avail >= 2) outCallerLines.push(...block.slice(0, avail));
  }

  const remainingForDeps = maxLines - outCallerLines.length;
  const outDepLines = depSectionLines.slice(0, remainingForDeps);

  return [...outCallerLines, ...outDepLines].slice(0, maxLines).join('\n');
}

export function getConeForArm(arm, cones) {
  if (arm === 'stock-1hop-function-only-cone') return cones.stockCone;
  if (arm === 'wider-95line-1hop-cone') return cones.widerCone;
  if (arm === 'transitive-const-and-barrel-cone') return cones.transitiveCone;
  throw new Error(`Unknown Study CA-1 arm: ${arm}`);
}

// Executes only checked-in fixture code on the host. The watchdog allows for
// slow process startup during offline checks and is separate from live trial limits.
export function runTrustedFixtureCommand(filesMap, rawCommand) {
  const cmd = String(rawCommand ?? '').trim();
  const pkg = JSON.parse(filesMap.get('package.json') ?? '{}');
  const scripts = pkg.scripts ?? {};

  let resolved = cmd;
  if (cmd === 'npm test' || cmd === 'npm t' || cmd === 'npm run test') {
    if (!scripts.test) return { exitCode: 1, output: 'npm ERR! Missing script: "test"' };
    resolved = scripts.test;
  } else {
    const npmRun = /^npm\s+run\s+([A-Za-z0-9_:.-]+)$/.exec(cmd);
    if (npmRun) {
      if (!Object.hasOwn(scripts, npmRun[1])) {
        return {
          exitCode: 1,
          output: `npm ERR! Missing script "${npmRun[1]}". Available scripts: ${Object.keys(scripts).join(', ')}`,
        };
      }
      resolved = scripts[npmRun[1]];
    }
  }

  const nodeM = /^node\s+(.+)$/.exec(resolved);
  if (!nodeM) {
    return {
      exitCode: 1,
      output: `Unsupported command "${cmd}". Use \`npm test\` or \`node <test-file>.mjs\`.`,
    };
  }

  const args = nodeM[1].trim().split(/\s+/).filter(Boolean);
  if (args.some((a) => /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(a))) {
    return { exitCode: 1, output: 'Parent directory traversal outside checkout is disallowed.' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'modulator-ca1-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, args, {
      cwd: dir,
      env: {},
      timeout: 60_000,
      encoding: 'utf8',
    });
    if (res.error || res.status === null) {
      throw new Error(`Could not run trusted fixture command "${cmd}": ${res.error?.message ?? res.signal}`);
    }
    return {
      exitCode: res.status,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2400) || `Exit ${res.status}`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const CA1_STAGE2_BUILDER_TOOL_SPEC = `You are resuming a multi-file Node.js ESM build in a 14-file repository after a separate second-look review flagged sections to re-verify.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 3 tool calls (no XML tags). Supported tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "grep_files", "pattern": "textOrRegex"}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "write_file", "path": "src/...", "content": "full file content"}\`
- \`{"action": "run_tests"}\` (runs \`npm test\`)
- \`{"action": "finish"}\` (completes verification/repair; do not modify \`package.json\` or \`test/unit.test.mjs\`)`;

export function stepCa1BuilderActions({ filesMap, actionCalls, runIsolated }) {
  if (typeof runIsolated !== 'function') throw new TypeError('A workspace-isolated executor is required');
  let finished = false;
  let readCalls = 0;
  let grepCalls = 0;
  let editCalls = 0;
  let testRuns = 0;
  const results = [];

  for (const tc of actionCalls.slice(0, 3)) {
    const kind = tc.action;
    if (kind === 'list_files') {
      const files = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`);
      results.push({ action: 'list_files', ok: true, files });
    } else if (kind === 'read_file') {
      readCalls += 1;
      const p = normalizePosix(tc.path || '');
      if (!filesMap.has(p)) {
        results.push({ action: 'read_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.start ?? 1, 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 119, Number.parseInt(tc.end ?? s + 119, 10) || s + 119));
        results.push({
          action: 'read_file',
          path: p,
          ok: true,
          lines: `${s}-${e}`,
          totalLines: allLines.length,
          content: allLines.slice(s - 1, e).join('\n'),
        });
      }
    } else if (kind === 'grep_files') {
      grepCalls += 1;
      const pat = String(tc.pattern ?? tc.query ?? '').trim();
      const hits = [];
      if (pat) {
        let rx = null;
        try {
          rx = new RegExp(pat, 'i');
        } catch {
          rx = null;
        }
        for (const [p, content] of [...filesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            const matched = rx ? rx.test(lines[i]) : lines[i].includes(pat);
            if (matched) {
              hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
              if (hits.length >= 25) break;
            }
          }
          if (hits.length >= 25) break;
        }
      }
      results.push({ action: 'grep_files', pattern: pat, ok: true, matches: hits });
    } else if (kind === 'edit_file' || kind === 'write_file') {
      const p = normalizePosix(tc.path || '');
      const prevText = filesMap.get(p) ?? '';
      if (kind === 'edit_file') {
        const oldText = typeof tc.oldText === 'string' ? tc.oldText : null;
        const newText = typeof tc.newText === 'string' ? tc.newText : null;
        if (!filesMap.has(p)) {
          results.push({ action: 'edit_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
        } else if (oldText === null || newText === null) {
          results.push({ action: 'edit_file', path: p, ok: false, error: 'Provide string "oldText" and "newText".' });
        } else {
          const idx = prevText.indexOf(oldText);
          if (idx < 0) {
            results.push({ action: 'edit_file', path: p, ok: false, error: `Target oldText not found in '${p}'.` });
          } else if (prevText.indexOf(oldText, idx + 1) >= 0) {
            results.push({
              action: 'edit_file',
              path: p,
              ok: false,
              error: `Target oldText matched multiple locations in '${p}'; include more surrounding lines.`,
            });
          } else {
            const nextText = prevText.slice(0, idx) + newText + prevText.slice(idx + oldText.length);
            filesMap.set(p, nextText);
            editCalls += 1;
            results.push({ action: 'edit_file', path: p, ok: true, message: `Edited '${p}' successfully.` });
          }
        }
      } else {
        const content = typeof tc.content === 'string' ? tc.content : null;
        if (!p || content === null) {
          results.push({ action: 'write_file', path: p, ok: false, error: 'Provide "path" and string "content".' });
        } else {
          filesMap.set(p, content);
          editCalls += 1;
          results.push({ action: 'write_file', path: p, ok: true, message: `Wrote '${p}' successfully.` });
        }
      }
    } else if (kind === 'run_tests') {
      testRuns += 1;
      const res = runIsolated(filesMap, 'npm test');
      results.push({
        action: 'run_tests',
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'finish') {
      finished = true;
      results.push({ action: 'finish', ok: true, message: 'Second-look check finished.' });
      break;
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown action '${kind}'.` });
    }
  }

  return {
    finished,
    readCalls,
    grepCalls,
    editCalls,
    testRuns,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
