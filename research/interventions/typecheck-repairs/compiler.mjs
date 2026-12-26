// Compile against a closed file map. No candidate imports, config, commands
// or scripts are resolved on the host. The only disk inputs are the pinned
// compiler and its own declaration library.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function verify(files, hidden) {
  const require = createRequire(import.meta.url);
  const entry = require.resolve(process.env.STUDY_TYPESCRIPT || 'typescript');
  const ts = require(entry);
  if (ts.version !== '5.9.3') throw Error('Expected TypeScript 5.9.3');
  const content = new Map();
  const root = '/job';
  for (const name of readdirSync(dirname(entry))) {
    if (/^lib\.[a-z.0-9]+\.d\.ts$/.test(name)) {
      content.set('/lib/' + name, readFileSync(join(dirname(entry), name), 'utf8'));
    }
  }
  const sources = { ...files, ...hidden };
  for (const [path, text] of Object.entries(sources)) content.set(root + '/' + path, text);
  const config = JSON.parse(files['tsconfig.json']);
  const { options, errors } = ts.convertCompilerOptionsFromJson(config.compilerOptions, root);
  if (errors.length || !options.noEmit || !options.strict) throw Error('Invalid fixture config');
  const host = {
    getCurrentDirectory: () => root,
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: path => path,
    getNewLine: () => '\n',
    getDefaultLibFileName: () => '/lib/' + ts.getDefaultLibFileName(options),
    getSourceFile(path, language) {
      const text = content.get(path);
      if (text !== undefined) return ts.createSourceFile(path, text, language);
    },
    fileExists: path => content.has(path),
    readFile: path => content.get(path),
    writeFile() { throw Error('Unexpected emit'); },
  };
  const rootNames = [...content.keys()].filter(p => p.startsWith(root + '/') && p.endsWith('.ts'));
  const program = ts.createProgram({ rootNames, options, host });
  const api = program.getSourceFile('/job/src/api.ts');
  // A type-only patch leaves the focused runtime path exactly as rehearsed.
  // No assertions, directives, executable initializers or extra source files.
  const unsafe = node => node.kind === ts.SyntaxKind.AnyKeyword || ts.forEachChild(node, unsafe);
  const typeOnly = api.statements.length > 0 && !unsafe(api) &&
    api.statements.every(stmt => ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) ||
      (ts.isImportDeclaration(stmt) && stmt.importClause?.isTypeOnly)) &&
    !/\/\/\/\s*<reference|@ts-|@jsx/.test(api.text);
  const diagnostics = ts.getPreEmitDiagnostics(program).map(d => {
    const path = d.file && posix.relative(root, d.file.fileName);
    const point = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
    return { path, code: d.code, text: (path ?? 'project') +
      (point ? '(' + (point.line + 1) + ',' + (point.character + 1) + ')' : '') +
      ': TS' + d.code + ': ' + ts.flattenDiagnosticMessageText(d.messageText, '\n') };
  });
  return { typeOnly, diagnostics };
}

if (import.meta.main) {
  const { files, hidden } = JSON.parse(readFileSync(0, 'utf8'));
  console.log(JSON.stringify(verify(files, hidden)));
}

// Keep the checker separate from the model client. Limit time, heap and output.
export function check(files, hidden = {}) {
  const child = spawnSync(process.execPath, ['--max-old-space-size=256', fileURLToPath(import.meta.url)], {
    input: JSON.stringify({ files, hidden }), encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024,
    env: { STUDY_TYPESCRIPT: process.env.STUDY_TYPESCRIPT },
  });
  if (child.status !== 0) throw Error('Compiler failed: ' + (child.error?.message ?? child.stderr.slice(0, 300)));
  return JSON.parse(child.stdout);
}
