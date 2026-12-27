// Opt-in cross-model second look for `modulator-harness build --second-look`.
// After the self-review passes, one tool-less request to another model names the
// parts of the spec or task most likely to hide a remaining defect. The builder
// gets them as a targeted check, not as findings, and the build never waits on it.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import { clipText } from '../adapters/pi/isolated-review.mjs';
import { isTestFilePath } from '../habit-guards.mjs';
import { hangupStopsRun } from '../hangup.mjs';

// Larger specs and changes skip the second look cleanly.
export const SECOND_LOOK_MAX_CHARS = 600_000;
export const SECOND_LOOK_TIMEOUT_MS = 180_000;
// Marks the message in a saved session, so `continue` does not ask twice.
export const SECOND_LOOK_MARK = '[modulator second-look]';
const MAX_PICKS = 3;
const CONE_MAX_LINES = 55;
const CONE_MAX_FILES = 400;
const CONE_MAX_FILE_BYTES = 256 * 1024;
const CONE_SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.next', '.nuxt', '.cache', '.turbo', '.venv', 'venv',
  'node_modules', '_build', 'deps', 'dist', 'build', 'target', 'coverage', 'vendor', '__pycache__',
]);
const RE_CONE_SOURCE = /\.(?:[cm]?[jt]sx?|exs?|py|go|rs)$/i;
const CONE_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'return', 'throw', 'try', 'catch',
  'const', 'let', 'var', 'function', 'class', 'new', 'typeof', 'instanceof', 'require', 'module', 'exports',
]);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CONE_FALLBACK_MAX_VISITS = 800;

function collectConeFiles(cwd, { rank = null, maxVisits = Infinity } = {}) {
  const root = resolve(cwd);
  const files = [];
  const queue = [root];
  let visits = 0;
  while (queue.length > 0 && files.length < CONE_MAX_FILES) {
    if (rank) {
      if (visits >= maxVisits) break;
      queue.sort((a, b) => rank(relative(root, b).split(sep)) - rank(relative(root, a).split(sep)));
    }
    visits += 1;
    const dir = queue.shift();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subdirs = [];
    for (const entry of entries) {
      if (files.length >= CONE_MAX_FILES) break;
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!CONE_SKIP_DIRS.has(entry.name)) subdirs.push(full);
      } else if (entry.isFile() && RE_CONE_SOURCE.test(entry.name)) {
        const rel = relative(root, full).split(sep).join('/');
        if (isTestFilePath(rel)) continue;
        try {
          if (lstatSync(full).size <= CONE_MAX_FILE_BYTES) files.push({ rel, full });
        } catch {
          // skip unreadable
        }
      }
    }
    queue.push(...subdirs);
  }
  return files;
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

/**
 * Extract a bounded, deterministic 1-hop interface slice (`<= maxLines`) for a
 * tool-less second look: untouched workspace callers of modified exports and
 * signatures/returns of untouched local dependencies imported by modified files.
 */
export function extractInterfaceCone(cwd, diff, { maxLines = CONE_MAX_LINES } = {}) {
  if (!cwd || typeof diff !== 'string' || !diff.trim() || maxLines <= 0) return '';
  const changedPaths = changedSourcePathsFromDiff(diff);
  if (!changedPaths.length) return '';

  let allFiles = collectConeFiles(cwd);
  if (
    changedPaths.length === 1 &&
    allFiles.length === CONE_MAX_FILES &&
    !allFiles.some((f) => f.rel === changedPaths[0])
  ) {
    const dirs = changedPaths[0].split('/').slice(0, -1);
    const rank = (parts) => {
      let n = 0;
      while (n < dirs.length && parts[n] === dirs[n]) n += 1;
      return n;
    };
    const nearby = collectConeFiles(cwd, { rank, maxVisits: CONE_FALLBACK_MAX_VISITS });
    if (nearby.some((f) => f.rel === changedPaths[0])) {
      allFiles = nearby;
    }
  }
  const fileMap = new Map();
  for (const { rel, full } of allFiles) {
    try {
      fileMap.set(rel, readFileSync(full, 'utf8'));
    } catch {
      // skip unreadable
    }
  }

  const changedSet = new Set(changedPaths);
  const exportedSymbols = new Set();
  const importedFiles = new Set();

  for (const rel of changedPaths) {
    const src = fileMap.get(rel);
    if (!src) continue;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const ext = extname(rel).toLowerCase();

    if (/\.[cm]?[jt]sx?$/.test(ext)) {
      for (const m of src.matchAll(/module\.exports\s*=\s*\{([^}]+)\}/g)) {
        for (const tok of m[1].split(',')) {
          const sym = tok.split(':')[0].trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(sym) && !CONE_KEYWORDS.has(sym)) exportedSymbols.add(sym);
        }
      }
      for (const m of src.matchAll(/exports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
        if (!CONE_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
      }
      for (const m of src.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm)) {
        if (!CONE_KEYWORDS.has(m[1])) exportedSymbols.add(m[1]);
      }
      for (const m of src.matchAll(/(?:require\(\s*|from\s+)['"](\.[^'"]+)['"]/g)) {
        const cand = posix.normalize(dir ? `${dir}/${m[1]}` : m[1]);
        const probes = [cand, `${cand}.js`, `${cand}.mjs`, `${cand}.cjs`, `${cand}.ts`, `${cand}.tsx`, `${cand}/index.js`, `${cand}/index.mjs`, `${cand}/index.ts`];
        const hit = probes.find((p) => fileMap.has(p));
        if (hit) importedFiles.add(hit);
      }
    } else if (ext === '.ex') {
      for (const m of src.matchAll(/^\s*def\s+([a-z_][A-Za-z0-9_?!]*)\s*(?:\(|do\b|,)/gm)) {
        if (m[1].length >= 3) exportedSymbols.add(m[1]);
      }
    } else if (ext === '.py') {
      for (const m of src.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/gm)) {
        if (m[1].length >= 3) exportedSymbols.add(m[1]);
      }
    } else if (ext === '.go') {
      for (const m of src.matchAll(/^func\s+(?:\([^)]*\)\s*)?([A-Z][A-Za-z0-9_]*)\s*\(/gm)) {
        exportedSymbols.add(m[1]);
      }
    } else if (ext === '.rs') {
      for (const m of src.matchAll(/^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm)) {
        if (m[1].length >= 3) exportedSymbols.add(m[1]);
      }
    }
  }

  const outLines = [];
  const symPatterns = [...exportedSymbols].slice(0, 30).map((sym) => new RegExp(`\\b${escapeRegExp(sym)}\\b`));

  // 1. Untouched sibling callers/consumers referencing modified exports
  if (symPatterns.length > 0) {
    for (const [rel, src] of fileMap.entries()) {
      if (changedSet.has(rel) || outLines.length >= maxLines) continue;
      const lines = src.split(/\r?\n/);
      const hitIndices = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (symPatterns.some((rx) => rx.test(lines[i]))) hitIndices.push(i);
      }
      if (!hitIndices.length) continue;
      const snippetSet = new Set();
      for (const idx of hitIndices) {
        for (let k = Math.max(0, idx - 1); k <= Math.min(lines.length - 1, idx + 4); k += 1) snippetSet.add(k);
      }
      const ordered = [...snippetSet].sort((a, b) => a - b).slice(0, 14);
      outLines.push(`// Untouched workspace caller/consumer: ${rel}`);
      for (const k of ordered) outLines.push(`  L${k + 1}: ${lines[k].slice(0, 140)}`);
    }
  }

  // 2. Untouched imported dependency headers & returns
  for (const depPath of [...importedFiles].sort()) {
    if (changedSet.has(depPath) || outLines.length >= maxLines) continue;
    const depLines = (fileMap.get(depPath) || '').split(/\r?\n/);
    const sigLines = [];
    for (let i = 0; i < depLines.length; i += 1) {
      const t = depLines[i].trim();
      if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+|^(?:export\s+)?class\s+|^return\s+|^module\.exports\s*=/.test(t)) {
        sigLines.push(`  L${i + 1}: ${t.slice(0, 140)}`);
      }
    }
    if (sigLines.length) {
      outLines.push(`// Untouched imported dependency: ${depPath}`);
      outLines.push(...sigLines.slice(0, 6));
    }
  }

const CONE_CALL_HEADER = '// Untouched workspace caller/consumer: ';
const CONE_DEP_HEADER = '// Untouched imported dependency: ';
const RE_CONE_CALL_EXPR = /\b([A-Za-z_$][\w$]*)\s*\(/g;

function importedProducerBindings(text, relPath, changedSet, symbols) {
  const names = new Map();
  const symSet = new Set(symbols);
  for (const m of text.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
    const base = posix.normalize(posix.join(posix.dirname(relPath), m[2]));
    const candidates = [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.ts`, `${base}.tsx`, `${base}/index.js`, `${base}/index.mjs`, `${base}/index.ts`];
    const producer = candidates.find((c) => changedSet.has(c));
    if (!producer) continue;
    for (const item of m[1].split(',')) {
      const [orig, local = orig] = item.trim().split(/\s+as\s+/).map((s) => s.trim());
      if (orig && symSet.has(orig)) names.set(local, producer);
    }
  }
  return names;
}

function rotateProducerCallSites(stockText, fileMap, changedSet, symbols, maxLines) {
  const queues = new Map();
  for (const [rel, text] of fileMap.entries()) {
    if (changedSet.has(rel)) continue;
    const bindings = importedProducerBindings(text, rel, changedSet, symbols);
    if (bindings.size === 0) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const shown = lines[i].slice(0, 140);
      for (const [, name] of shown.matchAll(RE_CONE_CALL_EXPR)) {
        const producer = bindings.get(name);
        if (!producer) continue;
        if (!queues.has(producer)) queues.set(producer, []);
        const list = queues.get(producer);
        if (list.length >= 128) break;
        list.push({
          title: `${CONE_CALL_HEADER}${rel}`,
          site: `  L${i + 1}: ${shown}`,
          next: i + 1 < lines.length ? `  L${i + 2}: ${lines[i + 1].slice(0, 140)}` : null,
        });
        break;
      }
    }
  }
  if (queues.size < 2) return stockText;

  const original = new Map();
  let title;
  for (const line of stockText.split('\n')) {
    if (line.startsWith('// ')) {
      title = line;
      original.set(title, new Set());
    } else if (title) {
      original.get(title).add(line);
    }
  }

  const kept = new Map();
  let count = 0;
  const add = (key, line = null) => {
    if (!kept.has(key)) {
      kept.set(key, new Set());
      count += 1;
    }
    if (line && !kept.get(key).has(line)) {
      kept.get(key).add(line);
      count += 1;
    }
  };

  for (const [key, lines] of original.entries()) {
    if (key.startsWith(CONE_DEP_HEADER)) add(key);
    for (const line of lines) {
      if (key.startsWith(CONE_DEP_HEADER) || /[\w$]\s*\(/.test(line)) add(key, line);
    }
  }

  const reserved = count;
  const limit = Math.min(maxLines, reserved + 18);
  for (let i = 0; ; i += 1) {
    let emitted = false;
    for (const list of queues.values()) {
      const item = list[i];
      if (!item) continue;
      emitted = true;
      if (kept.get(item.title)?.has(item.site)) continue;
      const cost =
        Number(!kept.has(item.title)) +
        1 +
        Number(Boolean(item.next && !kept.get(item.title)?.has(item.next)));
      if (count + cost > limit) continue;
      add(item.title, item.site);
      add(item.title, item.next);
    }
    if (!emitted) break;
  }

  if (count === reserved) return stockText;

  for (const [key, lines] of original.entries()) {
    for (const line of lines) {
      if (count + 1 + Number(!kept.has(key)) <= maxLines) add(key, line);
    }
  }

  const lineNum = (s) => Number(/^  L(\d+):/.exec(s)?.[1] ?? 0);
  return [...kept.entries()]
    .flatMap(([k, lines]) => [k, ...[...lines].sort((a, b) => lineNum(a) - lineNum(b))])
    .slice(0, maxLines)
    .join('\n');
}

  const rawCone = outLines.slice(0, maxLines).join('\n');
  if (outLines.length >= maxLines && changedSet.size >= 2) {
    return rotateProducerCallSites(rawCone, fileMap, changedSet, [...exportedSymbols].slice(0, 30), maxLines);
  }
  return rawCone;
}

/** Headings a second look may choose from: numbered ones when the spec has at least three. */
export function specSections(markdown) {
  if (typeof markdown !== 'string' || !markdown.trim()) return [];
  const headings = [];
  let fence = null;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) {
      fence = fence ? null : marker;
    } else if (!fence) {
      const heading = /^#{2,4} +(.+?)\s*$/.exec(line)?.[1];
      if (heading) headings.push(heading);
    }
  }
  const numbered = headings.filter(heading => /^\d+(\.\d+)+\.? /.test(heading));
  return numbered.length >= 3 ? numbered : headings;
}

/**
 * Build the one prompt for the second look. A task with at least three section
 * headings is a spec, and the model names sections. Any other task is checked by
 * its requirements. Returns null for an empty change or one over the size limit.
 */
export function buildSecondLookPrompt({ task, diff, interfaceCone = '' }) {
  if (typeof diff !== 'string' || !diff.trim()) return null;
  task = typeof task === 'string' ? task : '';
  const cone = typeof interfaceCone === 'string' ? interfaceCone.trim() : '';
  if (task.length + diff.length + cone.length > SECOND_LOOK_MAX_CHARS) return null;
  const coneNote = cone
    ? ' A deterministic 1-hop `<interface_cone>` slice of untouched callers and imported helpers is included after `<change>`; audit `<change>` against both the rules and those caller/dependency contracts.'
    : '';
  const sections = specSections(task);
  if (sections.length >= 3) {
    return {
      mode: 'sections',
      prompt: [
        `Below are a specification and an engineer's change that implements it. The change has already passed initial checks, so focus only on subtle or combined requirements that may still be broken.${coneNote}`,
        'You have no tools and cannot open files. Everything you need is below, so answer in this one reply.',
        'Choose 0 to 3 sections of the specification whose rules this change clearly still breaks. Read the code carefully against the rules, including exact values, error paths, caller/dependency contracts, and how rules combine. Do not choose a section only because it is long or important. If no rule violation is evidenced by the code below, abstain with {"sections":[]} rather than guessing. Copy each title exactly from this list:',
        sections.map(section => `- ${section}`).join('\n'),
        'Reply with JSON only, most likely first: {"sections":[{"title":"...","rule":"the rule most likely broken","why":"what in the code may break it"}]} or {"sections":[]}',
        task,
        `<change>\n${diff}\n</change>`,
        cone ? `<interface_cone>\n${cone}\n</interface_cone>` : '',
        'Now reply once with the JSON described at the top, and nothing after it.',
      ].filter(Boolean).join('\n\n'),
    };
  }
  return {
    mode: 'requirements',
    prompt: [
      `Below are a task and an engineer's change that implements it. The change has already passed initial checks, so focus only on subtle or combined requirements that may still be broken.${coneNote}`,
      'You have no tools and cannot open files. Everything you need is below, so answer in this one reply.',
      'Choose 0 to 3 requirements or behaviors in the task that this change clearly still breaks. Read the code carefully against the task, including exact values, error paths, caller/dependency contracts, and how requirements combine. Do not choose a requirement only because it is long or important. If no requirement violation is evidenced by the code below, abstain with {"requirements":[]} rather than guessing. Quote each requirement from the task as closely as you can.',
      'Reply with JSON only, most likely first: {"requirements":[{"requirement":"...","why":"what in the code may break it"}]} or {"requirements":[]}',
      `<task>\n${task}\n</task>`,
      `<change>\n${diff}\n</change>`,
      cone ? `<interface_cone>\n${cone}\n</interface_cone>` : '',
      'Now reply once with the JSON described at the top, and nothing after it.',
    ].filter(Boolean).join('\n\n'),
  };
}

/** Parse the first complete JSON object in `text`. Some models add notes or repeat it. */
function firstJsonObject(text) {
  const start = text.indexOf('{');
  let depth = 0;
  let quoted = false;
  for (let i = start; i >= 0 && i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '\\') i += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && (depth -= 1) === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error('No complete JSON object');
}

const FIELDS = {
  sections: { key: 'sections', fields: { title: 240, rule: 600, why: 1200 } },
  requirements: { key: 'requirements', fields: { requirement: 600, why: 1200 } },
};

/** Return 0 to 3 valid picks from a tool-less assistant reply (`[]` for explicit abstention), or null. */
export function parseSecondLookPicks(message, mode) {
  const shape = FIELDS[mode];
  if (!shape || message?.role !== 'assistant' || message.stopReason !== 'stop' || !Array.isArray(message.content)) return null;
  const text = message.content.filter(block => block?.type === 'text').map(block => block.text).join('\n');
  let picks;
  try {
    picks = firstJsonObject(text)[shape.key];
  } catch {
    return null;
  }
  if (!Array.isArray(picks)) return null;
  if (picks.length === 0) return [];
  const names = Object.keys(shape.fields);
  const valid = picks
    .filter(pick => names.every(name => typeof pick?.[name] === 'string' && pick[name].trim()))
    .slice(0, MAX_PICKS)
    .map(pick => Object.fromEntries(names.map(name => [name, clipText(pick[name].trim(), shape.fields[name])])));
  return valid.length ? valid : null;
}

/** Word the picks as a targeted check that leaves conforming code alone. */
export function formatSecondLookMessage({ model, mode, picks }) {
  if (mode === 'sections') {
    return [
      `${SECOND_LOOK_MARK} A separate reviewer${model ? ` (${model})` : ''} read the specification and your current changes without running code, and chose the parts most likely to hide a remaining defect:`,
      ...picks.map((pick, i) => `${i + 1}. Section "${pick.title}"\n   Rule: ${pick.rule}\n   Why to check: ${pick.why}`),
      'For each part above, re-read that section of the specification, check every rule against your code (including exact values, error cases, and how rules combine), and fix anything that breaks the specification. Leave code that already follows the specification as it is, then finish.',
    ].join('\n');
  }
  return [
    `${SECOND_LOOK_MARK} A separate reviewer${model ? ` (${model})` : ''} read the task and your current changes without running code, and chose the requirements most likely to hide a remaining defect:`,
    ...picks.map((pick, i) => `${i + 1}. Requirement: ${pick.requirement}\n   Why to check: ${pick.why}`),
    'For each requirement above, re-read it in the task, check your code against it (including exact values, error cases, and how requirements combine), and fix anything that breaks it. Leave code that already follows the specification as it is, then finish.',
  ].join('\n');
}

/**
 * The change as one diff against HEAD, new untracked files included. It is read
 * once, so later edits do not change what the second look saw. Reading changes
 * neither the index nor the object store.
 */
export function changeSnapshot(cwd, { maxChars = SECOND_LOOK_MAX_CHARS, deadline = Infinity } = {}) {
  const parts = [];
  function append(text) {
    maxChars -= text.length;
    if (maxChars < 0) throw new Error('The task and change exceed the size limit.');
    parts.push(text);
  }
  const git = (args, codes = [0]) => {
    const remaining = Math.ceil(deadline - Date.now());
    if (remaining <= 0) throw new Error('The time limit for reading the change was reached.');
    const run = spawnSync('git', args, {
      cwd, encoding: 'utf8', timeout: Math.min(remaining, 10_000), maxBuffer: 8 * 1024 * 1024, detached: !hangupStopsRun,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (run.error) throw run.error;
    if (!codes.includes(run.status)) throw new Error(`git ${args[0]} exited with ${run.status ?? run.signal}`);
    return run.stdout;
  };
  const flags = ['--no-ext-diff', '--no-textconv', '--no-color'];
  append(git(['diff', ...flags, 'HEAD', '--']));
  for (const path of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
    const diff = git(['diff', ...flags, '--no-index', '--', '/dev/null', path], [0, 1]);
    append(diff);
  }
  return parts.join('');
}

/**
 * Ask `secondLook.complete` once, with no tools. Each provider attempt is charged
 * to `spend` before the next. Resolves to a record for result.json and events.jsonl;
 * `message` is set only when there is something for the builder to check.
 * Never throws: an error, a timeout, the spending limit or an empty answer skip it.
 */
export async function runSecondLook({ secondLook, task, cwd, spend, signal, remainingMs, sessionId }) {
  const startedAt = Date.now();
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } };
  const record = {
    model: secondLook.model, ...(secondLook.thinking && { thinking: secondLook.thinking }),
    status: 'skipped', mode: null, picks: [], cost_usd: 0,
  };
  const done = (status, fields = {}) => ({
    ...record, status, ...fields, cost_usd: usage.cost.total, usage, elapsed_ms: Date.now() - startedAt,
  });

  const deadline = startedAt + Math.min(SECOND_LOOK_TIMEOUT_MS, remainingMs);
  let request;
  try {
    const maxChars = SECOND_LOOK_MAX_CHARS - (typeof task === 'string' ? task.length : 0);
    const diff = changeSnapshot(cwd, { maxChars, deadline });
    const interfaceCone = extractInterfaceCone(cwd, diff);
    request = buildSecondLookPrompt({ task, diff, interfaceCone });
  } catch (error) {
    return done('skipped', { reason: `The change could not be read: ${error.message}` });
  }
  if (!request) return done('skipped', { reason: 'The change is empty or the task and change exceed the size limit.' });
  record.mode = request.mode;

  const timeoutMs = Math.min(secondLook.timeoutMs ?? SECOND_LOOK_TIMEOUT_MS, Math.floor(deadline - Date.now()));
  if (!(timeoutMs > 0)) return done('skipped', { reason: 'The time limit leaves no time for a second look.' });
  const callSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const context = {
    systemPrompt: 'You check a code change against its requirements. You have no tools. Answer in one reply.',
    messages: [{ role: 'user', content: request.prompt, timestamp: Date.now() }],
  };
  async function attempt() {
    callSignal.throwIfAborted();
    if (spend.usd >= spend.limit) throw new Error('Spending limit reached before the second look.');
    const reply = await secondLook.complete(context, { signal: callSignal, sessionId });
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) usage[key] += reply?.usage?.[key] ?? 0;
    const cost = reply?.usage?.cost?.total ?? 0;
    usage.cost.total += cost;
    spend.usd += cost;
    return reply;
  }

  let reply;
  try {
    reply = await (secondLook.retry ?? (fn => fn()))(attempt, callSignal);
  } catch (error) {
    if (signal.aborted) return done('failed', { error: 'The run stopped during the second look.' });
    if (callSignal.aborted) return done('failed', { error: `The second look timed out after ${timeoutMs} ms.` });
    return done('failed', { error: error?.message ?? String(error) });
  }
  if (reply?.stopReason === 'error' || reply?.stopReason === 'aborted') {
    return done('failed', { error: reply.errorMessage ?? 'The second-look request failed.' });
  }
  if (spend.usd >= spend.limit) {
    return done('skipped', { reason: `The second look reached the spending limit of $${spend.limit.toFixed(2)}.` });
  }
  const picks = parseSecondLookPicks(reply, request.mode);
  if (picks === null) return done('failed', { error: `The second look named no ${request.mode}.` });
  if (picks.length === 0) return done('abstained', { picks: [] });
  const message = formatSecondLookMessage({ model: secondLook.model, mode: request.mode, picks });
  return { ...done('delivered', { picks }), message };
}
