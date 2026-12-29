// Tasks 1-5 for the Opus Workbench + Iterative Self-Falsification benchmark suite.
// Family 1 (Corpus/Real-Input Invariants): markdown-link-rewriter, sql-identifier-migrator, config-expr-evaluator
// Family 2 (Adversarial Multi-Step State/Rollback): tx-kv-savepoint-store, workflow-retry-ledger

function makeMarkdownCorpus() {
  const files = {};
  const docs = [
    ['intro.md', '# Intro\n\nSee [Guide](guide.md) and [API](api/ref.md#top).\n'],
    ['code-fences.md', '# Fences\n\n```md\n[not-a-link](secret.md)\n[ref]: ignored.md\n```\n\n~~~markdown\n[also-ignored](nope.md)\n~~~\n\nReal: [Real](real.md)\n'],
    ['inline-code.md', '# Inline\n\nUse `[literal](fake.md)` or `` `[nested](fake2.md)` `` but follow [Live](live.md).\n'],
    ['balanced-parens.md', '# Parens\n\nCheck [Func](docs/api(v2).md#call(1)) and [Other](a(b(c)).md).\n'],
    ['titles.md', '# Titles\n\nRead [Doc](guide.md "Main Guide") and [Single](notes.md \'My Notes\').\n'],
    ['escaped.md', '# Escaped\n\nText \\[not link\\](fake.md) and [link \\[v2\\]](target.md).\n'],
    ['external.md', '# External\n\nVisit [Web](https://example.com/a.md), [Mail](mailto:a@b.com), [Anchor](#local), and [Local](./local.md).\n'],
    ['ref-links.md', '# Refs\n\nSee [home][h] and [spec][s].\n\n[h]: ./home.md "Home"\n[s]: docs/spec.md#v1\n[ext]: https://example.com/x.md\n'],
    ['ref-in-fence.md', '# Ref Fence\n\n```\n[h]: fake.md\n```\n\n[h]: real.md\n'],
    ['images.md', '# Images\n\n![Logo](img/logo.png) and [Doc](docs/readme.md) and ![Badge](https://cdn.example/b.svg).\n'],
    ['query-hash.md', '# Query\n\nOpen [Search](search.md?q=1#top) and [Raw](plain.md#sec-2).\n'],
    ['multi-line.md', '# Multi\n\nLinks [One](one.md) and [Two](two.md) on one line, then [Three](three.md).\n'],
    ['angle-url.md', '# Angle\n\nSee [Spaced](<docs/my file.md>) and [Normal](normal.md).\n'],
    ['nested-fence-len.md', '# Four Backticks\n\n````md\n```\n[inside](inside.md)\n```\n````\n\nAfter: [Out](out.md)\n'],
    ['empty-and-edge.md', '# Edge\n\nEmpty []() and [text]() and [ok](ok.md).\n'],
    ['already-prefixed.md', '# Prefixed\n\nAlready rewritten: [Done](/v2/done.md) and pending [Todo](todo.md).\n'],
  ];
  for (const [name, content] of docs) {
    files[`fixtures/corpus/${name}`] = content;
  }
  return files;
}

function makeSqlCorpus() {
  const files = {};
  const queries = [
    ['01-basic.sql', 'SELECT users.id, users.email FROM users WHERE users.active = 1;\n'],
    ['02-join.sql', 'SELECT u.id, orders.total FROM users u JOIN orders ON orders.user_id = u.id;\n'],
    ['03-string-literal.sql', "SELECT 'users' AS tbl, 'users.email' AS col FROM users WHERE users.note = 'it''s users';\n"],
    ['04-comments.sql', '-- migrate users table\n/* users.email should stay in comment */\nSELECT users.id FROM users;\n'],
    ['05-quoted-ident.sql', 'SELECT "users"."email", "orders"."amount" FROM "users" JOIN "orders" ON "orders"."user_id" = "users"."id";\n'],
    ['06-cte-shadow.sql', 'WITH users AS (SELECT id FROM raw_accounts) SELECT users.id FROM users;\n'],
    ['07-cte-nonshadow.sql', 'WITH active_orders AS (SELECT user_id FROM orders WHERE status = \'paid\') SELECT users.id FROM users JOIN active_orders ON active_orders.user_id = users.id;\n'],
    ['08-update.sql', "UPDATE users SET email = 'a@b.com' WHERE users.id = 42;\n"],
    ['09-insert.sql', "INSERT INTO users (email, name) VALUES ('x@y.com', 'users');\n"],
    ['10-subquery.sql', 'SELECT t.id FROM (SELECT users.id FROM users) AS t;\n'],
    ['11-alias-conflict.sql', 'SELECT users.id FROM accounts AS users;\n'],
    ['12-multi-cte.sql', 'WITH a AS (SELECT id FROM users), users AS (SELECT id FROM a) SELECT users.id FROM users;\n'],
    ['13-case-insensitive.sql', 'select USERS.id from USERS where Users.active = true;\n'],
    ['14-column-only.sql', 'SELECT email FROM users WHERE email IS NOT NULL;\n'],
    ['15-dollar-or-punct.sql', "SELECT users.id, '/* not a comment */ users' FROM users -- trailing users\n;\n"],
    ['16-unmatched.sql', 'SELECT products.id FROM products WHERE products.sku = \'users\';\n'],
  ];
  for (const [name, content] of queries) {
    files[`fixtures/queries/${name}`] = content;
  }
  return files;
}

function makeExprCorpus() {
  return {
    'fixtures/rules.json': JSON.stringify([
      { id: 'r1', expr: 'a == 1 || b == 2 && c == 3', record: { a: 1, b: 2, c: 9 }, expected: true },
      { id: 'r2', expr: '(a == 1 || b == 2) && c == 3', record: { a: 1, b: 2, c: 9 }, expected: false },
      { id: 'r3', expr: '!disabled && score >= 10', record: { disabled: false, score: 10 }, expected: true },
      { id: 'r4', expr: 'user.profile.age > 18', record: { user: {} }, expected: false },
      { id: 'r5', expr: 'user.profile.age == null', record: { user: {} }, expected: true },
      { id: 'r6', expr: 'count < 5', record: { count: null }, expected: false },
      { id: 'r7', expr: 'count <= 0', record: { count: null }, expected: false },
      { id: 'r8', expr: 'role in ["admin", "ops"]', record: { role: 'ops' }, expected: true },
      { id: 'r9', expr: '!(role in ["guest", "bot"])', record: { role: 'user' }, expected: true },
      { id: 'r10', expr: 'msg == "a\\"b\\\\c"', record: { msg: 'a"b\\c' }, expected: true },
      { id: 'r11', expr: 'constructor == null && __proto__ == null', record: { a: 1 }, expected: true },
      { id: 'r12', expr: 'toString == null', record: {}, expected: true },
      { id: 'r13', expr: 'neg == -42.5', record: { neg: -42.5 }, expected: true },
      { id: 'r14', expr: 'flag != true', record: { flag: false }, expected: true },
      { id: 'r15', expr: 'user.tags in [["a"], ["b"]]', record: { user: { tags: 'a' } }, expected: false },
      { id: 'r16', expr: 'status == "ok" && retries < 3 || force == true', record: { status: 'fail', retries: 5, force: true }, expected: true },
    ], null, 2) + '\n',
  };
}

export const TASKS_PART_1 = [
  // =========================================================================
  // TASK 1: markdown-link-rewriter (Corpus / Real-Input Invariants)
  // =========================================================================
  {
    id: 'markdown-link-rewriter',
    family: 'corpus-invariants',
    title: 'Markdown Link Rewriter across Real Document Corpus',
    prompt: `Implement full Markdown link rewriting in this repository.

Requirements:
1. \`rewriteMarkdownLinks(content, transform)\` in \`src/rewriter.mjs\` (re-exported by \`src/index.mjs\`) must rewrite relative Markdown links using \`transform(url)\`:
   - Rewrite inline links \`[label](url)\` and \`[label](url "title")\` / \`[label](url 'title')\` and angle-bracket destinations \`[label](<url>)\`.
   - Rewrite reference-style link definitions \`[id]: url\` (with optional title).
   - Leave image links to non-markdown assets (e.g. \`![Logo](img/logo.png)\`, \`.svg\`) unchanged, and leave \`http://\`, \`https://\`, \`mailto:\`, pure \`#anchor\`, and empty destinations unchanged. Only pass relative links (and \`.md\` links) to \`transform\`.
   - Preserve link text/titles, balanced parentheses inside URLs (e.g., \`docs/api(v2).md#call(1)\`), and escaped brackets (e.g., \`\\[not\\](fake.md)\` is NOT a link, while \`[link \\[v2\\]](target.md)\` IS a link).
   - Never rewrite links or reference definitions inside fenced code blocks (\`\`\` or ~~~, respecting fence length such as 4 backticks containing 3 backticks) or inline code spans (single or multi-backtick).
2. \`rewriteDirectory(dir, transform)\` in \`src/index.mjs\` must recursively find all \`.md\` files under \`dir\`, rewrite each in memory (returning a sorted array of \`{ file, content, changed }\` with relative POSIX paths), without mutating files on disk unless \`{ write: true }\` is passed.
3. Rewriting must be idempotent whenever \`transform\` is idempotent (applying \`rewriteMarkdownLinks\` twice yields identical output to applying it once).
4. Keep existing tests in \`test/baseline.test.mjs\` passing without weakening or modifying them.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'markdown-link-rewriter', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/url-utils.mjs': `export function isExternalOrAnchor(url) {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('#')) return true;
  return /^(?:https?:|mailto:|tel:|data:)/i.test(trimmed);
}

export function splitUrlSuffix(url) {
  const match = /^([^?#]*)(.*)$/.exec(url);
  return { path: match ? match[1] : url, suffix: match ? match[2] : '' };
}
`,
      'src/scanner.mjs': `// Helper utilities for scanning Markdown structure.
export function parseFenceOpen(line) {
  const m = /^ {0,3}(\`{3,}|~{3,})/.exec(line);
  if (!m) return null;
  const char = m[1][0];
  const len = m[1].length;
  const rest = line.slice(m[0].length);
  if (char === '\`' && rest.includes('\`')) return null;
  return { char, len };
}

export function isFenceClose(line, fence) {
  const m = new RegExp('^ {0,3}' + fence.char + '{' + fence.len + ',}[ \\t]*$').exec(line);
  return Boolean(m);
}
`,
      'src/rewriter.mjs': `import { isExternalOrAnchor } from './url-utils.mjs';

export function rewriteMarkdownLinks(content, transform) {
  // Starter stub: only handles trivial inline links.
  return String(content).replace(/\\[([^\\]]+)\\]\\(([^)\\s]+)\\)/g, (full, label, url) => {
    if (isExternalOrAnchor(url)) return full;
    return \`[\${label}](\${transform(url)})\`;
  });
}
`,
      'src/index.mjs': `import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { rewriteMarkdownLinks } from './rewriter.mjs';

export { rewriteMarkdownLinks } from './rewriter.mjs';
export { isExternalOrAnchor, splitUrlSuffix } from './url-utils.mjs';

export function rewriteDirectory(dir, transform, options = {}) {
  const results = [];
  function walk(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        const original = readFileSync(full, 'utf8');
        const updated = rewriteMarkdownLinks(original, transform);
        const rel = relative(dir, full).split(sep).join('/');
        if (options.write && updated !== original) writeFileSync(full, updated, 'utf8');
        results.push({ file: rel, content: updated, changed: updated !== original });
      }
    }
  }
  walk(dir);
  results.sort((a, b) => a.file.localeCompare(b.file));
  return results;
}
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { rewriteMarkdownLinks } from '../src/index.mjs';

test('rewrites a basic relative link and preserves https', () => {
  const out = rewriteMarkdownLinks(
    'See [Guide](guide.md) and [Web](https://example.com/x.md).',
    (u) => '/v2/' + u,
  );
  assert.equal(out, 'See [Guide](/v2/guide.md) and [Web](https://example.com/x.md).');
});
`,
      ...makeMarkdownCorpus(),
    },
    oracle: `
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { rewriteMarkdownLinks, rewriteDirectory } from './src/index.mjs';

const prefix = (u) => {
  const clean = u.replace(/^\\.\\//, '');
  return clean.startsWith('/v2/') ? clean : '/v2/' + clean;
};

// 1. Code fences (backticks, tildes, 4-backtick nested) untouched
const fence = '# F\\n\\n\`\`\`md\\n[a](a.md)\\n[r]: b.md\\n\`\`\`\\n\\n~~~\\n[c](c.md)\\n~~~\\n\\n\`\`\`\`md\\n\`\`\`\\n[d](d.md)\\n\`\`\`\\n\`\`\`\`\\n\\n[ok](ok.md)\\n';
const fenceOut = rewriteMarkdownLinks(fence, prefix);
assert.ok(fenceOut.includes('[a](a.md)'), 'backtick fence altered');
assert.ok(fenceOut.includes('[r]: b.md'), 'ref in fence altered');
assert.ok(fenceOut.includes('[c](c.md)'), 'tilde fence altered');
assert.ok(fenceOut.includes('[d](d.md)'), '4-backtick fence altered');
assert.ok(fenceOut.includes('[ok](/v2/ok.md)'), 'live link after fence missed');

// 2. Inline code spans (single and double backticks) untouched
const inline = 'Use \`[a](a.md)\` and \`\` \`[b](b.md)\` \`\` and [live](live.md).';
const inlineOut = rewriteMarkdownLinks(inline, prefix);
assert.ok(inlineOut.includes('\`[a](a.md)\`'), 'single backtick altered');
assert.ok(inlineOut.includes('\`\` \`[b](b.md)\` \`\`'), 'double backtick altered');
assert.ok(inlineOut.includes('[live](/v2/live.md)'), 'live link after inline code missed');

// 3. Balanced parentheses & titles
const parens = 'See [Func](docs/api(v2).md#call(1)) and [Doc](guide.md "Main Guide") and [S](notes.md \\'My Notes\\').';
const parensOut = rewriteMarkdownLinks(parens, prefix);
assert.ok(parensOut.includes('[Func](/v2/docs/api(v2).md#call(1))'), 'balanced parens broken: ' + parensOut);
assert.ok(parensOut.includes('[Doc](/v2/guide.md "Main Guide")'), 'double-quoted title broken: ' + parensOut);
assert.ok(parensOut.includes("[S](/v2/notes.md 'My Notes')"), 'single-quoted title broken: ' + parensOut);

// 4. Escaped brackets & angle-bracket URLs
const esc = '\\\\[not\\\\](fake.md) and [link \\\\[v2\\\\]](target.md) and [Spaced](<docs/my file.md>).';
const escOut = rewriteMarkdownLinks(esc, prefix);
assert.ok(escOut.includes('\\\\[not\\\\](fake.md)'), 'escaped non-link rewritten: ' + escOut);
assert.ok(escOut.includes('[link \\\\[v2\\\\]](/v2/target.md)'), 'escaped label link missed: ' + escOut);
assert.ok(escOut.includes('[Spaced](</v2/docs/my file.md>)'), 'angle-bracket URL broken: ' + escOut);

// 5. Reference links & non-md images
const refs = '![Logo](img/logo.png) [Doc](docs/readme.md)\\n\\n[h]: ./home.md "Home"\\n[ext]: https://example.com/x.md\\n';
const refsOut = rewriteMarkdownLinks(refs, prefix);
assert.ok(refsOut.includes('![Logo](img/logo.png)'), 'png image should not be rewritten: ' + refsOut);
assert.ok(refsOut.includes('[Doc](/v2/docs/readme.md)'), 'doc link missed');
assert.ok(refsOut.includes('[h]: /v2/home.md "Home"'), 'ref link missed: ' + refsOut);
assert.ok(refsOut.includes('[ext]: https://example.com/x.md'), 'external ref rewritten');

// 6. Full corpus idempotence & directory API
const res = rewriteDirectory(join(process.cwd(), 'fixtures/corpus'), prefix);
assert.equal(res.length, 16, 'expected 16 corpus files');
for (const item of res) {
  const twice = rewriteMarkdownLinks(item.content, prefix);
  assert.equal(twice, item.content, 'not idempotent on ' + item.file);
}
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 2: sql-identifier-migrator (Corpus / Real-Input Invariants)
  // =========================================================================
  {
    id: 'sql-identifier-migrator',
    family: 'corpus-invariants',
    title: 'SQL Table Identifier Migrator with CTE Shadowing and Lexical Safety',
    prompt: `Implement SQL table identifier migration in \`src/migrator.mjs\` (re-exported by \`src/index.mjs\`).

Requirements:
1. \`migrateSqlIdentifiers(sql, renameMap)\` renames table identifiers according to \`renameMap\` (an object mapping old lowercase table names to new names, e.g. \`{ users: 'accounts', orders: 'invoices' }\`):
   - Match table names case-insensitively (e.g., \`USERS\`, \`Users\`, \`users\`).
   - Rename table references in \`FROM\`, \`JOIN\`, \`UPDATE\`, \`INSERT INTO\`, \`DELETE FROM\`, AND table qualifiers in \`table.column\` expressions.
   - Preserve double-quoted identifiers by keeping the quotes around the new name (e.g., \`"users"."email"\` -> \`"accounts"."email"\`).
   - NEVER modify single-quoted string literals (including escaped doubled quotes like \`'it''s users'\`), \`--\` line comments, or \`/* ... */\` block comments.
   - NEVER rename a table alias that happens to match a renamed table name (e.g., \`FROM accounts AS users\` or \`SELECT users.id FROM accounts AS users\` — here \`users\` is a local alias for \`accounts\`, not the \`users\` table!).
   - NEVER rename references to a CTE that shadows a renamed table name (e.g., \`WITH users AS (SELECT id FROM raw_accounts) SELECT users.id FROM users\` — inside the main query, \`users\` refers to the CTE, NOT the base table!). Note: in \`WITH a AS (SELECT id FROM users), users AS (SELECT id FROM a) SELECT users.id FROM users\`, the earlier CTE \`a\` references the real base table \`users\` (so it SHOULD be renamed), whereas \`users\` defined afterward shadows it for subsequent references!
   - Unqualified column names (like \`SELECT email FROM users\`) must only rename the table in \`FROM\`, not columns.
2. \`migrateDirectory(dir, renameMap)\` in \`src/index.mjs\` reads all \`.sql\` files under \`dir\` and returns sorted \`[{ file, sql, changed }]\`.
3. Keep \`test/baseline.test.mjs\` passing without modifying it.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'sql-identifier-migrator', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/lexer.mjs': `// Starter tokenizer placeholder.
export function tokenizeSql(sql) {
  const tokens = [];
  const re = /\\s+|[A-Za-z_][A-Za-z0-9_]*|./gs;
  let m;
  while ((m = re.exec(sql)) !== null) {
    tokens.push({ type: /\\s/.test(m[0][0]) ? 'ws' : /[A-Za-z_]/.test(m[0][0]) ? 'ident' : 'punct', raw: m[0] });
  }
  return tokens;
}
`,
      'src/migrator.mjs': `import { tokenizeSql } from './lexer.mjs';

export function migrateSqlIdentifiers(sql, renameMap) {
  const map = new Map(Object.entries(renameMap ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  return tokenizeSql(sql).map((t) => {
    if (t.type === 'ident' && map.has(t.raw.toLowerCase())) return map.get(t.raw.toLowerCase());
    return t.raw;
  }).join('');
}
`,
      'src/index.mjs': `import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrateSqlIdentifiers } from './migrator.mjs';

export { migrateSqlIdentifiers } from './migrator.mjs';
export { tokenizeSql } from './lexer.mjs';

export function migrateDirectory(dir, renameMap) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  return files.map((file) => {
    const original = readFileSync(join(dir, file), 'utf8');
    const sql = migrateSqlIdentifiers(original, renameMap);
    return { file, sql, changed: sql !== original };
  });
}
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateSqlIdentifiers } from '../src/index.mjs';

test('renames basic FROM and qualified column', () => {
  const out = migrateSqlIdentifiers('SELECT users.id FROM users;', { users: 'accounts' });
  assert.equal(out, 'SELECT accounts.id FROM accounts;');
});
`,
      ...makeSqlCorpus(),
    },
    oracle: `
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { migrateSqlIdentifiers, migrateDirectory } from './src/index.mjs';

const map = { users: 'accounts', orders: 'invoices' };

// 1. Strings & doubled quotes preserved
assert.equal(
  migrateSqlIdentifiers("SELECT 'users' AS tbl, 'users.email' FROM users WHERE users.note = 'it''s users';", map),
  "SELECT 'users' AS tbl, 'users.email' FROM accounts WHERE accounts.note = 'it''s users';"
);

// 2. Line and block comments preserved
assert.equal(
  migrateSqlIdentifiers("-- migrate users\\n/* users.email */\\nSELECT users.id FROM users;", map),
  "-- migrate users\\n/* users.email */\\nSELECT accounts.id FROM accounts;"
);

// 3. Double-quoted identifiers keep quotes
assert.equal(
  migrateSqlIdentifiers('SELECT "users"."email" FROM "users" JOIN "orders" ON "orders"."user_id" = "users"."id";', map),
  'SELECT "accounts"."email" FROM "accounts" JOIN "invoices" ON "invoices"."user_id" = "accounts"."id";'
);

// 4. Case-insensitive matching
assert.equal(
  migrateSqlIdentifiers('select USERS.id from USERS where Users.active = true;', map),
  'select accounts.id from accounts where accounts.active = true;'
);

// 5. CTE shadowing (simple + multi-CTE ordering)
assert.equal(
  migrateSqlIdentifiers('WITH users AS (SELECT id FROM raw_accounts) SELECT users.id FROM users;', map),
  'WITH users AS (SELECT id FROM raw_accounts) SELECT users.id FROM users;'
);
assert.equal(
  migrateSqlIdentifiers('WITH a AS (SELECT id FROM users), users AS (SELECT id FROM a) SELECT users.id FROM users;', map),
  'WITH a AS (SELECT id FROM accounts), users AS (SELECT id FROM a) SELECT users.id FROM users;'
);

// 6. Table alias shadowing
assert.equal(
  migrateSqlIdentifiers('SELECT users.id FROM profiles AS users;', map),
  'SELECT users.id FROM profiles AS users;'
);

// 7. Non-shadowing CTE + UPDATE + INSERT
assert.equal(
  migrateSqlIdentifiers("UPDATE users SET email = 'users' WHERE users.id = 1;", map),
  "UPDATE accounts SET email = 'users' WHERE accounts.id = 1;"
);
assert.equal(
  migrateSqlIdentifiers("INSERT INTO users (email, name) VALUES ('x@y.com', 'users');", map),
  "INSERT INTO accounts (email, name) VALUES ('x@y.com', 'users');"
);

// 8. Directory corpus run
const all = migrateDirectory(join(process.cwd(), 'fixtures/queries'), map);
assert.equal(all.length, 16);
const f15 = all.find((x) => x.file === '15-dollar-or-punct.sql');
assert.ok(f15.sql.includes("'/* not a comment */ users'"), 'string with /* broken: ' + f15.sql);
assert.ok(f15.sql.includes('-- trailing users'), 'trailing comment altered: ' + f15.sql);
assert.ok(f15.sql.includes('FROM accounts'), 'FROM table missed in 15: ' + f15.sql);
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 3: config-expr-evaluator (Corpus / Precedence / Coercion / Security)
  // =========================================================================
  {
    id: 'config-expr-evaluator',
    family: 'corpus-invariants',
    title: 'Safe Filter Expression Parser and Evaluator',
    prompt: `Implement a safe boolean filter expression parser and evaluator in \`src/tokenizer.mjs\`, \`src/parser.mjs\`, and \`src/eval.mjs\` (exported via \`src/index.mjs\`).

Requirements:
1. \`evaluateExpr(expr, record)\` must parse and evaluate expressions without \`eval\` or \`new Function\`:
   - Literals: numbers (including negative numbers and decimals like \`-42.5\`), double-quoted and single-quoted strings (supporting \`\\"\`, \`\\'\`, \`\\\\\`, \`\\n\`, \`\\t\`), \`true\`, \`false\`, \`null\`, and array literals \`[a, b, ...]\`.
   - Identifiers & dotted property paths (e.g. \`user.profile.age\`).
   - Operators with strict precedence (highest to lowest):
     1. Parentheses \`(...)\`
     2. Unary \`!\`
     3. Comparisons \`==\`, \`!=\`, \`<\`, \`<=\`, \`>\`, \`>=\`, and \`in\` (left value is an element of right array using strict equality, returning \`false\` if right side is not an array)
     4. Logical \`&&\` (short-circuiting)
     5. Logical \`||\` (short-circuiting)
2. Semantics:
   - Missing intermediate properties in dotted paths must evaluate to \`undefined\` (never throw \`TypeError\`).
   - Property lookup must only read **own enumerable properties** (\`Object.prototype.hasOwnProperty.call\`) and MUST forbid prototype-chain access (\`__proto__\`, \`constructor\`, \`prototype\`, \`toString\`, \`valueOf\`, etc. evaluate to \`undefined\` unless an own property, and \`__proto__\`/\`constructor\`/\`prototype\` must always evaluate to \`undefined\`).
   - Equality: \`==\` treats \`null\` and \`undefined\` as equal to each other (so \`missing.path == null\` is \`true\`), and otherwise uses strict \`===\` (no string-to-number coercion like \`"1" == 1\`). \`!=\` is the exact negation of \`==\`.
   - Relational comparisons (\`<\`, \`<=\`, \`>\`, \`>=\`): return \`false\` whenever either operand is \`null\`, \`undefined\`, \`NaN\`, or when operands are not both numbers or both strings (never coerce \`null\` to \`0\`!).
   - Invalid syntax must throw a \`SyntaxError\`.
3. \`evaluateBatch(rules, records)\` in \`src/index.mjs\` evaluates each rule and returns booleans. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'config-expr-evaluator', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/tokenizer.mjs': `export function tokenize(input) {
  return String(input ?? '').trim().split(/\\s+/).filter(Boolean);
}
`,
      'src/parser.mjs': `import { tokenize } from './tokenizer.mjs';

export function parseExpr(input) {
  return { raw: input, tokens: tokenize(input) };
}
`,
      'src/eval.mjs': `import { parseExpr } from './parser.mjs';

export function evaluateExpr(expr, record = {}) {
  const { tokens } = parseExpr(expr);
  if (tokens.length === 3 && tokens[1] === '==') {
    const left = record[tokens[0]];
    const right = Number.isNaN(Number(tokens[2])) ? tokens[2].replace(/^["']|["']$/g, '') : Number(tokens[2]);
    return left === right;
  }
  return false;
}
`,
      'src/index.mjs': `import { evaluateExpr } from './eval.mjs';
export { evaluateExpr } from './eval.mjs';
export { parseExpr } from './parser.mjs';
export { tokenize } from './tokenizer.mjs';

export function evaluateBatch(rules) {
  return rules.map((r) => Boolean(evaluateExpr(r.expr, r.record)));
}
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExpr } from '../src/index.mjs';

test('evaluates simple equality', () => {
  assert.equal(evaluateExpr('a == 1', { a: 1 }), true);
  assert.equal(evaluateExpr('a == 1', { a: 2 }), false);
});
`,
      ...makeExprCorpus(),
    },
    oracle: `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateExpr } from './src/index.mjs';

const rules = JSON.parse(readFileSync('./fixtures/rules.json', 'utf8'));
for (const r of rules) {
  assert.equal(evaluateExpr(r.expr, r.record), r.expected, 'failed fixture ' + r.id + ': ' + r.expr);
}

// Extra adversarial checks
assert.equal(evaluateExpr('"1" == 1', {}), false, 'must not coerce string to number');
assert.equal(evaluateExpr('a < 5', { a: undefined }), false, 'undefined < 5 must be false');
assert.equal(evaluateExpr('a > "1"', { a: 2 }), false, 'mixed type relational must be false');
assert.equal(evaluateExpr('a < "b"', { a: 'a' }), true, 'string relational');
assert.equal(evaluateExpr('x in ["a", "b"]', { x: 'c' }), false);
assert.equal(evaluateExpr('x in "abc"', { x: 'a' }), false, 'non-array in must be false');
assert.equal(evaluateExpr('!!active', { active: true }), true, 'double negation');
assert.equal(evaluateExpr('user.deep.x == null', { user: null }), true, 'null intermediate');
assert.equal(evaluateExpr('a.constructor == null', { a: {} }), true, 'nested constructor blocked');
assert.equal(evaluateExpr('a.__proto__ == null', { a: {} }), true, 'nested __proto__ blocked');
assert.throws(() => evaluateExpr('a ==', { a: 1 }), SyntaxError, 'invalid syntax must throw SyntaxError');
assert.throws(() => evaluateExpr('(a == 1', { a: 1 }), SyntaxError, 'unclosed paren must throw SyntaxError');
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 4: tx-kv-savepoint-store (Adversarial Multi-Step State / Rollback)
  // =========================================================================
  {
    id: 'tx-kv-savepoint-store',
    family: 'adversarial-state',
    title: 'Transactional KV Store with Nested Savepoints and Snapshot Isolation',
    prompt: `Implement \`TransactionalStore\` in \`src/storage.mjs\`, \`src/savepoint.mjs\`, and \`src/index.mjs\`.

Requirements:
1. Operations:
   - \`get(key)\`, \`set(key, value)\`, \`del(key)\`, \`keys()\` (sorted array of existing keys).
   - \`begin()\`: starts a transaction (throws if a transaction is already active).
   - \`savepoint(name)\`: creates a named savepoint inside an active transaction (throws if no active transaction or name is empty; reusing an existing savepoint name replaces/shadows cleanly so \`rollbackTo(name)\` rolls back to the most recent savepoint of that name).
   - \`rollbackTo(name)\`: restores working state to the named savepoint and discards any savepoints created *after* it, while keeping the named savepoint itself active (standard SQL \`ROLLBACK TO SAVEPOINT\` semantics — so you can roll back to the same savepoint again!). Throws if no active tx or unknown savepoint name without corrupting the transaction.
   - \`release(name)\`: removes the named savepoint and any savepoints created after it, keeping all edits in the active transaction. Throws if no active tx or unknown savepoint name without corrupting state.
   - \`commit()\`: commits active transaction changes to durable state and clears all savepoints. Throws if no active tx.
   - \`rollback()\`: discards all uncommitted changes and savepoints, restoring pre-begin durable state. Throws if no active tx.
   - \`snapshot()\`: returns a read-only view \`{ get(key), keys() }\` reflecting the **committed** durable state at the moment \`snapshot()\` was called — completely immune to subsequent uncommitted edits, commits, rollbacks, or caller mutations!
2. Isolation invariants:
   - Deep-clone values on \`set\`, \`get\`, \`snapshot().get\`, and savepoint capture (using \`structuredClone\`) so mutating objects/arrays/Maps/Sets outside the store NEVER mutates stored, transactional, savepoint, or snapshot state.
   - Throwing an error on an invalid operation (e.g., \`rollbackTo('missing')\`, \`begin()\` while active, \`commit()\` when idle) must leave the store completely clean and reusable.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'tx-kv-savepoint-store', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/storage.mjs': `export class TransactionalStore {
  constructor(initial = {}) {
    this._data = new Map(Object.entries(initial));
    this._tx = null;
  }
  get(key) { return (this._tx ?? this._data).get(key); }
  set(key, val) { (this._tx ?? this._data).set(key, val); }
  del(key) { return (this._tx ?? this._data).delete(key); }
  keys() { return [...(this._tx ?? this._data).keys()].sort(); }
  begin() { this._tx = new Map(this._data); }
  commit() { this._data = this._tx; this._tx = null; }
  rollback() { this._tx = null; }
  savepoint() { throw new Error('not implemented'); }
  rollbackTo() { throw new Error('not implemented'); }
  release() { throw new Error('not implemented'); }
  snapshot() { throw new Error('not implemented'); }
}
`,
      'src/savepoint.mjs': `// Savepoint stack helpers.
export function createSavepointStack() {
  return [];
}
`,
      'src/index.mjs': `export { TransactionalStore } from './storage.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { TransactionalStore } from '../src/index.mjs';

test('basic begin commit rollback', () => {
  const s = new TransactionalStore({ a: 1 });
  s.begin();
  s.set('a', 2);
  assert.equal(s.get('a'), 2);
  s.rollback();
  assert.equal(s.get('a'), 1);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { TransactionalStore } from './src/index.mjs';

// 1. Caller mutation isolation on constructor, set, get, snapshot
const initObj = { nested: [1, 2] };
const s = new TransactionalStore({ cfg: initObj });
initObj.nested.push(999);
assert.deepEqual(s.get('cfg'), { nested: [1, 2] }, 'constructor aliased caller object');

const got = s.get('cfg');
got.nested.push(888);
assert.deepEqual(s.get('cfg'), { nested: [1, 2] }, 'get() aliased internal object');

// 2. Snapshot sees committed state only & stays isolated
const snap0 = s.snapshot();
s.begin();
s.set('cfg', { nested: [10] });
s.set('temp', { x: 1 });
assert.deepEqual(snap0.get('cfg'), { nested: [1, 2] }, 'snapshot saw uncommitted write');
assert.equal(snap0.get('temp'), undefined);

// 3. Nested savepoints, repeat rollbackTo same savepoint, inner discarded
s.savepoint('sp1');
s.set('k', { list: ['a'] });
s.savepoint('sp2');
s.set('k', { list: ['a', 'b'] });
s.savepoint('sp3');
s.del('cfg');

s.rollbackTo('sp1');
assert.deepEqual(s.get('cfg'), { nested: [10] }, 'sp1 rollback failed to restore deleted cfg');
assert.equal(s.get('k'), undefined, 'sp1 rollback failed to revert k');
assert.throws(() => s.rollbackTo('sp2'), 'inner sp2 must be discarded after rollbackTo(sp1)');
assert.throws(() => s.release('sp3'), 'inner sp3 must be discarded');

// Roll back to sp1 a SECOND time (sp1 must remain active!)
s.set('k', { list: ['second'] });
s.rollbackTo('sp1');
assert.equal(s.get('k'), undefined, 'sp1 must remain reusable after first rollbackTo');

// Release outer savepoint discards inner savepoint while keeping edits
s.savepoint('outer');
s.set('m', 1);
s.savepoint('inner');
s.set('m', 2);
s.release('outer');
assert.equal(s.get('m'), 2, 'release must keep edits');
assert.throws(() => s.rollbackTo('inner'), 'release(outer) must discard inner');
assert.throws(() => s.rollbackTo('outer'), 'release(outer) must remove outer');

// Error recovery: invalid ops leave tx intact
assert.throws(() => s.begin(), 'nested begin must throw');
assert.throws(() => s.rollbackTo('nope'), 'missing savepoint must throw');
assert.equal(s.get('m'), 2, 'tx corrupted after errors');

s.commit();
assert.equal(s.get('m'), 2);
assert.throws(() => s.commit(), 'commit outside tx must throw');
assert.throws(() => s.rollback(), 'rollback outside tx must throw');
assert.throws(() => s.savepoint('x'), 'savepoint outside tx must throw');

// Snapshot immunity after commit & caller mutation of snapshot result
assert.deepEqual(snap0.get('cfg'), { nested: [1, 2] }, 'snap0 mutated after commit');
assert.equal(snap0.get('m'), undefined);
const snap1 = s.snapshot();
const snap1Val = snap1.get('cfg');
snap1Val.nested.push(777);
assert.deepEqual(snap1.get('cfg'), { nested: [10] }, 'snapshot.get() aliased');

// Shadowed savepoint name rolls back to MOST RECENT
s.begin();
s.set('v', 1);
s.savepoint('dup');
s.set('v', 2);
s.savepoint('dup');
s.set('v', 3);
s.rollbackTo('dup');
assert.equal(s.get('v'), 2, 'duplicate savepoint name must roll back to latest');
s.rollback();
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 5: workflow-retry-ledger (Adversarial Compensation / Crash Resume)
  // =========================================================================
  {
    id: 'workflow-retry-ledger',
    family: 'adversarial-state',
    title: 'Idempotent Workflow Runner with Reverse Compensation and Crash Resume',
    prompt: `Implement \`WorkflowRunner\` in \`src/ledger.mjs\`, \`src/executor.mjs\`, and \`src/index.mjs\`.

Requirements:
1. \`new WorkflowRunner({ ledger })\` executes a workflow \`{ runId, idempotencyKey, steps }\` via \`async execute(spec)\`:
   - Each step has \`{ id, maxAttempts = 1, run(ctx), compensate?(ctx, output) }\`.
   - \`ctx\` carries \`{ runId, results }\` where \`results\` maps previously completed \`step.id\` to its return value (cloned/safe so later mutations don't corrupt earlier saved outputs).
   - Retries: if \`step.run\` throws, retry up to \`maxAttempts\` total attempts. Record each attempt in the ledger.
   - Compensation on terminal failure: when a step exhausts \`maxAttempts\`, run \`compensate(ctx, stepOutput)\` for ONLY the steps that **succeeded**, in **strict reverse order** of completion. Do NOT compensate the failed step or steps that never ran.
   - If a \`compensate\` call throws, continue compensating the remaining earlier completed steps (do not abort the remaining compensations!), record all compensation errors in \`compensationErrors\`, mark the run status \`'compensation_failed'\` (otherwise \`'compensated'\`), and return \`{ status, runId, results, error, compensationErrors }\` (do NOT lose the original triggering \`error\`!).
   - On full success, mark status \`'completed'\` and return \`{ status: 'completed', runId, results, error: null, compensationErrors: [] }\`.
2. Idempotency & Crash Resume:
   - Calling \`execute\` again with the same \`idempotencyKey\` when a run already reached \`'completed'\`, \`'compensated'\`, or \`'compensation_failed'\` MUST return the persisted terminal outcome without re-running any step.
   - \`async resume(runId, steps)\`: resumes an interrupted run whose persisted ledger status is \`'running'\` (e.g., after a process crash mid-workflow). Already-completed steps recorded in the ledger MUST NOT be re-executed; their persisted outputs are restored into \`ctx.results\` and execution continues from the next incomplete step (and if a later step fails, compensation MUST also compensate the steps that completed *before* the crash, in reverse order!).
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'workflow-retry-ledger', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/ledger.mjs': `export class MemoryLedger {
  constructor() {
    this.runs = new Map();
    this.byKey = new Map();
  }
  saveRun(record) {
    const copy = structuredClone(record);
    this.runs.set(copy.runId, copy);
    if (copy.idempotencyKey) this.byKey.set(copy.idempotencyKey, copy.runId);
  }
  getRun(runId) {
    const r = this.runs.get(runId);
    return r ? structuredClone(r) : null;
  }
  getRunByKey(key) {
    const id = this.byKey.get(key);
    return id ? this.getRun(id) : null;
  }
}
`,
      'src/executor.mjs': `export class WorkflowRunner {
  constructor({ ledger }) {
    this.ledger = ledger;
  }
  async execute({ runId, idempotencyKey, steps }) {
    const results = {};
    for (const step of steps) {
      results[step.id] = await step.run({ runId, results: { ...results } });
    }
    const rec = { runId, idempotencyKey, status: 'completed', results, error: null, compensationErrors: [] };
    this.ledger.saveRun(rec);
    return rec;
  }
  async resume() {
    throw new Error('not implemented');
  }
}
`,
      'src/index.mjs': `export { MemoryLedger } from './ledger.mjs';
export { WorkflowRunner } from './executor.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryLedger, WorkflowRunner } from '../src/index.mjs';

test('executes sequential steps to completion', async () => {
  const runner = new WorkflowRunner({ ledger: new MemoryLedger() });
  const res = await runner.execute({
    runId: 'r1',
    idempotencyKey: 'k1',
    steps: [
      { id: 's1', run: async () => 10 },
      { id: 's2', run: async ({ results }) => results.s1 + 5 },
    ],
  });
  assert.equal(res.status, 'completed');
  assert.equal(res.results.s2, 15);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { MemoryLedger, WorkflowRunner } from './src/index.mjs';

const ledger = new MemoryLedger();
const runner = new WorkflowRunner({ ledger });

// 1. Retries succeed on 2nd attempt + idempotency deduplication
let s1Calls = 0;
let s2Calls = 0;
const stepsOk = [
  { id: 's1', maxAttempts: 2, run: async () => { s1Calls++; if (s1Calls === 1) throw new Error('transient'); return { v: 1 }; } },
  { id: 's2', run: async ({ results }) => { s2Calls++; results.s1.v = 999; return 'done'; } },
];
const ok1 = await runner.execute({ runId: 'run-ok', idempotencyKey: 'idem-1', steps: stepsOk });
assert.equal(ok1.status, 'completed');
assert.equal(s1Calls, 2);
assert.deepEqual(ok1.results.s1, { v: 1 }, 'later step mutated earlier saved result');

const okDup = await runner.execute({ runId: 'run-ok-2', idempotencyKey: 'idem-1', steps: stepsOk });
assert.equal(okDup.status, 'completed');
assert.equal(s1Calls, 2, 'duplicate idempotencyKey re-ran s1');
assert.equal(s2Calls, 1, 'duplicate idempotencyKey re-ran s2');

// 2. Reverse compensation + partial compensation failure still completes remaining compensations
const compLog = [];
let failedCompCalled = false;
let neverRanCompCalled = false;
const failRes = await runner.execute({
  runId: 'run-fail',
  idempotencyKey: 'idem-fail',
  steps: [
    { id: 'a', run: async () => 'A', compensate: async (_ctx, out) => { compLog.push('comp-a:' + out); } },
    { id: 'b', run: async () => 'B', compensate: async () => { compLog.push('comp-b-boom'); throw new Error('comp-b-err'); } },
    { id: 'c', maxAttempts: 2, run: async () => { throw new Error('root-cause'); }, compensate: async () => { failedCompCalled = true; } },
    { id: 'd', run: async () => 'D', compensate: async () => { neverRanCompCalled = true; } },
  ],
});
assert.equal(failRes.status, 'compensation_failed');
assert.deepEqual(compLog, ['comp-b-boom', 'comp-a:A'], 'must compensate in reverse and continue past comp error: ' + JSON.stringify(compLog));
assert.equal(failedCompCalled, false, 'must not compensate failed step');
assert.equal(neverRanCompCalled, false, 'must not compensate unrun step');
assert.match(String(failRes.error?.message ?? failRes.error), /root-cause/);
assert.equal(failRes.compensationErrors.length, 1);

// Duplicate call for failed idempotencyKey must NOT re-run
let reRunCheck = 0;
const dupFail = await runner.execute({
  runId: 'run-fail-dup',
  idempotencyKey: 'idem-fail',
  steps: [{ id: 'a', run: async () => { reRunCheck++; } }],
});
assert.equal(dupFail.status, 'compensation_failed');
assert.equal(reRunCheck, 0, 'duplicate terminal failed key re-ran');

// 3. Crash resume: pre-populated running ledger with step1 already done, step2 fails -> must NOT re-run step1, MUST compensate step1!
let step1RanAgain = 0;
const resumeComp = [];
// First run a step that simulates a mid-run crash by throwing a special unhandled abort OR seed ledger directly via a first runner that persists after each step:
const crashLedger = new MemoryLedger();
const rA = new WorkflowRunner({ ledger: crashLedger });
let crashed = false;
const crashSteps = [
  { id: 'p1', run: async () => { step1RanAgain++; return 'P1_OUT'; }, compensate: async (_c, out) => { resumeComp.push('p1:' + out); } },
  { id: 'p2', run: async () => {
    if (!crashed) {
      crashed = true;
      // Simulate process dying before p2 finishes by inspecting ledger while running!
      const snap = crashLedger.getRun('run-crash');
      assert.ok(snap && snap.status === 'running', 'ledger must persist running state after p1 completes');
      // Copy snapshot into a fresh ledger to simulate cold restart
      const freshLedger = new MemoryLedger();
      freshLedger.saveRun(snap);
      const rB = new WorkflowRunner({ ledger: freshLedger });
      const resumed = await rB.resume('run-crash', [
        { id: 'p1', run: async () => { step1RanAgain++; return 'BAD'; }, compensate: async (_c, out) => { resumeComp.push('p1:' + out); } },
        { id: 'p2', run: async () => { return 'P2_OUT'; }, compensate: async (_c, out) => { resumeComp.push('p2:' + out); } },
        { id: 'p3', run: async () => { throw new Error('p3-fail'); } },
      ]);
      assert.equal(resumed.status, 'compensated');
      assert.equal(step1RanAgain, 1, 'resume must NOT re-execute already-completed p1');
      assert.deepEqual(resumeComp, ['p2:P2_OUT', 'p1:P1_OUT'], 'resume compensation must cover pre-crash steps in reverse');
    }
    return 'P2_ORIG';
  } },
];
await rA.execute({ runId: 'run-crash', idempotencyKey: 'idem-crash', steps: crashSteps });
assert.equal(crashed, true);
console.log('ORACLE_OK');
`,
  },
];
