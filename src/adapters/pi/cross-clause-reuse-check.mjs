// Deterministic $0-LLM (<3ms) Cross-Clause Stateful Reuse Check for `happy_path_prolific`
// & `literal_compartmentalizer` builders (e.g. Muse Ember 1.1).
// Fires at most once per stateful class when tests pass after editing a class with mutable
// instance state + thrown errors whose workspace tests only exercise fresh instances.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isTestFilePath } from '../../habit-guards.mjs';
import { readBoundedCheckoutText } from './unread-coherence.mjs';

const JS_TS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', 'vendor']);
const MAX_TEST_FILES = 60;
const MAX_TEST_BYTES = 160 * 1024;

export function extractStatefulThrowingClasses(sourceText) {
  const code = String(sourceText ?? '');
  const classes = [];
  const rxClass = /\b(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b[^{]*\{/g;
  for (const m of code.matchAll(rxClass)) {
    const className = m[1];
    const start = m.index + m[0].length - 1;
    let depth = 0;
    let inStr = null;
    let esc = false;
    let end = -1;
    for (let i = start; i < code.length; i += 1) {
      const ch = code[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        inStr = ch;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) continue;
    const body = code.slice(start + 1, end);
    const hasMutableInstanceField = /\bthis\.(?:#?[A-Za-z_$][A-Za-z0-9_$]*)\s*(?:=|\+=|-=|\+\+|--|\.(?:push|clear|set|delete)\s*\()/.test(body);
    const hasThrow = /\bthrow\s+new\s+[A-Za-z_$]/.test(body);
    if (hasMutableInstanceField && hasThrow) {
      classes.push(className.replace(/^_/, ''));
    }
  }
  return [...new Set(classes)];
}

function collectWorkspaceTestTexts(cwd) {
  const texts = [];
  const stack = [''];
  while (stack.length > 0 && texts.length < MAX_TEST_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
        continue;
      }
      if (!ent.isFile() || !JS_TS_EXTS.has(extname(ent.name).toLowerCase())) continue;
      if (!isTestFilePath(rel)) continue;
      try {
        const abs = join(cwd, rel);
        const st = lstatSync(abs);
        if (st.size <= MAX_TEST_BYTES) texts.push(readFileSync(abs, 'utf8'));
      } catch {
        continue;
      }
      if (texts.length >= MAX_TEST_FILES) break;
    }
  }
  return texts;
}

function testsExercisePostErrorInstanceReuse(testTexts, className) {
  const esc = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rxNewBind = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*=\\s*new\\s+_?${esc}\\b`, 'g');

  for (const txt of testTexts) {
    if (!txt.includes(className)) continue;
    for (const m of txt.matchAll(rxNewBind)) {
      const varName = m[1];
      const windowAfter = txt.slice(m.index + m[0].length, m.index + m[0].length + 650);
      const escVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Check if `throws`/`rejects`/`catch` uses `varName` AND `varName.<method>(` appears again afterward!
      const rxErrorThenReuse = new RegExp(
        `(?:throws|rejects|catch)\\s*\\([\\s\\S]{0,220}?\\b${escVar}\\.[A-Za-z_$][\\s\\S]{0,220}?\\b${escVar}\\.[A-Za-z_$][A-Za-z0-9_$]*\\s*\\(`,
      );
      if (rxErrorThenReuse.test(windowAfter)) return true;
    }
  }
  return false;
}

export function buildCrossClauseReuseNote({ cwd, editedSources = [], reported = new Set() }) {
  if (!cwd || !editedSources.length) return null;

  const candidateClasses = [];
  for (const rel of editedSources) {
    if (!rel || isTestFilePath(rel) || !JS_TS_EXTS.has(extname(rel).toLowerCase())) continue;
    const src = readBoundedCheckoutText(cwd, rel);
    if (!src) continue;
    for (const cls of extractStatefulThrowingClasses(src)) {
      const label = `${cls} (${rel})`;
      if (!reported.has(label)) candidateClasses.push({ label, className: cls });
    }
  }
  if (candidateClasses.length === 0) return null;

  const testTexts = collectWorkspaceTestTexts(cwd);
  if (testTexts.length === 0) return null;

  const unverified = candidateClasses.filter(({ className }) => {
    const constructor = new RegExp(`\\bnew\\s+_?${className.replace(/\$/g, '\\$')}\\b`);
    return testTexts.some(t => constructor.test(t)) &&
      !testsExercisePostErrorInstanceReuse(testTexts, className);
  });
  if (unverified.length === 0) return null;

  const names = [...new Set(unverified.map(u => u.label))].slice(0, 3);
  return {
    key: names.join(','),
    classes: names,
    text: `[Cross-clause stateful reuse check] Your tests exercise ${names.join(', ')}, which mutates instance state and throws errors, but only on fresh instances. Before finishing, verify cross-clause state recovery when reusing the SAME instance after an error (across sync, async, and silent/audit modes if applicable).`,
  };
}
