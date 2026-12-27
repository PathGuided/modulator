import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, isAbsolute, join } from 'node:path';

export const versions = ['5.9.3', '7.1.2'];

export async function compilers() {
  const bins = [process.env.TS_FIVE, process.env.TS_SEVEN];
  for (const [i, bin] of bins.entries()) {
    assert(bin && isAbsolute(bin), 'Set TS_FIVE and TS_SEVEN to trusted compiler paths');
    assert.equal(execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim(), 'Version ' + versions[i]);
  }
  const five = (await import(join(dirname(bins[0]), '../lib/typescript.js'))).default;
  assert.equal(five.version, versions[0]);
  const base = join(dirname(bins[1]), '../dist');
  const seven = await import(join(base, 'api/sync/api.js'));
  const ast = await import(join(base, 'ast/index.js'));
  return [
    { bin: bins[0], parser: five, nodes: five, flags: five },
    { bin: bins[1], parser: five, nodes: ast, flags: seven },
  ];
}

// Both versions supply their own program and checker. TS 5.9.3 alone provides
// the private checkJsDirective and commentDirectives parser fields used here.
function withProgram({ bin, flags: ts, parser }, cwd, use) {
  const config = join(cwd, 'tsconfig.json');
  if (ts === parser) {
    const parsed = ts.getParsedCommandLineOfConfigFile(config, {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic() { throw Error('Invalid config'); },
    });
    assert.deepEqual(parsed.errors, []);
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    return use(program, program.getTypeChecker());
  }
  const api = new ts.API({ cwd, tsserverPath: bin, runExternalCode: false });
  try {
    const snapshot = api.createSnapshot({ openProjects: [config] });
    try {
      const projects = snapshot.getProjects().filter(p => p.configFileName === config);
      assert.equal(projects.length, 1);
      return use(projects[0].program, projects[0].checker);
    } finally { snapshot.dispose(); }
  } finally { api.close(); }
}

// TypeScript associates a directive with the line of a diagnostic. As in its
// markPrecedingCommentDirectiveLine, skip blank and single-line comment rows.
function exposed(ts, { file, line, text }, options) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const enabled = source.checkJsDirective?.enabled ?? (!file.endsWith('.js') || options.checkJs === true);
  if (!enabled || options.noCheck) return false;
  const directives = new Set((source.commentDirectives ?? []).map(d =>
    source.getLineAndCharacterOfPosition(d.range.end).line));
  const rows = text.split('\n');
  for (let i = line - 2; i >= 0; i--) {
    if (directives.has(i)) return false;
    if (rows[i].trim() && !rows[i].trim().startsWith('//')) break;
  }
  return true;
}

function inspect(compiler, cwd, edit, program, checker) {
  const { parser, nodes, flags } = compiler;
  const file = program.getSourceFile(join(cwd, edit.file));
  if (!file) return { present: false };
  const node = nodes.getTokenAtPosition(file, edit.pos);
  assert.equal(node.kind, nodes.SyntaxKind.NumericLiteral);
  assert.equal(node.end, edit.pos + 2);
  const target = checker.getContextualType(node);
  const syntax = exposed(parser, edit, program.getCompilerOptions());
  let unstable = false;
  if (node.parent.kind === nodes.SyntaxKind.CallExpression) {
    const callee = checker.getTypeAtLocation(node.parent.expression);
    const signatures = checker.getSignaturesOfType(callee, flags.SignatureKind.Call);
    unstable = signatures.length !== 1 || Boolean(signatures[0].typeParameters?.length);
  }
  const rejects = t => Boolean(target && !checker.isTypeAssignableTo(t, target));
  return {
    present: true, syntax, unstable, target: target ? checker.typeToString(target) : null,
    string: rejects(checker.getStringLiteralType('offline')), boolean: rejects(checker.getFalseType()),
  };
}

export function inspectProject(compiler, cwd, edits) {
  return withProgram(compiler, cwd, (program, checker) => {
    assert.equal(program.getSyntacticDiagnostics().length, 0);
    assert.equal(program.getSemanticDiagnostics().length, 0);
    return edits.map(edit => inspect(compiler, cwd, edit, program, checker));
  });
}

export function predict(stock, rows) {
  const syntax = rows.every(r => r.syntax === true);
  const typed = rows.every(r => r.string === true && r.boolean === true);
  return {
    stock, syntax, typed,
    nonTop: syntax && rows.every(r => r.target && !['any','unknown'].includes(r.target)),
    number: syntax && rows.every(r => r.target === 'number'),
    context: syntax && typed,
    stable: syntax && typed && rows.every(r => !r.unstable),
  };
}
