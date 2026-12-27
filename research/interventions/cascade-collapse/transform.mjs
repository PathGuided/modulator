// $0-LLM Deterministic Compiler-Error Cascade Collapse Transform
// Integration point: src/transforms/cascade-collapse.mjs
//
// Parses tsc output, identifies root-cause errors vs downstream cascading errors,
// and collapses the cascade to surface only actionable root causes.
//
// Transfer Gate:
// 1. Integration: src/transforms/cascade-collapse.mjs (new file)
// 2. Repo-agnostic trigger: tsc exit code ≠ 0 + "error TS" patterns in stdout
// 3. Multi-file realism: type changes in shared modules cascade across importers
// 4. Grader mutation audit: clean repo (0 errors) + 3 mutants (see check.mjs)

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';

// Parse tsc error line: "src/file.ts(12,34): error TS18048: message"
const RE_TSC_ERROR = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.+)$/;

export function parseTscErrors(output) {
  const errors = [];
  for (const line of output.split('\n')) {
    const match = line.match(RE_TSC_ERROR);
    if (match) {
      errors.push({
        file: match[1],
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
    // Match: import ... from './xxx' or require('./xxx')
    const importRe = /(?:import|require)\s*\(?\s*['"]\.\/([^'"]+)['"]/g;
    let m;
    while ((m = importRe.exec(content)) !== null) {
      const imported = m[1].endsWith('.ts') ? m[1] : m[1] + '.ts';
      imports.add('src/' + imported);
    }
    graph.set(file, imports);
  }
  return graph;
}

// Find which files are "root" files (not imported by any errored file)
// and which are "downstream" (import from root files)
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

  // Also check: files that are imported BY errored files but have no errors themselves
  // are potential root causes (the error manifests downstream)
  for (const file of errorFiles) {
    for (const [importer, imports] of importGraph) {
      if (imports.has(file) && errorFiles.has(importer) && !errorFiles.has(file)) {
        rootFiles.add(file);
      }
    }
  }

  return { rootFiles, downstreamFiles };
}

// Group errors by root cause signature (error code + key identifier in message)
export function groupByRootCause(errors) {
  const groups = new Map();
  for (const error of errors) {
    // Extract key identifier from message (e.g., 'username' from "'user.username' is possibly 'undefined'")
    const identMatch = error.message.match(/'([^']+)'/);
    const identifier = identMatch ? identMatch[1] : error.code;
    const key = `${error.code}:${identifier}`;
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
  const groups = groupByRootCause(errors);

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
