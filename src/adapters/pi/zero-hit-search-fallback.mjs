// Deterministic $0-LLM (<4ms) Spärck-Jones IDF Morphological Sub-Token Zero-Hit Search Fallback.
// Fires strictly when a `grep` lookup tool call or `rg` / `grep` shell search returns zero matches,
// ranking workspace top-level declarations by IDF-weighted morphological sub-tokens so marathoner
// builders do not burn turns guessing symbol naming variants.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isTestFilePath } from '../../habit-guards.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'dist', 'build', 'target',
  '.next', '.nuxt', '.cache', 'vendor', 'coverage', 'tmp', '.venv', 'venv', '__pycache__',
]);
const SOURCE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.ex', '.exs',
]);
const MAX_SCAN_FILES = 300;
const MAX_SCAN_BYTES = 160 * 1024;

const STOPWORDS = new Set([
  'src', 'lib', 'mjs', 'cjs', 'tsx', 'jsx', 'test', 'tests', 'export', 'import', 'from',
  'function', 'async', 'const', 'let', 'var', 'class', 'interface', 'type', 'def', 'pub',
  'fn', 'func', 'return', 'get', 'set', 'calc', 'compute', 'build', 'make', 'create',
  'handle', 'process', 'check', 'verify', 'validate', 'format', 'render', 'parse',
  'resolve', 'update', 'value', 'data', 'item', 'items', 'list', 'true', 'false', 'null',
]);

const RE_DECLARATION =
  /^\s*(?:export\s+(?:default\s+)?(?:async\s+function|function|class|const|let|var|interface|type|enum)|pub(?:\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait)|func\s+(?:\([^)]+\)\s*)?|def\s+|defp\s+|class\s+)\s*([A-Za-z_][A-Za-z0-9_$!?]*)\s*([^\n{;]*)/;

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

function collectSourceFiles(cwd) {
  const files = [];
  const stack = [''];
  while (stack.length > 0 && files.length < MAX_SCAN_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
        continue;
      }
      if (!ent.isFile() || !SOURCE_EXTS.has(extname(ent.name).toLowerCase())) continue;
      if (isTestFilePath(rel)) continue;
      const abs = join(cwd, rel);
      try {
        const st = lstatSync(abs);
        if (st.size > MAX_SCAN_BYTES) continue;
        const text = readFileSync(abs, 'utf8');
        if (!text.includes('\u0000')) files.push([rel, text]);
      } catch {
        continue;
      }
      if (files.length >= MAX_SCAN_FILES) break;
    }
  }
  return files;
}

export function extractZeroHitSearchQuery({ toolName, inputObj = {}, command = '', exitCode = null, rawText = '', isError = false }) {
  const trimmed = String(rawText ?? '').trim();
  if (toolName === 'grep') {
    if (isError) return null;
    if (trimmed && !/^no matches?\b|^0 matches?\b/i.test(trimmed)) return null;
    const pat = inputObj.pattern ?? inputObj.query ?? '';
    return typeof pat === 'string' && pat.trim().length >= 3 ? pat.trim() : null;
  }
  // Pi appends an exit status to empty shell results. Keep any actual diagnostic disqualifying.
  const output = trimmed === 'Exit code 1' ? '' : trimmed.replace(/(?:^|\r?\n)Command exited with code 1$/, '').trimEnd();
  if (toolName === 'bash' && exitCode === 1 && (!output || /^\(no output\)$/i.test(output))) {
    const cmd = String(command ?? '').trim();
    if (/[\n;&|]/.test(cmd)) return null;
    const m = /^(?:rg|ripgrep|grep|git\s+grep)\b(.*)$/.exec(cmd);
    if (!m) return null;
    const args = [];
    for (const tok of m[1].matchAll(/'([^']+)'|"([^"]+)"|(\S+)/g)) {
      const val = tok[1] ?? tok[2] ?? tok[3] ?? '';
      if (!val || val.startsWith('-')) continue;
      args.push(val);
    }
    const pat = args[0] ?? '';
    return pat.length >= 3 ? pat : null;
  }
  return null;
}

export function buildZeroHitSearchFallbackNote(cwd, query, topK = 6) {
  if (!cwd || typeof query !== 'string' || query.trim().length < 3) return null;
  const parsedQuery = decomposeMorphologicalTerms(query);
  if (parsedQuery.stems.size === 0) return null;

  const files = collectSourceFiles(cwd);
  if (files.length === 0) return null;

  const docs = [];
  for (const [rel, text] of files) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(RE_DECLARATION);
      if (!m) continue;
      const symName = m[1];
      const signature = lines[i].trim().replace(/\s*\{\s*$/, '').slice(0, 120);
      const { exactTokens, stems } = decomposeMorphologicalTerms(`${rel} ${symName} ${m[2]}`);
      docs.push({ file: rel, lineNo: i + 1, symbol: symName, signature, exactTokens, stems });
    }
  }
  if (docs.length === 0) return null;

  const df = new Map();
  for (const d of docs) {
    for (const st of d.stems) df.set(st, (df.get(st) ?? 0) + 1);
  }
  const nDocs = docs.length;
  const scored = [];
  for (const d of docs) {
    let score = 0;
    const matchedStems = [];
    for (const qStem of parsedQuery.stems) {
      if (d.stems.has(qStem)) {
        const idf = Math.log(1 + nDocs / (df.get(qStem) ?? 1));
        const hasExact = [...parsedQuery.exactTokens].some((qt) => qt.startsWith(qStem) && d.exactTokens.has(qt));
        score += hasExact ? idf * 1.25 : idf;
        matchedStems.push(qStem);
      }
    }
    if (score > 0) scored.push({ doc: d, score, matchedStems });
  }
  if (scored.length === 0) return null;

  scored.sort((a, b) => b.score - a.score || a.doc.file.localeCompare(b.doc.file));
  const rows = scored
    .slice(0, topK)
    .map((s) => `  - ${s.doc.file}:${s.doc.lineNo}: ${s.doc.signature}`);
  return {
    key: query.trim(),
    text: `[Zero-hit search symbol candidates for ${JSON.stringify(query)}]\n${rows.join('\n')}`,
  };
}
