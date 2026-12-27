// Deterministic $0-LLM Post-Edit Caller-Impact Radar Transform
// Prototype enrichment for src/adapters/pi/pi-hooks.mjs & src/detectors/universal-build.mjs
// Triggered ONLY when diff on the edited file alters an `export` declaration line.

import { posix } from 'node:path';

const RE_EXPORT_DECL_LINE =
  /^\s*export\s+(?:async\s+function|function|class|const|let|var)\s+([A-Za-z0-9_$]+)\b(.*)$/;

function extractExportSignatures(source) {
  const map = new Map();
  for (const line of String(source ?? '').split('\n')) {
    const m = line.match(RE_EXPORT_DECL_LINE);
    if (m) {
      map.set(m[1], line.trim());
    }
  }
  return map;
}

/**
 * Pure diff detector: returns exported symbol names whose `export` declaration header line
 * was modified, added, or removed between `prevContent` and `nextContent`.
 */
export function detectModifiedExportSymbols(prevContent, nextContent) {
  const before = extractExportSignatures(prevContent);
  const after = extractExportSignatures(nextContent);
  const changed = [];
  for (const [sym, prevLine] of before.entries()) {
    if (after.get(sym) !== prevLine) changed.push(sym);
  }
  return changed;
}

/**
 * Resolve direct imports AND 1-hop barrel re-exports (`export { sym as alias } from './...'`)
 * across untouched workspace files to locate exact untouched call sites.
 */
export function scanUntouchedCallSites(editedPath, symbol, files, touchedPaths) {
  // 1. Find barrel files that re-export `symbol` from `editedPath`
  //    Map: modulePath -> exportedName representing `symbol`
  const providerModules = new Map([[editedPath, new Set([symbol])]]);

  for (const [fp, src] of Object.entries(files)) {
    if (fp === editedPath) continue;
    for (const m of src.matchAll(/^\s*export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
      const target = posix.normalize(posix.join(posix.dirname(fp), m[2]));
      if (target !== editedPath) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && sm[1] === symbol) {
          if (!providerModules.has(fp)) providerModules.set(fp, new Set());
          providerModules.get(fp).add(sm[2] || sm[1]);
        }
      }
    }
  }

  // 2. Scan untouched workspace non-test source files importing from any providerModule
  const hits = [];
  for (const fp of Object.keys(files).sort()) {
    if (fp === editedPath || touchedPaths.has(fp) || fp.startsWith('tests/')) continue;
    const src = files[fp];
    const localAliases = [];
    for (const m of src.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
      const target = posix.normalize(posix.join(posix.dirname(fp), m[2]));
      const exportedSet = providerModules.get(target);
      if (!exportedSet) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && exportedSet.has(sm[1])) {
          localAliases.push({
            localName: sm[2] || sm[1],
            viaBarrel: target !== editedPath ? target : null,
          });
        }
      }
    }
    if (localAliases.length === 0) continue;

    const lines = src.split('\n');
    for (const { localName, viaBarrel } of localAliases) {
      const rxCall = new RegExp(`\\b${localName}\\s*\\(`);
      lines.forEach((ln, idx) => {
        if (/^\s*(?:import|export)\b/.test(ln)) return;
        if (rxCall.test(ln)) {
          const aliasNote =
            localName !== symbol || viaBarrel
              ? ` [imported${viaBarrel ? ` via ${viaBarrel}` : ''}${localName !== symbol ? ` as '${localName}'` : ''}]`
              : '';
          hits.push(`  - ${fp}:${idx + 1}: ${ln.trim()}${aliasNote}`);
        }
      });
    }
  }
  return hits;
}

export function buildEditToolResponse({ arm, path, prevContent, nextContent, files, touchedPaths }) {
  const baseAck = `Applied edit in ${path}.`;
  if (arm === 'stock-edit-ack') return baseAck;

  const modifiedExports = detectModifiedExportSymbols(prevContent, nextContent);
  if (modifiedExports.length === 0) return baseAck;

  if (arm === 'generic-caller-check-reminder') {
    return `${baseAck}\n[Modulator] You modified an exported declaration (${modifiedExports.join(', ')}); remember to search for and update all callers across the repository before finishing.`;
  }

  if (arm === 'deterministic-caller-impact-radar') {
    const blocks = [baseAck];
    for (const sym of modifiedExports.slice(0, 2)) {
      const sites = scanUntouchedCallSites(path, sym, files, touchedPaths);
      if (sites.length > 0) {
        const capped = sites.slice(0, 8);
        blocks.push(
          `[Modulator] Export '${sym}' signature/contract changed — ${sites.length} untouched call site(s) in sibling files:\n${capped.join('\n')}`,
        );
      }
    }
    return blocks.join('\n');
  }

  throw new Error(`Unknown arm: ${arm}`);
}
