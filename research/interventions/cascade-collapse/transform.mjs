// Research prototype for non-pretty tsc diagnostics from the fixture project.
// The caller supplies the compiler working directory as rootDir.
import { readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';

// Parse tsc error line: "src/file.ts(12,34): error TS18048: message"
const RE_TSC_ERROR = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.+)$/;

export function parseTscErrors(output) {
  const errors = [];
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(RE_TSC_ERROR);
    if (match) {
      errors.push({
        file: posix.normalize(match[1].replaceAll('\\', '/')),
        line: parseInt(match[2], 10),
        col: parseInt(match[3], 10),
        code: match[4],
        message: match[5],
        raw: line,
      });
    }
  }
  return errors;
}

// Build import graph from source files (simplified: just check import/require statements)
export function buildImportGraph(files, rootDir) {
  const graph = new Map(); // file -> Set of imported files
  for (const file of files) {
    const fullPath = join(rootDir, file);
    if (!existsSync(fullPath)) continue;
    const content = readFileSync(fullPath, 'utf8');
    const imports = new Set();
    // Local TypeScript imports, including named bindings and require calls.
    const importRe = /\b(?:from\s*|(?:import|require)\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
    for (const [, specifier] of content.matchAll(importRe)) {
      const source = specifier.endsWith('.ts') ? specifier : specifier + '.ts';
      // Keep graph keys slash-separated even when the host uses Windows paths.
      imports.add(posix.join(posix.dirname(file), source));
    }
    graph.set(file, imports);
  }
  return graph;
}

// A root candidate has no direct imports from other files with diagnostics.
export function classifyErrors(errors, importGraph) {
  const errorFiles = new Set(errors.map(e => e.file));
  const rootFiles = new Set();
  const downstreamFiles = new Set();

  for (const file of errorFiles) {
    const imports = importGraph.get(file) || new Set();
    const importsErroredFile = [...imports].some(imp => errorFiles.has(imp));
    if (importsErroredFile) {
      downstreamFiles.add(file);
    } else {
      rootFiles.add(file);
    }
  }

  return { rootFiles, downstreamFiles };
}

// Match a possibly-undefined property across local variable names only
// when the importer points to one root reporting the same property.
export function groupByRootCause(errors, importGraph = new Map(), rootFiles = new Set()) {
  const groups = new Map();
  const property = error => error.code === 'TS18048' && error.message.match(/^'[^']+\.([\w$]+)'/)?.[1];
  const rootProperties = new Map();
  for (const error of errors) {
    if (!rootFiles.has(error.file)) continue;
    if (!rootProperties.has(error.file)) rootProperties.set(error.file, new Set());
    rootProperties.get(error.file).add(property(error));
  }
  for (const error of errors) {
    const identifier = error.message.match(/'([^']+)'/)?.[1] ?? error.code;
    let key = `${error.code}:${identifier}`;
    const name = property(error);
    if (name) {
      const sources = rootFiles.has(error.file) ? [error.file] : [...(importGraph.get(error.file) ?? [])];
      const candidates = sources.filter(file => rootProperties.get(file)?.has(name));
      if (candidates.length === 1) key = `${error.code}:${candidates[0]}:${name}`;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(error);
  }
  return groups;
}

// Main transform: collapse compiler error cascade
export function collapseCascade(payload = {}, params = {}) {
  const rawText = payload?.text || payload?.output || '';
  const rootDir = params?.rootDir || process.cwd();
  const maxRootCauses = params?.maxRootCauses || 5;

  const errors = parseTscErrors(rawText);
  if (errors.length === 0) return { text: rawText, collapsed: false, originalCount: 0, collapsedCount: 0 };

  if (errors.length <= 2) return { text: rawText, collapsed: false, originalCount: errors.length, collapsedCount: errors.length };

  // Get list of source files for import graph
  const errorFiles = [...new Set(errors.map(e => e.file))];
  const importGraph = buildImportGraph(errorFiles, rootDir);
  const { rootFiles, downstreamFiles } = classifyErrors(errors, importGraph);

  // Group errors by root cause signature
  const groups = groupByRootCause(errors, importGraph, rootFiles);

  // Build collapsed output
  const lines = [];
  lines.push(`[Cascade Collapse] ${errors.length} errors → identifying root causes...`);
  lines.push('');

  let displayed = 0;
  let collapsedCount = 0;

  // Sort groups by: root file errors first, then by group size (largest cascade first)
  const sortedGroups = [...groups.entries()].sort((a, b) => {
    const aRoot = a[1].some(e => rootFiles.has(e.file)) ? 0 : 1;
    const bRoot = b[1].some(e => rootFiles.has(e.file)) ? 0 : 1;
    if (aRoot !== bRoot) return aRoot - bRoot;
    return b[1].length - a[1].length; // larger groups first
  });

  for (const [key, groupErrors] of sortedGroups) {
    if (displayed >= maxRootCauses) {
      collapsedCount += groupErrors.length;
      continue;
    }

    const rootError = groupErrors.find(e => rootFiles.has(e.file)) || groupErrors[0];
    const downstream = groupErrors.filter(e => e !== rootError);

    lines.push(`ROOT CAUSE [${rootError.code}] ${rootError.file}:${rootError.line}`);
    lines.push(`  ${rootError.message}`);
    if (downstream.length > 0) {
      lines.push(`  ↓ ${downstream.length} downstream error(s) collapsed:`);
      for (const d of downstream.slice(0, 3)) {
        lines.push(`    · ${d.file}:${d.line} — ${d.message.slice(0, 80)}`);
      }
      if (downstream.length > 3) lines.push(`    · ... and ${downstream.length - 3} more`);
      collapsedCount += downstream.length;
    }
    lines.push('');
    displayed++;
  }

  if (collapsedCount > 0) {
    lines.push(`[Cascade Collapse] ${collapsedCount} downstream error(s) hidden. Fix root causes first — cascades often resolve automatically.`);
  }

  return {
    text: lines.join('\n'),
    collapsed: true,
    originalCount: errors.length,
    collapsedCount: errors.length - displayed,
    rootCauses: displayed,
    rootFiles: [...rootFiles],
    downstreamFiles: [...downstreamFiles],
  };
}
