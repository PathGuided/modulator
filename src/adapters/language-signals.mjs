// Check a new risk only when the adapter can tie a replacement to the
// current file. A read of an existing suppression or a full rewrite is
// insufficient to tell what changed.
import { checkJson } from './pi/observations.mjs';
import { stackDependencies } from './framework-context.mjs';

function introduced({ input, source }, count) {
  const edits = Array.isArray(input?.edits) ? input.edits : [input];
  if (!edits.length || edits.length > 16) return false;
  const text = source();
  if (!text || text.length > 128 * 1024) return false;
  const after = count(text);
  if (!after) return false;
  let before = text;
  for (const edit of edits.toReversed()) {
    const old = edit?.oldText ?? edit?.old_string ?? edit?.oldString;
    const replacement = edit?.newText ?? edit?.new_string ?? edit?.newString;
    if (typeof old !== 'string' || typeof replacement !== 'string' || !replacement) return false;
    if (old.length > 128 * 1024 || replacement.length > before.length) return false;
    const at = before.indexOf(replacement);
    if (at === -1 || at !== before.lastIndexOf(replacement)) return false;
    before = before.slice(0, at) + old + before.slice(at + replacement.length);
    if (before.length > 128 * 1024) return false;
  }
  return after > count(before);
}

// Ignore common quoted examples and comments. These checks are hints, not
// parsers. In particular, template expressions and raw strings can be missed.
const nonCode = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;

function tsRisk(text) {
  let directives = 0;
  const code = text.replace(nonCode, token => {
    if (/^\/\/\/?\s*@ts-(?:ignore|nocheck)\b/.test(token)) directives++;
    return ' ';
  });
  return directives + (code.match(/\bas\s+(?:any\b|unknown\s+as\b)/g)?.length ?? 0);
}

function declaresTypescript(text) {
  const pkg = JSON.parse(text);
  const version = pkg?.dependencies?.typescript ?? pkg?.devDependencies?.typescript;
  return typeof version === 'string' && version.trim();
}

function typescript(context) {
  const pkg = context.owner('tsconfig.json', 'package.json');
  const configured = pkg && (pkg.name === 'package.json'
    ? declaresTypescript(pkg.text)
    : pkg.text.replace(nonCode, ' ').trimStart().startsWith('{') && checkJson(pkg.text).parse_ok !== false);
  if (!configured) return 'no owning TypeScript project';
  if (!context.input) return 'requires the old and new edit text';
  return introduced(context, tsRisk) || 'no confirmed increase in TypeScript suppressions or casts';
}

// Rust permits nested block comments. A lifetime such as 'a is not a
// quoted string, so only match individual character literals here.
function rustCode(text) {
  const tokens = /\/\/[^\n]*|\/\*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'/g;
  const markers = /\/\*|\*\//g;
  let code = '';
  let start = 0;
  for (let token; (token = tokens.exec(text)); ) {
    code += text.slice(start, token.index) + ' ';
    if (token[0] === '/*') {
      markers.lastIndex = tokens.lastIndex;
      let depth = 1;
      while (depth) {
        const next = markers.exec(text);
        if (!next) return '';
        depth += next[0] === '/*' ? 1 : -1;
      }
      tokens.lastIndex = markers.lastIndex;
    }
    start = tokens.lastIndex;
  }
  return code + text.slice(start);
}

function blockEnd(code, open) {
  let depth = 1;
  for (let i = open + 1; i < code.length; i++) {
    if (code[i] === '{') depth++;
    if (code[i] === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

function rustRisk(text) {
  const code = rustCode(text);
  // Skip the annotated item only. Production functions can follow inline
  // test modules or a separate #[cfg(test)] mod tests; declaration.
  const items = /#\s*\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test)\s*\][^{;]*[;{]|\bfn\b[^{;]*[;{]/g;
  let count = 0;
  for (let item; (item = items.exec(code)); ) {
    if (item[0].endsWith(';')) continue;
    const end = blockEnd(code, items.lastIndex - 1);
    if (end < 0) break;
    if (!item[0].startsWith('#') && /->\s*(?:[\w:]+::)?Result\s*</.test(item[0])) {
      const body = code.slice(items.lastIndex, end);
      count += body.match(/\.\s*(?:unwrap|expect)\s*\(|\bpanic!\s*\(/g)?.length ?? 0;
    }
    items.lastIndex = end;
  }
  return count;
}

function rust(context) {
  const manifest = context.owner('Cargo.toml');
  if (!manifest?.relative.startsWith('src/') || !/^\s*\[package\]/m.test(manifest.text)) {
    return 'outside a Cargo package source tree';
  }
  if (!context.input) return 'requires the old and new edit text';
  return introduced(context, rustRisk) || 'no confirmed new panic site in a Result function';
}

function serverPage({ owner, source }) {
  const pkg = owner('package.json');
  if (!pkg || !/^(?:src\/)?app\/(?:.*\/)?(?:page|layout)\.[jt]sx?$/.test(pkg.relative)) {
    return 'outside an App Router page or layout';
  }
  const deps = stackDependencies(pkg.text);
  if (!deps.next || deps.expo) return 'missing or ambiguous router';
  const code = source().replace(nonCode, token => /^["']/.test(token) ? token : ' ');
  if (/^[ \t]*["']use client["']/m.test(code)) return 'already a client component';
  if (/^[ \t]*import\s*["']server-only["']/m.test(code)) return true;
  const imports = /^[ \t]*import\b([^;"']{1,240})\bfrom\s*["']next\/(?:headers|server)["']/gm;
  for (const [, clause] of code.matchAll(imports)) {
    const binding = clause.trim();
    if (/^type\b/.test(binding)) continue;
    const named = /^\{([^{}]*)\}$/.exec(binding);
    if (!named || named[1].split(',').some(part => part.trim() && !/^type\s/.test(part.trim()))) return true;
  }
  return 'no explicit server import';
}

export const languageChecks = [
  { signal: 'typescript-safety', path: /\.[cm]?tsx?$/, tools: ['edit'], check: typescript },
  { signal: 'rust-error', path: /\.rs$/, tools: ['edit'], check: rust },
  { signal: 'next-boundary', path: /\.[jt]sx?$/, tools: ['read'], check: serverPage },
];
