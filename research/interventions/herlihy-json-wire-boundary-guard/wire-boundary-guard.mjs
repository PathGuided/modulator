// $0-LLM (<2ms) Herlihy & Liskov (1982 TOPLAS) JSON Wire-Boundary Representation Guard
// Targets src/adapters/pi/pi-hooks.mjs (onToolResult post-edit/write !isError pipeline at lines 1590-1645),
// detecting non-JSON-idempotent runtime values (Set, Map, BigInt, Date, RegExp, Uint8Array, non-toJSON class instances)
// introduced in exported producers whose untouched direct/barrel-aliased consumers cross JSON.stringify / JSON.parse / .json() boundaries.

const BUILTIN_CTOR_EXCLUDE = new Set([
  'Set',
  'Map',
  'Date',
  'RegExp',
  'Uint8Array',
  'Array',
  'Object',
  'Number',
  'String',
  'Boolean',
  'Promise',
  'URL',
]);

function resolveRelativePath(rel, fromFile) {
  if (!rel.startsWith('.')) return rel;
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
  const parts = `${dir}/${rel}`.split('/');
  const out = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function extractBalancedBlock(text, openBraceIdx) {
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(openBraceIdx, i + 1);
    }
  }
  return text.slice(openBraceIdx);
}

function collectNonToJsonWorkspaceClasses(workspaceFiles) {
  const nonJsonClasses = new Set();
  for (const raw of Object.values(workspaceFiles)) {
    const src = String(raw ?? '');
    for (const m of src.matchAll(/\bclass\s+([A-Z][A-Za-z0-9_$]*)\s*(?:extends\s+[A-Za-z0-9_$]+\s*)?\{/g)) {
      const clsName = m[1];
      if (clsName.endsWith('Error')) continue;
      const braceIdx = m.index + m[0].lastIndexOf('{');
      const body = extractBalancedBlock(src, braceIdx);
      if (!/\btoJSON\s*\(/.test(body)) {
        nonJsonClasses.add(clsName);
      }
    }
  }
  return nonJsonClasses;
}

export function extractExportedWireProfiles(sourceText, nonJsonClasses = new Set()) {
  const profiles = new Map();
  const src = String(sourceText ?? '');
  const fnRx =
    /export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{|export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/g;

  for (const m of src.matchAll(fnRx)) {
    const fnName = m[1] || m[2];
    const braceIdx = m.index + m[0].lastIndexOf('{');
    const body = extractBalancedBlock(src, braceIdx);

    const wireTypes = new Set();
    if (/\bnew\s+Set\s*\(/.test(body)) wireTypes.add('Set');
    if (/\bnew\s+Map\s*\(/.test(body)) wireTypes.add('Map');
    if (/\bBigInt\s*\(|\b\d+n\b/.test(body)) wireTypes.add('BigInt');
    if (/\bnew\s+Date\s*\(/.test(body)) wireTypes.add('Date');
    if (/\bnew\s+RegExp\s*\(/.test(body)) wireTypes.add('RegExp');
    if (/\bnew\s+Uint8Array\s*\(|\bUint8Array\.from\s*\(/.test(body)) wireTypes.add('Uint8Array');

    for (const cm of body.matchAll(/\bnew\s+([A-Z][A-Za-z0-9_$]*)\s*\(/g)) {
      const cls = cm[1];
      const prefix = body.slice(Math.max(0, cm.index - 10), cm.index);
      if (/\bthrow\s+$/.test(prefix)) continue;
      if (cls.endsWith('Error')) {
        wireTypes.add('ErrorObject');
      } else if (!BUILTIN_CTOR_EXCLUDE.has(cls) && nonJsonClasses.has(cls)) {
        wireTypes.add(`ClassInstance:${cls}`);
      }
    }

    profiles.set(fnName, { fnName, wireTypes: [...wireTypes].sort() });
  }
  return profiles;
}

function findTransitiveConsumers(editedPath, fnName, workspaceFiles) {
  const providerSymbols = new Map();
  providerSymbols.set(editedPath, new Set([fnName]));

  // Hop 1: barrel re-exports (`export { fn as alias } from ...` or `export * from ...`)
  for (const [p, raw] of Object.entries(workspaceFiles)) {
    if (!p.endsWith('.mjs') || p === editedPath) continue;
    const src = String(raw ?? '');
    for (const m of src.matchAll(/export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveRelativePath(m[2], p);
      if (target !== editedPath) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && sm[1] === fnName) {
          if (!providerSymbols.has(p)) providerSymbols.set(p, new Set());
          providerSymbols.get(p).add(sm[2] || sm[1]);
        }
      }
    }
    for (const m of src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveRelativePath(m[1], p);
      if (target === editedPath) {
        if (!providerSymbols.has(p)) providerSymbols.set(p, new Set());
        providerSymbols.get(p).add(fnName);
      }
    }
  }

  // Hop 1 & 2 non-test module imports
  const consumers = [];
  for (const [p, raw] of Object.entries(workspaceFiles).sort()) {
    if (!p.endsWith('.mjs') || p === editedPath) continue;
    if (p.startsWith('tests/') || p.endsWith('.test.mjs') || p.endsWith('.unit.mjs')) continue;
    const src = String(raw ?? '');
    const localAliases = new Set();

    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveRelativePath(m[2], p);
      const exportedSet = providerSymbols.get(target);
      if (!exportedSet) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = spec.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (sm && exportedSet.has(sm[1])) {
          localAliases.add(sm[2] || sm[1]);
        }
      }
    }
    if (localAliases.size > 0) {
      consumers.push({ path: p, localNames: [...localAliases], source: src });
    }
  }
  return consumers;
}

function hasJsonStringifyReplacer(source) {
  for (const m of String(source ?? '').matchAll(/\bJSON\.stringify\s*\(/g)) {
    const openIdx = m.index + m[0].lastIndexOf('(');
    let depth = 0;
    let inStr = null;
    let esc = false;
    for (let i = openIdx; i < source.length; i++) {
      const ch = source[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inStr = ch;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth--;
        if (depth === 0) break;
      } else if (ch === ',' && depth === 1) {
        return true;
      }
    }
  }
  return false;
}

function isSinkAlreadyAdapted(source, wireType) {
  const hasJsonReplacer = hasJsonStringifyReplacer(source);
  if (wireType === 'Set') {
    return (
      hasJsonReplacer ||
      /\bArray\.from\s*\(/.test(source) ||
      /\[\s*\.\.\./.test(source) ||
      /\binstanceof\s+Set\b/.test(source)
    );
  }
  if (wireType === 'Map') {
    return (
      hasJsonReplacer ||
      /\bObject\.fromEntries\s*\(/.test(source) ||
      /\bArray\.from\s*\(/.test(source) ||
      /\[\s*\.\.\./.test(source) ||
      /\binstanceof\s+Map\b/.test(source)
    );
  }
  if (wireType === 'BigInt') {
    return (
      hasJsonReplacer ||
      /typeof\s+[^=]+===\s*['"]bigint['"]/.test(source) ||
      /\.toString\s*\(\s*\)/.test(source)
    );
  }
  if (wireType === 'Date') {
    return /\bnew\s+Date\s*\(/.test(source) || /\.toISOString\s*\(\s*\)/.test(source);
  }
  if (wireType === 'Uint8Array') {
    return hasJsonReplacer || /\bArray\.from\s*\(/.test(source) || /\bnew\s+Uint8Array\s*\(/.test(source);
  }
  if (wireType === 'RegExp') {
    return /\.source\b/.test(source) || /\bnew\s+RegExp\s*\(/.test(source);
  }
  if (wireType.startsWith('ClassInstance:')) {
    const cls = wireType.split(':')[1];
    return new RegExp(`\\bnew\\s+${cls}\\s*\\(|\\bfromJSON\\b`).test(source) || hasJsonReplacer;
  }
  return hasJsonReplacer;
}

function describeWireHazard(wireType) {
  if (wireType === 'Set') return '`new Set(...)` silently serializes to `"{}"` under `JSON.stringify`';
  if (wireType === 'Map') return '`new Map(...)` silently serializes to `"{}"` under `JSON.stringify`';
  if (wireType === 'BigInt') return '`BigInt` throws `TypeError: Do not know how to serialize a BigInt` in `JSON.stringify`';
  if (wireType === 'Date') return '`Date` turns into an ISO string across `JSON.stringify -> JSON.parse`, losing `Date.prototype` methods';
  if (wireType === 'Uint8Array') return '`Uint8Array` serializes to an index-keyed plain object `{"0":...}` across `JSON.stringify -> JSON.parse`, losing typed-array methods';
  if (wireType === 'RegExp') return '`RegExp` silently serializes to `"{}"` under `JSON.stringify`';
  if (wireType.startsWith('ClassInstance:')) {
    const cls = wireType.split(':')[1];
    return `\`new ${cls}(...)\` (no \`toJSON()\`) loses \`${cls}.prototype\` methods after \`JSON.parse\``;
  }
  return `\`${wireType}\` is not JSON-idempotent across \`JSON.stringify -> JSON.parse\``;
}

export function detectWireBoundaryHazards({
  editedPath,
  prevContent,
  nextContent,
  workspaceFiles,
}) {
  if (!editedPath || !editedPath.endsWith('.mjs') || editedPath.startsWith('tests/')) {
    return null;
  }

  const nonJsonClasses = collectNonToJsonWorkspaceClasses(workspaceFiles);
  const preProfiles = extractExportedWireProfiles(prevContent, nonJsonClasses);
  const postProfiles = extractExportedWireProfiles(nextContent, nonJsonClasses);

  for (const [fnName, post] of postProfiles.entries()) {
    const pre = preProfiles.get(fnName);
    const preTypes = pre ? pre.wireTypes : [];
    const addedTypes = post.wireTypes.filter((t) => !preTypes.includes(t));
    if (addedTypes.length === 0) continue;

    const primaryType = addedTypes[0];
    const consumers = findTransitiveConsumers(editedPath, fnName, workspaceFiles);
    const sinkSites = [];

    for (const consumer of consumers) {
      if (!/\bJSON\.stringify\s*\(|\bJSON\.parse\s*\(|\bResponse\.json\s*\(|\bres\.json\s*\(/.test(consumer.source)) {
        continue;
      }
      if (isSinkAlreadyAdapted(consumer.source, primaryType)) {
        continue;
      }
      const lines = consumer.source.split(/\r?\n/);
      const hitLines = [];
      for (let i = 0; i < lines.length; i++) {
        if (
          /\bJSON\.stringify\b|\bJSON\.parse\b|\bResponse\.json\b|\bres\.json\b/.test(lines[i]) ||
          consumer.localNames.some((alias) => lines[i].includes(`${alias}(`))
        ) {
          hitLines.push({ line: i + 1, text: lines[i].trim() });
        }
      }
      if (hitLines.length > 0) {
        sinkSites.push({
          path: consumer.path,
          localAlias: consumer.localNames[0],
          firstLine: hitLines[0].line,
          excerpts: hitLines.slice(0, 3),
        });
      }
    }

    if (sinkSites.length === 0) continue;

    const dedupKey = `${editedPath}:${fnName}:${primaryType}:${sinkSites.map((s) => s.path).join(',')}`;
    return {
      editedPath,
      fnName,
      wireType: primaryType,
      hazardSummary: describeWireHazard(primaryType),
      sinkSites,
      dedupKey,
    };
  }

  return null;
}

export function buildWireBoundaryNote({
  editedPath,
  prevContent,
  nextContent,
  workspaceFiles,
  arm,
  seenKeys,
  deliveriesCount,
}) {
  if (arm === 'stock-edit-hook' || (deliveriesCount ?? 0) >= 4) return null;

  const hazard = detectWireBoundaryHazards({
    editedPath,
    prevContent,
    nextContent,
    workspaceFiles,
  });
  if (!hazard) return null;
  if (seenKeys && seenKeys.has(hazard.dedupKey)) return null;

  if (arm === 'matched-trigger-wire-json-prose') {
    return {
      key: hazard.dedupKey,
      sinkCount: hazard.sinkSites.length,
      text: `[Modulator] Returned values from this edit may cross JSON serialization, HTTP response, or cache round-trip boundaries where \`Set\`, \`Map\`, \`BigInt\`, \`Date\`, or class instances lose fidelity or throw. Audit downstream consumers across the repository to ensure wire/cache serialization round-trips safely.`,
    };
  }

  if (arm === 'herlihy-wire-boundary-sink-slice') {
    const out = [
      `[modulator: wire-serialization-boundary] \`${hazard.fnName}\` (${hazard.editedPath}) introduced ${hazard.hazardSummary}, reaching ${hazard.sinkSites.length} unadapted JSON wire/cache consumer(s):`,
    ];
    for (const sink of hazard.sinkSites.slice(0, 4)) {
      const joined = sink.excerpts.map((e) => `L${e.line}: ${e.text}`).join(' | ');
      out.push(`  - ${sink.path}:${sink.firstLine} (via \`${sink.localAlias}\`): ${joined}`);
    }
    return {
      key: hazard.dedupKey,
      sinkCount: hazard.sinkSites.length,
      text: out.join('\n'),
    };
  }

  return null;
}
