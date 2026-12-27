// $0-LLM (<3ms) Amdahl Serial-Lookup Graph-Frontier Prefetcher
// Targets src/habit-guards.mjs (formatSerialLookupInventoryStop lines 559-571,
// nextSerialStreak lines 584-594, checkSerialLookup lines 662-669)
// and src/detectors/universal-build.mjs (single_lookup_streak lines 317-342).

const LOOKUP_TOOL_NAMES = new Set(['find_files', 'grep_files', 'read_file']);

export function isSingleLookupTurn(actList) {
  return Array.isArray(actList) && actList.length === 1 && LOOKUP_TOOL_NAMES.has(actList[0]?.tool);
}

export function formatStockSerialLookupInventoryStop(checkoutFiles, declaredWrites = []) {
  const top = checkoutFiles.slice(0, 40);
  const filesLine = top.length > 0 ? top.join(', ') : '(empty checkout)';
  const writesLine =
    Array.isArray(declaredWrites) && declaredWrites.length > 0
      ? declaredWrites.join(', ')
      : '(none declared)';
  return [
    `[env] Checkout files (relative paths): ${filesLine}`,
    `Target files: ${writesLine}`,
    '[batching-stop] STOP single-call lookup turns — existing checkout files are listed above. Batch 2+ parallel read/grep calls in your next turn, OR proceed directly to editing or running tests.',
  ].join('\n');
}

function resolveRelativeImport(fromPath, spec, workspaceFiles) {
  if (!spec.startsWith('.')) return null;
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '.';
  const parts = `${dir}/${spec}`.split('/');
  const out = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  const candidate = out.join('/');
  return Object.hasOwn(workspaceFiles, candidate) ? candidate : null;
}

export function buildImportGraph(workspaceFiles) {
  const importsOf = new Map();
  const importersOf = new Map();
  const mjsFiles = Object.keys(workspaceFiles)
    .filter((f) => f.endsWith('.mjs'))
    .sort();

  for (const f of mjsFiles) {
    importsOf.set(f, new Set());
    importersOf.set(f, new Set());
  }

  const importRe = /^\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  for (const f of mjsFiles) {
    const src = workspaceFiles[f];
    importRe.lastIndex = 0;
    let m;
    while ((m = importRe.exec(src)) !== null) {
      const target = resolveRelativeImport(f, m[1], workspaceFiles);
      if (target && target !== f) {
        importsOf.get(f).add(target);
        importersOf.get(target).add(f);
      }
    }
  }

  return { importsOf, importersOf, mjsFiles };
}

export function extractCompactModulePreview(content, maxLines = 18) {
  const lines = String(content ?? '').split('\n');
  if (lines.length <= maxLines) {
    return lines.map((ln, idx) => `  ${String(idx + 1).padStart(3)}: ${ln}`).join('\n');
  }
  const selected = [];
  for (let i = 0; i < lines.length && selected.length < maxLines; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    selected.push(`  ${String(i + 1).padStart(3)}: ${lines[i]}`);
  }
  return selected.slice(0, maxLines).join('\n');
}

export function computeUnreadGraphFrontier({
  workspaceFiles,
  readFiles,
  grepHitFiles,
  maxPreviewFiles = 3,
}) {
  const { importsOf, importersOf, mjsFiles } = buildImportGraph(workspaceFiles);
  const seeds =
    readFiles.size > 0
      ? [...readFiles].filter((f) => importsOf.has(f))
      : [...grepHitFiles].filter((f) => importsOf.has(f));

  const unreadImports = [];
  const unreadImporters = [];
  const unreadTests = [];
  const seen = new Set(readFiles);

  const pushUnique = (bucket, f) => {
    if (!seen.has(f)) {
      seen.add(f);
      bucket.push(f);
    }
  };

  // If seeds came only from grep hits (not yet opened via read_file), include the top grep-hit source files first!
  if (readFiles.size === 0 && grepHitFiles.size > 0) {
    for (const gf of grepHitFiles) {
      if (!gf.startsWith('tests/') && importsOf.has(gf)) pushUnique(unreadImports, gf);
    }
  }

  for (const s of seeds) {
    for (const imp of importsOf.get(s) ?? []) {
      if (imp.startsWith('tests/')) pushUnique(unreadTests, imp);
      else pushUnique(unreadImports, imp);
      // Also include 2nd-hop direct imports of direct imports if 1-hop is small
      for (const imp2 of importsOf.get(imp) ?? []) {
        if (!imp2.startsWith('tests/')) pushUnique(unreadImports, imp2);
      }
    }
    for (const caller of importersOf.get(s) ?? []) {
      if (caller.startsWith('tests/')) pushUnique(unreadTests, caller);
      else if (caller !== 'src/index.mjs') pushUnique(unreadImporters, caller);
    }
  }

  // Fallback if agent ran 2 zero-hit lookups before touching any domain file
  if (unreadImports.length === 0 && unreadImporters.length === 0 && unreadTests.length === 0) {
    for (const f of mjsFiles) {
      if (f.startsWith('tests/') && f.endsWith('.unit.mjs')) pushUnique(unreadTests, f);
      else if (f === 'src/index.mjs') pushUnique(unreadImports, f);
    }
  }

  const ordered = [...unreadImports, ...unreadImporters, ...unreadTests];
  return {
    seeds,
    orderedFrontier: ordered,
    previewTargets: ordered.slice(0, maxPreviewFiles),
  };
}

export function buildSerialLookupGuardNote({
  arm,
  serialStreak,
  streakAlreadyFired,
  workspaceFiles,
  readFiles,
  grepHitFiles,
}) {
  if (streakAlreadyFired) return null;
  const allFilesSorted = Object.keys(workspaceFiles).sort();

  if (arm === 'stock-streak3-alphabetical-stop') {
    if (serialStreak < 3) return null;
    return {
      fired: true,
      frontierFilesShown: 0,
      note: formatStockSerialLookupInventoryStop(allFilesSorted),
    };
  }

  if (arm === 'early-streak2-batching-prose') {
    if (serialStreak < 2) return null;
    return {
      fired: true,
      frontierFilesShown: 0,
      note: formatStockSerialLookupInventoryStop(allFilesSorted),
    };
  }

  if (arm === 'amdahl-unread-frontier-prefetch-slice') {
    if (serialStreak < 2) return null;
    const { seeds, orderedFrontier, previewTargets } = computeUnreadGraphFrontier({
      workspaceFiles,
      readFiles,
      grepHitFiles,
      maxPreviewFiles: 3,
    });
    const seedLabel = seeds.length > 0 ? seeds.join(', ') : 'workspace entrypoints';
    const blocks = [
      `[amdahl-frontier-prefetch] 2 consecutive single-call lookups detected. Unread ESM import/caller frontier around (${seedLabel}): ${orderedFrontier.join(', ') || '(none)'}`,
    ];
    for (const target of previewTargets) {
      blocks.push(`--- Unread Frontier Preview: ${target} ---\n${extractCompactModulePreview(workspaceFiles[target], 18)}`);
    }
    blocks.push(
      '[batching-stop] STOP single-call lookup turns — batch 2+ parallel read_file or edit_file calls across the unread frontier modules above in your next turn.',
    );
    return {
      fired: true,
      frontierFilesShown: previewTargets.length,
      previewTargets,
      note: blocks.join('\n'),
    };
  }

  return null;
}
