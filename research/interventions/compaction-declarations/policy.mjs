import { createRequire } from 'node:module';

const ts = createRequire(import.meta.url)(process.env.STUDY_TYPESCRIPT || 'typescript');
if (ts.version !== '5.9.3') throw Error('Use TypeScript 5.9.3');

// Resolve identifier uses against this single in-memory file. No imports,
// project settings, ambient libraries or module code are loaded.
function bound(file, owner, bindings, conservative) {
  const options = { allowJs: true, noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.ES2022 };
  const host = {
    getSourceFile: name => name === file.fileName ? file : undefined,
    fileExists: name => name === file.fileName,
    readFile: () => undefined,
    getDefaultLibFileName: () => '',
    getCurrentDirectory: () => '',
    getCanonicalFileName: name => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    writeFile: () => { throw Error('Unexpected emit'); },
  };
  const program = ts.createProgram([file.fileName], options, host);
  const checker = program.getTypeChecker();
  const reached = new Set([owner]);
  function walk(node) {
    if (ts.isIdentifier(node)) {
      const declaration = bindings.get(node.text);
      if (declaration && !reached.has(declaration)) {
        const symbol = checker.getSymbolAtLocation(node);
        // The post-screen probe treats ambiguous spellings as dependencies.
        // Only a proven parameter shadow can remove the edge in that probe.
        const parameter = symbol?.declarations?.length === 1 && ts.isParameter(symbol.declarations[0]);
        const local = symbol?.declarations?.includes(declaration.declarationList.declarations[0]);
        if (conservative ? !parameter : local) {
          reached.add(declaration);
          walk(declaration);
        }
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(owner);
  const printer = ts.createPrinter({ removeComments: true });
  return JSON.stringify(file.statements.filter(s => reached.has(s))
    .map(s => printer.printNode(ts.EmitHint.Unspecified, s, file)));
}

// Restrict the fallback to one named declaration and local bindings.
// Avoid guessing boundaries for imports and ambiguous declarations.
function parse(source, conservative) {
  const file = ts.createSourceFile('read.mjs', source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  if (file.parseDiagnostics.length) return;
  let owner;
  const bindings = new Map();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      if (owner || !statement.name) return;
      owner = statement;
    } else if (ts.isVariableStatement(statement)) {
      const [binding] = statement.declarationList.declarations;
      if (statement.declarationList.declarations.length !== 1 ||
          !ts.isIdentifier(binding.name) || bindings.has(binding.name.text)) return;
      const value = binding.initializer;
      if (!value || !(ts.isIdentifier(value) || ts.isStringLiteral(value) || ts.isNumericLiteral(value))) return;
      bindings.set(binding.name.text, statement);
    } else return;
  }
  if (!owner || bindings.has(owner.name.text)) return;

  // Follow identifier spellings transitively. A local shadow can therefore
  // produce a spurious edge. Preserve order because initializers can interact.
  const used = new Set();
  function visit(node) {
    if (ts.isIdentifier(node)) {
      const declaration = bindings.get(node.text);
      if (declaration && !used.has(declaration)) {
        used.add(declaration);
        visit(declaration);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(owner);
  const dependencies = file.statements.filter(s => used.has(s)).map(s => s.getText(file));
  return { owner: owner.getText(file), dependencies: JSON.stringify(dependencies), bound: bound(file, owner, bindings, conservative) };
}

// Each verdict concerns one already-rendered block. The read ledger
// projection must still match before either parser policy can reuse it.
export function eligibility(read, live, project, { conservative = false } = {}) {
  const version = read.complete && read.source === live;
  const projection = live != null && read.block === project(live);
  let declaration = version, closure = version, resolved = version;
  if (!version && projection && read.complete) {
    const before = parse(read.source, conservative), after = parse(live, conservative);
    declaration = !!before && !!after && before.owner === after.owner;
    closure = declaration && before.dependencies === after.dependencies;
    resolved = !!before && !!after && before.bound === after.bound;
  }
  return { stock: true, version, projection, declaration, closure, resolved };
}
