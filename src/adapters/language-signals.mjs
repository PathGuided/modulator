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

function typescript(context) {
  const pkg = context.owner('tsconfig.json', 'package.json');
  const configured = pkg && (pkg.name === 'package.json'
    ? stackDependencies(pkg.text).typescript
    : pkg.text.replace(nonCode, ' ').trimStart().startsWith('{') && checkJson(pkg.text).parse_ok !== false);
  if (!configured) return 'no owning TypeScript project';
  return introduced(context, tsRisk) || 'no confirmed increase in TypeScript suppressions or casts';
}

function rustRisk(text) {
  const code = text.replace(nonCode, ' ').split(/#\s*\[\s*(?:cfg\(\s*test\s*\)|test)\s*\]/, 1)[0];
  let count = 0;
  for (const body of code.split(/\bfn\s+/).slice(1)) {
    if (!/^[^{;]*->\s*(?:[\w:]+::)?Result\s*</.test(body)) continue;
    const open = body.indexOf('{');
    if (open < 0) continue;
    let depth = 1;
    for (let i = open + 1; i < body.length; i++) {
      if (body[i] === '{') depth++;
      if (body[i] === '}' && --depth === 0) {
        count += body.slice(open, i).match(/\.\s*(?:unwrap|expect)\s*\(|\bpanic!\s*\(/g)?.length ?? 0;
        break;
      }
    }
  }
  return count;
}

function rust(context) {
  const manifest = context.owner('Cargo.toml');
  if (!manifest?.relative.startsWith('src/') || !/^\s*\[package\]/m.test(manifest.text)) {
    return 'outside a Cargo package source tree';
  }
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
  if (/^\s*["']use client["']/m.test(code)) return 'already a client component';
  return /^[ \t]*import[ \t]+(?:["']server-only["']|[^;\n]{0,240}\bfrom\s*["']next\/(?:headers|server)["'])/m.test(code)
    || 'no explicit server import';
}

export const languageChecks = [
  { signal: 'typescript-safety', path: /\.[cm]?tsx?$/, tools: ['edit'], check: typescript },
  { signal: 'rust-error', path: /\.rs$/, tools: ['edit'], check: rust },
  { signal: 'next-boundary', path: /\.[jt]sx?$/, tools: ['read'], check: serverPage },
];
