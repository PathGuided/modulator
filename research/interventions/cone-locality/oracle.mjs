import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { createRequire } from 'node:module';
import { isTestFilePath } from '../../../src/habit-guards.mjs';

const ts = createRequire(import.meta.url)(process.env.TSC_JS || 'typescript');
assert.equal(ts.version, '5.9.2');

// The compiler is used only by the grader. Bind local identifiers to the
// import specifier, excluding strings, shadowing and type-only imports.
export function callers(root, files, scope) {
  const sources = new Map();
  for (const path of files) {
    if (!path.startsWith(scope + '/') || !/\.(?:[mc]?js|tsx?)$/.test(path) || isTestFilePath(path)) continue;
    const text = readFileSync(join(root, path), 'utf8');
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    if (!source.parseDiagnostics.length) sources.set(path, source);
  }
  const options = { noLib: true, noResolve: true, types: [], allowJs: true, noEmit: true };
  const host = { ...ts.createCompilerHost(options), getCurrentDirectory: () => '',
    fileExists: p => sources.has(p), readFile: p => sources.get(p)?.text, getSourceFile: p => sources.get(p) };
  const checker = ts.createProgram([...sources.keys()], options, host).getTypeChecker();
  const calls = [];
  for (const [path, source] of sources) {
    const bindings = new Map();
    for (const stmt of source.statements) {
      if (!ts.isImportDeclaration(stmt) || stmt.importClause?.isTypeOnly) continue;
      const names = stmt.importClause?.namedBindings, ref = stmt.moduleSpecifier.text;
      if (!names || !ts.isNamedImports(names) || !ref?.startsWith('.')) continue;
      const base = posix.join(posix.dirname(path), ref);
      const matches = [base, ...['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.js'].map(ext => base + ext)]
        .filter(p => sources.has(p));
      if (matches.length !== 1 || matches[0] === path) continue;
      const producer = matches[0];
      for (const spec of names.elements) {
        const name = (spec.propertyName ?? spec.name).text;
        const found = sources.get(producer).statements.some(s => ts.isFunctionDeclaration(s) && s.body &&
          s.name?.text === name && s.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) &&
          !s.modifiers.some(m => m.kind === ts.SyntaxKind.DefaultKeyword));
        const binding = checker.getSymbolAtLocation(spec.name);
        if (found && binding && !spec.isTypeOnly) bindings.set(binding, producer);
      }
    }
    const lines = source.text.split(/\r?\n/);
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const producer = bindings.get(checker.getSymbolAtLocation(node.expression));
        const start = node.expression.getStart(source);
        const { line, character } = source.getLineAndCharacterOfPosition(start);
        if (producer && character + node.expression.getWidth(source) <= 140 && lines[line].length <= 140)
          calls.push({ producer, path, line: line + 1, text: lines[line] });
      }
      ts.forEachChild(node, visit);
    }
    if (bindings.size) visit(source);
  }
  return calls;
}

export function visible(cone, target) {
  let file;
  for (const line of cone.split('\n')) {
    if (line.startsWith('// ')) file = line.slice('// Untouched workspace caller/consumer: '.length);
    if (file === target.path && line === '  L' + target.line + ': ' + target.text) return true;
  }
  return false;
}
