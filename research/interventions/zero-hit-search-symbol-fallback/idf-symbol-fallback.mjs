// Deterministic $0-LLM Spärck-Jones IDF Morphological Sub-Token Zero-Hit Grep Fallback
// Prototype transform for src/detectors/universal-build.mjs & src/transforms/
// Pure, zero external dependencies, zero I/O, $0 LLM tokens.

const STOPWORDS = new Set([
  'src',
  'mjs',
  'test',
  'tests',
  'export',
  'import',
  'from',
  'function',
  'async',
  'const',
  'let',
  'var',
  'class',
  'return',
  'get',
  'set',
  'calc',
  'compute',
  'build',
  'make',
  'create',
  'handle',
  'process',
  'check',
  'verify',
  'validate',
  'format',
  'render',
  'parse',
  'resolve',
  'update',
  'value',
  'data',
  'item',
  'items',
  'list',
  'true',
  'false',
  'null',
]);

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const raw = text.replace(/\r\n/g, '\n').split('\n');
  if (raw.length > 1 && raw.at(-1) === '') raw.pop();
  return raw;
}

/**
 * Decompound camelCase / PascalCase / snake_case / kebab-case / regex queries into
 * normalized sub-tokens (`len >= 3`) and 4-char morphological stems.
 */
export function decomposeMorphologicalTerms(rawText) {
  const deCamel = String(rawText ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  const words = deCamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));

  const exactTokens = new Set();
  const stems = new Set();
  for (const w of words) {
    exactTokens.add(w);
    stems.add(w.length >= 4 ? w.slice(0, 4) : w);
  }
  return { exactTokens, stems };
}

const RE_TOP_SYMBOL =
  /^\s*export\s+(?:async\s+function|function|class|const|let|var)\s+([A-Za-z0-9_$]+)\s*([^\n{;]*)/;

/**
 * Index all top-level exported symbol declarations across workspace files with Spärck-Jones IDF weights.
 */
export function buildIdfSymbolIndex(files) {
  const docs = [];
  for (const fp of Object.keys(files).sort()) {
    const lines = splitLines(files[fp]);
    lines.forEach((ln, idx) => {
      const m = ln.match(RE_TOP_SYMBOL);
      if (!m) return;
      const symName = m[1];
      const signature = ln.trim().replace(/\s*\{\s*$/, '');
      const { exactTokens, stems } = decomposeMorphologicalTerms(`${fp} ${symName} ${m[2]}`);
      docs.push({
        file: fp,
        lineNo: idx + 1,
        symbol: symName,
        signature,
        exactTokens,
        stems,
      });
    });
  }

  const df = new Map();
  for (const d of docs) {
    for (const st of d.stems) {
      df.set(st, (df.get(st) ?? 0) + 1);
    }
  }

  const nDocs = Math.max(1, docs.length);
  const idf = new Map();
  for (const [st, count] of df.entries()) {
    idf.set(st, Math.log(1 + nDocs / count));
  }

  return { docs, idf };
}

/**
 * Execute case-sensitive ripgrep-style `grep_files` across workspace files and apply the arm's
 * zero-hit fallback ONLY when `hits.length === 0`.
 */
export function executeGrepForArm({ arm, pattern, files, topK = 8 }) {
  const pat = String(pattern ?? '');
  let rx;
  try {
    rx = new RegExp(pat);
  } catch {
    rx = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }

  const hits = [];
  const filePaths = Object.keys(files).sort();
  for (const fp of filePaths) {
    splitLines(files[fp]).forEach((ln, idx) => {
      if (rx.test(ln)) hits.push(`${fp}:${idx + 1}: ${ln.trim()}`);
    });
  }

  if (hits.length > 0) {
    return { zeroHit: false, text: hits.slice(0, 60).join('\n') };
  }

  const baseMiss = `No matches found for pattern '${pat}'.`;
  if (arm === 'bare-zero-hit-grep') {
    return { zeroHit: true, text: baseMiss };
  }

  if (arm === 'zero-hit-file-tree-fallback') {
    return {
      zeroHit: true,
      text: `${baseMiss}\n[Modulator] Workspace file tree (${filePaths.length} files):\n  ${filePaths.join('\n  ')}`,
    };
  }

  if (arm === 'idf-subtoken-symbol-fallback') {
    const query = decomposeMorphologicalTerms(pat);
    if (query.stems.size === 0) {
      return {
        zeroHit: true,
        text: `${baseMiss}\n[Modulator] Workspace file tree (${filePaths.length} files):\n  ${filePaths.join('\n  ')}`,
      };
    }

    const { docs, idf } = buildIdfSymbolIndex(files);
    const scored = [];
    for (const d of docs) {
      let score = 0;
      const matchedStems = [];
      for (const qStem of query.stems) {
        if (d.stems.has(qStem)) {
          const w = idf.get(qStem) ?? 1.0;
          // Bonus when a full subtoken matches identically
          const hasExact = [...query.exactTokens].some(
            (qt) => qt.startsWith(qStem) && d.exactTokens.has(qt),
          );
          score += hasExact ? w * 1.25 : w;
          matchedStems.push(qStem);
        }
      }
      if (score > 0) {
        scored.push({ doc: d, score, matchedStems });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.doc.file.localeCompare(b.doc.file));
    if (scored.length === 0) {
      return {
        zeroHit: true,
        text: `${baseMiss}\n[Modulator] Zero sub-token symbol matches; workspace files (${filePaths.length}):\n  ${filePaths.join('\n  ')}`,
      };
    }

    const rows = scored
      .slice(0, topK)
      .map(
        (s) =>
          `  - ${s.doc.file}:${s.doc.lineNo}: ${s.doc.signature}  [idf=${s.score.toFixed(2)}; stems: ${s.matchedStems.join(', ')}]`,
      );
    return {
      zeroHit: true,
      text: `${baseMiss}\n[Modulator] Zero exact matches — top Spärck-Jones IDF morphological symbol candidates:\n${rows.join('\n')}`,
    };
  }

  throw new Error(`Unknown arm: ${arm}`);
}
