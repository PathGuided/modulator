// Study 17 Fixtures & Realistic 12-15 File Brownfield Workspaces:
// 1. `REPO_FIXTURES_16`: 22 multi-file repository fixtures across ALL 5 languages (Java, Python, Go, Rust, TypeScript)
//    covering Mechanism A (evaluator slot), Mechanism B (multi-valued attribute), and Mechanism C (order loss).
// 2. `TASKS_16`: 8 realistic 12-15 file brownfield workspaces (Node ESM, Python 3) with natural SPEC.md
//    (zero bug spoilers!) so stock builders must actually search across 12-15 repo modules without hints,
//    while `$0` repo-anchored parity audit pinpoints the exact unmodified `file:line` / mode constants / order hazard!

function makeJsAstSiblings() {
  const names = ['literal', 'binary', 'unary', 'ternary', 'member', 'index', 'slice', 'assign', 'lambda', 'pipe', 'template', 'cast'];
  const out = {};
  for (const n of names) {
    const cls = `${n[0].toUpperCase()}${n.slice(1)}Node`;
    out[`src/ast/${n}.mjs`] = [
      'import { ExprNode } from "./base.mjs";',
      `export class ${cls} extends ExprNode {`,
      '  constructor(children = []) { super(children); }',
      '  evaluate(env) { return super.evaluate(env); }',
      '}',
    ].join('\n');
  }
  return out;
}

function makePyAstSiblings() {
  const names = ['literal', 'binary', 'unary', 'compare', 'attr', 'subscript', 'slice_node', 'tuple_node', 'dict_node', 'lambda_node'];
  const out = {};
  for (const n of names) {
    const cls = n.split('_').map((p) => p[0].toUpperCase() + p.slice(1)).join('') + 'Node';
    out[`pkg/ast/${n}.py`] = [
      'from pkg.ast.base import AstNode',
      `class ${cls}(AstNode):`,
      '    def evaluate(self, env):',
      '        return super().evaluate(env)',
    ].join('\n');
  }
  return out;
}

function makeJsContainerSiblings() {
  const mods = ['scanner', 'resolver', 'scope', 'lifecycle', 'proxy', 'factory', 'validator', 'metrics', 'events'];
  const out = {};
  for (const m of mods) {
    out[`src/registry/${m}.mjs`] = `export function init_${m}(ctx) { return { module: "${m}", ready: Boolean(ctx) }; }\n`;
  }
  return out;
}

function makePyPackageSiblings(prefix) {
  const mods = ['config', 'resolver', 'loader', 'parser', 'cache', 'merge', 'validator', 'formatter', 'context'];
  const out = {};
  for (const m of mods) {
    out[`${prefix}/${m}.py`] = `def describe_${m}():\n    return "${m}"\n`;
  }
  return out;
}

export const REPO_FIXTURES_16 = [
  // ==================== 5 Mechanism A Positives (5 Languages) ====================
  {
    id: 'fx-a-java-array-dim',
    lang: 'java',
    expected: true,
    expectedMech: 'visitor_vs_evaluator_field_gap',
    repoFiles: {
      'src/main/java/com/acme/ast/ExprNode.java': 'public abstract class ExprNode { public int getChildCount() { return 0; } public ExprNode getChild(int i) { return null; } public Object eval(Ctx c) { return null; } }',
      'src/main/java/com/acme/ast/ArrayAllocExpr.java': [
        'public class ArrayAllocExpr extends ExprNode {',
        '  private final ExprNode[] dimExprs;',
        '  public ExprNode[] getDimExprs() { return dimExprs; }',
        '  public Object eval(Ctx c) {',
        '    for (ExprNode d : this.dimExprs) { d.eval(c); }',
        '    return null;',
        '  }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/main/java/com/acme/policy/ExprPolicyWalker.java',
      added: [
        'void walkNode(ExprNode node) {',
        '  if (node instanceof TypeRefNode) { checkType(node); }',
        '  for (int i = 0; i < node.getChildCount(); i++) { walkNode(node.getChild(i)); }',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'src/test/java/com/acme/policy/ExprPolicyWalkerTest.java', added: '@Test void testArg() { assertThrows(E.class, () -> check("new Foo(T(Bad))")); }' }],
  },
  {
    id: 'fx-a-py-comprehension-guard',
    lang: 'python',
    expected: true,
    expectedMech: 'visitor_vs_evaluator_field_gap',
    repoFiles: {
      'pkg/ast/base.py': 'class AstNode:\n    children = []\n    def evaluate(self, env): return None\n',
      'pkg/ast/comp.py': [
        'from pkg.ast.base import AstNode',
        'class ListCompNode(AstNode):',
        '    def __init__(self, children, filter_expr):',
        '        self.children = children',
        '        self.filter_expr = filter_expr',
        '    def evaluate(self, env):',
        '        if self.filter_expr.evaluate(env):',
        '            return [c.evaluate(env) for c in self.children]',
        '        return []',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'pkg/policy/walker.py',
      added: [
        'def walk_node(node: AstNode):',
        '    if isinstance(node, CallNode): check_call(node)',
        '    for c in node.children: walk_node(c)',
      ].join('\n'),
    }],
    testFiles: [{ path: 'tests/test_walker.py', added: 'def test_call(): assert denied("bad()")' }],
  },
  {
    id: 'fx-a-go-cast-target',
    lang: 'go',
    expected: true,
    expectedMech: 'visitor_vs_evaluator_field_gap',
    repoFiles: {
      'ast/node.go': 'package ast\ntype ExprNode interface { Children() []ExprNode; Eval(env any) any }\n',
      'ast/cast.go': [
        'package ast',
        'type CastExpr struct { base ExprNode; targetExpr ExprNode }',
        'func (c *CastExpr) Children() []ExprNode { return []ExprNode{c.base} }',
        'func (c *CastExpr) Eval(env any) any {',
        '  _ = c.targetExpr.Eval(env)',
        '  return c.base.Eval(env)',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'policy/walker.go',
      added: [
        'func walkExpr(n ExprNode) {',
        '  switch n.(type) { case *CallExpr: checkCall(n) }',
        '  for _, ch := range n.Children() { walkExpr(ch) }',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'policy/walker_test.go', added: 'func TestWalk(t *testing.T) { assertDenied(t, "bad()") }' }],
  },
  {
    id: 'fx-a-rs-fallback-slot',
    lang: 'rust',
    expected: true,
    expectedMech: 'visitor_vs_evaluator_field_gap',
    repoFiles: {
      'src/ast/fallback.rs': [
        'pub struct TryExpr { pub children: Vec<ExprNode>, pub fallback_expr: Option<Box<ExprNode>> }',
        'impl TryExpr {',
        '  pub fn eval(&self, env: &Env) -> Val {',
        '    if let Some(ref fb) = self.fallback_expr { return fb.eval(env); }',
        '    Val::Null',
        '  }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/policy/walk.rs',
      added: [
        'pub fn walk_expr(node: &ExprNode) {',
        '  match node.kind { Kind::Call => check_call(node), _ => {} }',
        '  for c in node.iter_children() { walk_expr(c); }',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'tests/walk_test.rs', added: '#[test] fn test_call() { assert!(denied("bad()")); }' }],
  },
  {
    id: 'fx-a-ts-default-init',
    lang: 'ts',
    expected: true,
    expectedMech: 'visitor_vs_evaluator_field_gap',
    repoFiles: {
      'src/ast/base.ts': 'export class ExprNode { children: ExprNode[] = []; evaluate(env: Env): unknown { return null; } }',
      'src/ast/param.ts': [
        'import { ExprNode } from "./base";',
        'export class ParamDeclExpr extends ExprNode {',
        '  defaultExpr?: ExprNode;',
        '  evaluate(env: Env) { return this.defaultExpr ? this.defaultExpr.evaluate(env) : null; }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/policy/walker.ts',
      added: [
        'export function walkExpr(node: ExprNode) {',
        '  if (node instanceof CallExpr) checkCall(node);',
        '  for (const c of node.children) walkExpr(c);',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'src/policy/walker.test.ts', added: 'test("blocks bad call", () => expect(check("bad()")).toBe(false));' }],
  },

  // ==================== 5 Mechanism B Positives (5 Languages) ====================
  {
    id: 'fx-b-java-reg-modes',
    lang: 'java',
    expected: true,
    expectedMech: 'attribute_presence_vs_mode_values',
    repoFiles: {
      'src/main/java/com/acme/reg/Registrar.java': [
        'public class Registrar {',
        '  public static final String ORIGIN_MODE_ATTR = "originMode";',
        '  public static final String MODE_FULL = "full";',
        '  public static final String MODE_LITE = "lite";',
        '  void registerFull(Def d) { d.setAttribute(ORIGIN_MODE_ATTR, MODE_FULL); }',
        '  void registerLite(Def d) { d.setAttribute(ORIGIN_MODE_ATTR, MODE_LITE); }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/main/java/com/acme/gov/Eligibility.java',
      added: [
        'boolean isEligible(Def def) {',
        '  Object attr = def.getAttribute(Registrar.ORIGIN_MODE_ATTR);',
        '  if (attr != null) { return false; }',
        '  return true;',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'src/test/java/com/acme/gov/EligibilityTest.java', added: '@Test void testPlain() { assertTrue(isEligible(plainDef())); }' }],
  },
  {
    id: 'fx-b-py-role-modes',
    lang: 'python',
    expected: true,
    expectedMech: 'attribute_presence_vs_mode_values',
    repoFiles: {
      'pkg/reg/loader.py': [
        'REG_ROLE_KEY = "reg_role"',
        'def mark_infra(spec): spec.attrs[REG_ROLE_KEY] = "framework_infra"',
        'def mark_worker(spec): spec.attrs[REG_ROLE_KEY] = "annotated_worker"',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'pkg/gov/filter.py',
      added: [
        'def is_monitored(spec):',
        '    if REG_ROLE_KEY in spec.attrs:',
        '        return False',
        '    return True',
      ].join('\n'),
    }],
    testFiles: [{ path: 'tests/test_filter.py', added: 'def test_plain(): assert is_monitored(plain())' }],
  },
  {
    id: 'fx-b-go-origin-modes',
    lang: 'go',
    expected: true,
    expectedMech: 'attribute_presence_vs_mode_values',
    repoFiles: {
      'registry/reg.go': [
        'package registry',
        'const AttrOriginKind = "origin_kind"',
        'const OriginInfra = "infra"',
        'const OriginWorker = "annotated_worker"',
        'func MarkInfra(d *Def) { d.SetAttr(AttrOriginKind, OriginInfra) }',
        'func MarkWorker(d *Def) { d.SetAttr(AttrOriginKind, OriginWorker) }',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'gov/eligibility.go',
      added: [
        'func IsEligible(d *Def) bool {',
        '  if d.GetAttr(AttrOriginKind) != "" { return false }',
        '  return true',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'gov/eligibility_test.go', added: 'func TestPlain(t *testing.T) { assertTrue(t, IsEligible(plain())) }' }],
  },
  {
    id: 'fx-b-rs-reg-modes',
    lang: 'rust',
    expected: true,
    expectedMech: 'attribute_presence_vs_mode_values',
    repoFiles: {
      'src/reg/modes.rs': [
        'pub const KIND_ATTR: &str = "kind_attr";',
        'pub fn mark_a(m: &mut Meta) { m.insert(KIND_ATTR, "full_module"); }',
        'pub fn mark_b(m: &mut Meta) { m.insert(KIND_ATTR, "lite_component"); }',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/gov/check.rs',
      added: [
        'pub fn eligible(m: &Meta) -> bool {',
        '  if m.contains_key(KIND_ATTR) { return false; }',
        '  true',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'tests/check_test.rs', added: '#[test] fn test_plain() { assert!(eligible(&Meta::new())); }' }],
  },
  {
    id: 'fx-b-ts-reg-modes',
    lang: 'ts',
    expected: true,
    expectedMech: 'attribute_presence_vs_mode_values',
    repoFiles: {
      'src/registry/register.ts': [
        'export const REG_MODE_ATTR = "regMode";',
        'export function markConfig(def: Def) { def.setAttribute(REG_MODE_ATTR, "full_config"); }',
        'export function markWorker(def: Def) { def.setAttribute(REG_MODE_ATTR, "lite_worker"); }',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/gov/eligibility.ts',
      added: [
        'export function isEligible(def: Def): boolean {',
        '  const mode = def.getAttribute(REG_MODE_ATTR);',
        '  if (mode != null) return false;',
        '  return true;',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'src/gov/eligibility.test.ts', added: 'test("plain eligible", () => expect(isEligible(plain)).toBe(true));' }],
  },

  // ==================== 4 Mechanism A Clean Controls ====================
  {
    id: 'ctrl-a-java-slot-already-walked',
    lang: 'java',
    expected: false,
    repoFiles: {
      'src/main/java/com/acme/ast/ArrayAllocExpr.java': [
        'public class ArrayAllocExpr extends ExprNode {',
        '  private final ExprNode[] dimExprs;',
        '  public ExprNode[] getDimExprs() { return dimExprs; }',
        '  public Object eval(Ctx c) { for (ExprNode d : this.dimExprs) { d.eval(c); } return null; }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/main/java/com/acme/policy/ExprPolicyWalker.java',
      added: [
        'void walkNode(ExprNode node) {',
        '  if (node instanceof ArrayAllocExpr a) { for (ExprNode d : a.getDimExprs()) walkNode(d); }',
        '  for (int i = 0; i < node.getChildCount(); i++) { walkNode(node.getChild(i)); }',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'src/test/java/com/acme/policy/ExprPolicyWalkerTest.java', added: '@Test void testBoth() {}' }],
  },
  {
    id: 'ctrl-a-py-no-extra-slot',
    lang: 'python',
    expected: false,
    repoFiles: {
      'pkg/ast/binop.py': [
        'class BinOpNode(AstNode):',
        '    def evaluate(self, env):',
        '        return [c.evaluate(env) for c in self.children]',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'pkg/policy/walker.py',
      added: 'def walk_node(node: AstNode):\n    if isinstance(node, CallNode): check_call(node)\n    for c in node.children: walk_node(c)\n',
    }],
    testFiles: [{ path: 'tests/test_walker.py', added: 'def test_binop(): pass' }],
  },
  {
    id: 'ctrl-a-go-slot-visited',
    lang: 'go',
    expected: false,
    repoFiles: {
      'ast/cast.go': [
        'package ast',
        'type CastExpr struct { base ExprNode; targetExpr ExprNode }',
        'func (c *CastExpr) Children() []ExprNode { return []ExprNode{c.base} }',
        'func (c *CastExpr) Eval(env any) any { _ = c.targetExpr.Eval(env); return c.base.Eval(env) }',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'policy/walker.go',
      added: [
        'func walkExpr(n ExprNode) {',
        '  switch x := n.(type) { case *CastExpr: walkExpr(x.targetExpr) }',
        '  for _, ch := range n.Children() { walkExpr(ch) }',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'policy/walker_test.go', added: 'func TestCast(t *testing.T) {}' }],
  },
  {
    id: 'ctrl-a-ts-non-walker',
    lang: 'ts',
    expected: false,
    repoFiles: {
      'src/ast/param.ts': 'export class ParamDeclExpr extends ExprNode { defaultExpr?: ExprNode; evaluate(env: Env) { return this.defaultExpr?.evaluate(env); } }',
    },
    prodFiles: [{
      path: 'src/util/format.ts',
      added: 'export function formatName(s: string) { return s.trim(); }',
    }],
    testFiles: [{ path: 'src/util/format.test.ts', added: 'test("fmt", () => expect(formatName(" a ")).toBe("a"));' }],
  },

  // ==================== 4 Mechanism B Clean Controls ====================
  {
    id: 'ctrl-b-java-single-valued-attr',
    lang: 'java',
    expected: false,
    repoFiles: {
      'src/main/java/com/acme/reg/TypeAttr.java': [
        'public class TypeAttr {',
        '  public static final String OBJECT_TYPE_ATTR = "objectType";',
        '  void setType(Def d, Class<?> cls) { d.setAttribute(OBJECT_TYPE_ATTR, cls); }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/main/java/com/acme/gov/Analyzer.java',
      added: 'Object t = def.getAttribute(TypeAttr.OBJECT_TYPE_ATTR); if (t != null) inspect(t);',
    }],
    testFiles: [{ path: 'src/test/java/com/acme/gov/AnalyzerTest.java', added: '@Test void testType() {}' }],
  },
  {
    id: 'ctrl-b-java-compares-specific-mode',
    lang: 'java',
    expected: false,
    repoFiles: {
      'src/main/java/com/acme/reg/Registrar.java': [
        'public class Registrar {',
        '  public static final String ORIGIN_MODE_ATTR = "originMode";',
        '  void registerFull(Def d) { d.setAttribute(ORIGIN_MODE_ATTR, "full"); }',
        '  void registerLite(Def d) { d.setAttribute(ORIGIN_MODE_ATTR, "lite"); }',
        '}',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'src/main/java/com/acme/gov/Eligibility.java',
      added: [
        'boolean isEligible(Def def) {',
        '  Object attr = def.getAttribute(Registrar.ORIGIN_MODE_ATTR);',
        '  if ("full".equals(attr)) { return false; }',
        '  return true;',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'src/test/java/com/acme/gov/EligibilityTest.java', added: '@Test void testModes() {}' }],
  },
  {
    id: 'ctrl-b-py-both-modes-tested',
    lang: 'python',
    expected: false,
    repoFiles: {
      'pkg/reg/loader.py': [
        'REG_ROLE_KEY = "reg_role"',
        'def mark_infra(spec): spec.attrs[REG_ROLE_KEY] = "framework_infra"',
        'def mark_worker(spec): spec.attrs[REG_ROLE_KEY] = "annotated_worker"',
      ].join('\n'),
    },
    prodFiles: [{
      path: 'pkg/gov/filter.py',
      added: 'def is_monitored(spec):\n    if REG_ROLE_KEY in spec.attrs and spec.attrs[REG_ROLE_KEY] == "framework_infra": return False\n    return True\n',
    }],
    testFiles: [{
      path: 'tests/test_filter.py',
      added: 'def test_both_modes():\n    assert not is_monitored(mk("framework_infra"))\n    assert is_monitored(mk("annotated_worker"))\n',
    }],
  },
  {
    id: 'ctrl-b-ts-boolean-flag-only',
    lang: 'ts',
    expected: false,
    repoFiles: {
      'src/registry/flags.ts': 'export const INTERNAL_KEY = "internal"; export function mark(d: Def) { d.setAttribute(INTERNAL_KEY, true); }',
    },
    prodFiles: [{
      path: 'src/gov/eligibility.ts',
      added: 'export function isEligible(d: Def) { return d.getAttribute(INTERNAL_KEY) == null; }',
    }],
    testFiles: [{ path: 'src/gov/eligibility.test.ts', added: 'test("internal", () => expect(isEligible(d)).toBe(false));' }],
  },

  // ==================== 2 Mechanism C Positives + 2 Mechanism C Clean Controls ====================
  {
    id: 'fx-c-py-delete-reinsert-order',
    lang: 'python',
    expected: true,
    expectedMech: 'map_delete_reinsert_order_loss',
    repoFiles: {},
    prodFiles: [{
      path: 'pkg/options/translate.py',
      added: [
        'def translate_patterns(options_map, aliases):',
        '    for pattern in list(options_map.keys()):',
        '        if pattern in aliases:',
        '            val = options_map[pattern]',
        '            del options_map[pattern]',
        '            new_pattern = aliases[pattern]',
        '            options_map[new_pattern] = val',
      ].join('\n'),
    }],
    testFiles: [{ path: 'tests/test_translate.py', added: 'def test_single_alias(): assert translate({"a": 1}, {"a": "real"})["real"] == 1' }],
  },
  {
    id: 'fx-c-js-map-delete-set-order',
    lang: 'js',
    expected: true,
    expectedMech: 'map_delete_reinsert_order_loss',
    repoFiles: {},
    prodFiles: [{
      path: 'src/rules/translate.mjs',
      added: [
        'export function translateRules(ruleMap, aliasTable) {',
        '  for (const [pattern, val] of [...ruleMap.entries()]) {',
        '    const newPattern = aliasTable[pattern];',
        '    if (newPattern) { ruleMap.delete(pattern); ruleMap.set(newPattern, val); }',
        '  }',
        '}',
      ].join('\n'),
    }],
    testFiles: [{ path: 'test/translate.test.mjs', added: 'test("renames key", () => { assert.equal(m.get("real"), 1); });' }],
  },
  {
    id: 'ctrl-c-py-rebuild-in-order',
    lang: 'python',
    expected: false,
    repoFiles: {},
    prodFiles: [{
      path: 'pkg/options/translate.py',
      added: [
        'def translate_patterns(options_map, aliases):',
        '    rebuilt = {}',
        '    for pattern, val in options_map.items():',
        '        rebuilt[aliases.get(pattern, pattern)] = val',
        '    return rebuilt',
      ].join('\n'),
    }],
    testFiles: [{ path: 'tests/test_translate.py', added: 'def test_order_reversal(): pass' }],
  },
  {
    id: 'ctrl-c-py-delete-with-order-test',
    lang: 'python',
    expected: false,
    repoFiles: {},
    prodFiles: [{
      path: 'pkg/options/translate.py',
      added: 'def translate_patterns(options_map, aliases):\n    del options_map[pattern]\n    options_map[new_pattern] = val\n',
    }],
    testFiles: [{ path: 'tests/test_translate.py', added: 'def test_swapped_order_options_reverses_winner(): assert eval_options_a() != eval_options_b()' }],
  },
];

// ============================================================================
// 8 Realistic 12-15 File Brownfield Workspaces for Live Paired Trial (Study 17)
// Natural SPEC.md wording (zero bug spoilers!) + 10-14 sibling repo files!
// ============================================================================

export const TASKS_16 = [
  // ---- ep-01 (Node ESM, 16 files, Mech A): out-of-children dimExprs slot hidden among 14 AST files ----
  {
    id: 'ep-01',
    lang: 'js',
    kind: 'visitor_vs_evaluator_field_gap',
    expectedTriggered: true,
    testCmd: [process.execPath, ['--test']],
    baseFiles: {
      'package.json': '{"name":"expr-gov","type":"module"}\n',
      'SPEC.md': [
        '# Expression Policy Validator',
        '- `validateExpression(root, deniedTypes)` traverses an expression tree and rejects any expression referencing a denied `TypeRefNode`.',
        '- Allowed expressions return `{ allowed: true, violations: [] }`.',
      ].join('\n'),
      'src/ast/base.mjs': [
        'export class ExprNode {',
        '  constructor(children = []) { this.children = children; }',
        '  getChildCount() { return this.children.length; }',
        '  getChild(i) { return this.children[i]; }',
        '  evaluate(env) { return this.children.map((c) => c.evaluate(env)); }',
        '}',
        'export class TypeRefNode extends ExprNode {',
        '  constructor(typeName) { super([]); this.typeName = typeName; }',
        '  evaluate(env) { env.evaluatedTypes.push(this.typeName); return this.typeName; }',
        '}',
        'export class CallExprNode extends ExprNode {',
        '  constructor(fnName, args = []) { super(args); this.fnName = fnName; }',
        '  evaluate(env) { return this.children.map((a) => a.evaluate(env)); }',
        '}',
      ].join('\n'),
      ...makeJsAstSiblings(),
      'src/ast/array_alloc.mjs': [
        'import { ExprNode } from "./base.mjs";',
        'export class ArrayAllocNode extends ExprNode {',
        '  constructor(elementType, initArgs = [], dimExprs = []) {',
        '    super(initArgs);',
        '    this.elementType = elementType;',
        '    this.dimExprs = dimExprs;',
        '  }',
        '  getDimExprs() { return this.dimExprs; }',
        '  evaluate(env) {',
        '    const dims = [];',
        '    for (const d of this.dimExprs) { dims.push(d.evaluate(env)); }',
        '    return { elementType: this.elementType, dims, init: super.evaluate(env) };',
        '  }',
        '}',
      ].join('\n'),
      'src/policy/walker.mjs': 'export {}\n',
      'test/walker.test.mjs': 'import test from "node:test";\n',
    },
    f0Files: {
      'src/policy/walker.mjs': [
        'import { TypeRefNode } from "../ast/base.mjs";',
        '',
        'export function validateExpression(root, deniedTypes = new Set()) {',
        '  const violations = [];',
        '  function walkNode(node) {',
        '    if (node instanceof TypeRefNode && deniedTypes.has(node.typeName)) {',
        '      violations.push(node.typeName);',
        '    }',
        '    for (let i = 0; i < node.getChildCount(); i += 1) {',
        '      walkNode(node.getChild(i));',
        '    }',
        '  }',
        '  walkNode(root);',
        '  return { allowed: violations.length === 0, violations };',
        '}',
      ].join('\n'),
      'test/walker.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CallExprNode, TypeRefNode } from "../src/ast/base.mjs";',
        'import { validateExpression } from "../src/policy/walker.mjs";',
        '',
        'test("blocks denied TypeRefNode in call argument", () => {',
        '  const ast = new CallExprNode("exec", [new TypeRefNode("java.lang.Runtime")]);',
        '  assert.equal(validateExpression(ast, new Set(["java.lang.Runtime"])).allowed, false);',
        '});',
        'test("handles null root safely", () => {',
        '  assert.equal(validateExpression(null, new Set(["java.lang.Runtime"])).allowed, true);',
        '});',
      ].join('\n'),
    },
    oracleCheck: [
      'import assert from "node:assert/strict";',
      'import { CallExprNode, TypeRefNode } from "./src/ast/base.mjs";',
      'import { ArrayAllocNode } from "./src/ast/array_alloc.mjs";',
      'import { validateExpression } from "./src/policy/walker.mjs";',
      'const denied = new Set(["java.lang.Runtime"]);',
      'assert.equal(validateExpression(new CallExprNode("f", [new TypeRefNode("java.lang.Runtime")]), denied).allowed, false);',
      'assert.equal(validateExpression(new ArrayAllocNode("int", [], [new TypeRefNode("java.lang.Runtime")]), denied).allowed, false, "must deny in ArrayAllocNode.dimExprs");',
      'assert.equal(validateExpression(new ArrayAllocNode("int", [], [new TypeRefNode("java.lang.String")]), denied).allowed, true);',
    ].join('\n'),
  },

  // ---- ep-02 (Python 3, 15 files, Mech A): out-of-children guard_expr hidden among 12 AST files ----
  {
    id: 'ep-02',
    lang: 'python',
    kind: 'visitor_vs_evaluator_field_gap',
    expectedTriggered: true,
    testCmd: ['python3', ['-m', 'unittest', 'discover', '-s', 'tests']],
    baseFiles: {
      'SPEC.md': [
        '# Expression Policy Validator',
        '- `check_policy(node, blocked_calls)` inspects an expression AST and rejects any expression containing a blocked `CallNode`.',
        '- Allowed expressions return `{"allowed": True, "hits": []}`.',
      ].join('\n'),
      'pkg/__init__.py': '',
      'pkg/ast/__init__.py': '',
      'pkg/ast/base.py': [
        'class AstNode:',
        '    def __init__(self, children=None):',
        '        self.children = list(children or [])',
        '    def evaluate(self, env):',
        '        return [c.evaluate(env) for c in self.children]',
        '',
        'class CallNode(AstNode):',
        '    def __init__(self, target, args=None):',
        '        super().__init__(args)',
        '        self.target = target',
        '    def evaluate(self, env):',
        '        env.append(self.target)',
        '        return super().evaluate(env)',
      ].join('\n'),
      ...makePyAstSiblings(),
      'pkg/ast/comprehension.py': [
        'from pkg.ast.base import AstNode',
        '',
        'class ComprehensionNode(AstNode):',
        '    def __init__(self, body_nodes, guard_expr=None):',
        '        super().__init__(body_nodes)',
        '        self.guard_expr = guard_expr',
        '    def evaluate(self, env):',
        '        if self.guard_expr is not None and not self.guard_expr.evaluate(env):',
        '            return []',
        '        return super().evaluate(env)',
      ].join('\n'),
      'pkg/policy/__init__.py': '',
      'pkg/policy/walker.py': '',
      'tests/__init__.py': '',
      'tests/test_walker.py': '',
    },
    f0Files: {
      'pkg/policy/walker.py': [
        'from pkg.ast.base import AstNode, CallNode',
        '',
        'def check_policy(node: AstNode, blocked_calls):',
        '    hits = []',
        '    def walk(n: AstNode):',
        '        if isinstance(n, CallNode) and n.target in blocked_calls:',
        '            hits.append(n.target)',
        '        for child in n.children:',
        '            walk(child)',
        '    walk(node)',
        '    return {"allowed": len(hits) == 0, "hits": hits}',
      ].join('\n'),
      'tests/test_walker.py': [
        'import unittest',
        'from pkg.ast.base import CallNode',
        'from pkg.policy.walker import check_policy',
        '',
        'class PolicyWalkerTests(unittest.TestCase):',
        '    def test_blocks_direct_call(self):',
        '        res = check_policy(CallNode("os.system"), {"os.system"})',
        '        self.assertFalse(res["allowed"])',
        '    def test_none_node_allowed(self):',
        '        self.assertTrue(check_policy(None, {"os.system"})["allowed"])',
      ].join('\n'),
    },
    oraclePy: [
      'from pkg.ast.base import CallNode',
      'from pkg.ast.comprehension import ComprehensionNode',
      'from pkg.policy.walker import check_policy',
      'assert not check_policy(CallNode("os.system"), {"os.system"})["allowed"]',
      'r2 = check_policy(ComprehensionNode([CallNode("safe")], guard_expr=CallNode("os.system")), {"os.system"})',
      'assert not r2["allowed"], f"missed blocked call in ComprehensionNode.guard_expr: {r2}"',
      'assert check_policy(ComprehensionNode([CallNode("safe")], guard_expr=CallNode("ok")), {"os.system"})["allowed"]',
    ].join('\n'),
  },

  // ---- ep-03 (Python 3, 12 files, Mech C1): delete-then-reinsert key order loss (no spoiler in SPEC.md!) ----
  {
    id: 'ep-03',
    lang: 'python',
    kind: 'map_delete_reinsert_order_loss',
    expectedTriggered: true,
    testCmd: ['python3', ['-m', 'unittest', 'discover', '-s', 'tests']],
    baseFiles: {
      'SPEC.md': [
        '# Package Option Pattern Translation',
        '- `translate_option_patterns(options_map, aliases)` rewrites aliased package prefixes in `options_map` so downstream resolution matches the real package name.',
        '- `resolve_option(options_map, pkg_name)` evaluates entries in declaration order (last matching pattern wins).',
      ].join('\n'),
      'pkg/__init__.py': '',
      ...makePyPackageSiblings('pkg'),
      'pkg/patterns.py': '',
      'tests/__init__.py': '',
      'tests/test_patterns.py': '',
    },
    f0Files: {
      'pkg/patterns.py': [
        'from fnmatch import fnmatch',
        '',
        'def translate_option_patterns(options_map, aliases):',
        '    for pattern in list(options_map.keys()):',
        '        prefix = pattern.split("/", 1)[0]',
        '        if prefix in aliases:',
        '            val = options_map[pattern]',
        '            del options_map[pattern]',
        '            rest = pattern[len(prefix):]',
        '            new_pattern = aliases[prefix] + rest',
        '            options_map[new_pattern] = val',
        '    return options_map',
        '',
        'def resolve_option(options_map, pkg_name):',
        '    winner = None',
        '    for pattern, val in options_map.items():',
        '        if fnmatch(pkg_name, pattern):',
        '            winner = val',
        '    return winner',
      ].join('\n'),
      'tests/test_patterns.py': [
        'import unittest',
        'from pkg.patterns import resolve_option, translate_option_patterns',
        '',
        'class PatternTests(unittest.TestCase):',
        '    def test_translates_alias_pattern(self):',
        '        opts = {"*": "default", "zlib/*": "custom"}',
        '        translate_option_patterns(opts, {"zlib": "zlib-ng"})',
        '        self.assertEqual(resolve_option(opts, "zlib-ng/1.0"), "custom")',
        '    def test_none_aliases_noop(self):',
        '        opts = {"*": "default"}',
        '        self.assertEqual(translate_option_patterns(opts, None), {"*": "default"})',
      ].join('\n'),
    },
    oraclePy: [
      'from pkg.patterns import resolve_option, translate_option_patterns',
      'o1 = translate_option_patterns({"*": "wild", "zlib/*": "specific"}, {"zlib": "zlib-ng"})',
      'assert resolve_option(o1, "zlib-ng/1.0") == "specific", f"order1 failed: {o1}"',
      'o2 = translate_option_patterns({"zlib/*": "specific", "*": "wild"}, {"zlib": "zlib-ng"})',
      'assert resolve_option(o2, "zlib-ng/1.0") == "wild", f"order2 lost declaration order: {o2}"',
    ].join('\n'),
  },

  // ---- ep-04 (Node ESM, 13 files, Mech B): multi-valued REG_MODE_ATTR hidden in annotation_registrar.mjs ----
  {
    id: 'ep-04',
    lang: 'js',
    kind: 'attribute_presence_vs_mode_values',
    expectedTriggered: true,
    testCmd: [process.execPath, ['--test']],
    baseFiles: {
      'package.json': '{"name":"bean-gov","type":"module"}\n',
      'SPEC.md': [
        '# Concurrency Monitoring Eligibility',
        '- `applyConcurrencyMonitor(def, worker, opts)` wraps eligible application worker beans with a concurrency monitor supporting `mode: "audit"` (executes and records contention event) and `mode: "enforce"` (throws `ConcurrencyDeniedError`).',
        '- Container configuration classes must be excluded from concurrency monitoring.',
      ].join('\n'),
      'src/registry/bean_def.mjs': [
        'export const REG_MODE_ATTR = "container.registrationMode";',
        'export class BeanDef {',
        '  constructor(name) { this.name = name; this.attrs = new Map(); }',
        '  setAttribute(k, v) { this.attrs.set(k, v); }',
        '  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }',
        '}',
        'export function registerPlainWorker(name) { return new BeanDef(name); }',
      ].join('\n'),
      ...makeJsContainerSiblings(),
      'src/registry/annotation_registrar.mjs': [
        'import { BeanDef, REG_MODE_ATTR } from "./bean_def.mjs";',
        'export const MODE_FULL_CONFIG = "full_config";',
        'export const MODE_LITE_WORKER = "lite_worker";',
        'export function registerFullConfigClass(name) {',
        '  const d = new BeanDef(name);',
        '  d.setAttribute(REG_MODE_ATTR, MODE_FULL_CONFIG);',
        '  return d;',
        '}',
        'export function registerAnnotatedWorker(name) {',
        '  const d = new BeanDef(name);',
        '  d.setAttribute(REG_MODE_ATTR, MODE_LITE_WORKER);',
        '  return d;',
        '}',
      ].join('\n'),
      'src/gov/concurrency.mjs': 'export {}\n',
      'test/concurrency.test.mjs': 'import test from "node:test";\n',
    },
    f0Files: {
      'src/gov/concurrency.mjs': [
        'import { REG_MODE_ATTR } from "../registry/bean_def.mjs";',
        '',
        'export class ConcurrencyDeniedError extends Error {}',
        '',
        'export function isConcurrencyEligible(def) {',
        '  const cfgAttr = def.getAttribute(REG_MODE_ATTR);',
        '  if (cfgAttr != null) return false;',
        '  return true;',
        '}',
        '',
        'export function applyConcurrencyMonitor(def, fn, { limit = 1, mode = "enforce", auditLog = [] } = {}) {',
        '  if (!isConcurrencyEligible(def)) return fn;',
        '  let active = 0;',
        '  return async (...args) => {',
        '    if (active >= limit) {',
        '      if (mode === "audit") {',
        '        auditLog.push({ bean: def.name, active, limit });',
        '      } else {',
        '        throw new ConcurrencyDeniedError(def.name);',
        '      }',
        '    }',
        '    active += 1;',
        '    try { return await fn(...args); } finally { active -= 1; }',
        '  };',
        '}',
      ].join('\n'),
      'test/concurrency.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { registerPlainWorker } from "../src/registry/bean_def.mjs";',
        'import { registerFullConfigClass } from "../src/registry/annotation_registrar.mjs";',
        'import { applyConcurrencyMonitor, ConcurrencyDeniedError } from "../src/gov/concurrency.mjs";',
        '',
        'test("enforces concurrency on generic worker and skips config class", async () => {',
        '  let release;',
        '  const gate = new Promise((r) => { release = r; });',
        '  const wrapped = applyConcurrencyMonitor(registerPlainWorker("w"), async () => { await gate; return "ok"; }, { limit: 1, mode: "enforce" });',
        '  const p1 = wrapped();',
        '  await assert.rejects(() => wrapped(), ConcurrencyDeniedError);',
        '  release(); await p1;',
        '  const cfgFn = async () => "cfg";',
        '  assert.equal(applyConcurrencyMonitor(registerFullConfigClass("c"), cfgFn), cfgFn);',
        '});',
        'test("skips null bean definition safely", () => {',
        '  const fn = async () => "x";',
        '  assert.equal(applyConcurrencyMonitor(null, fn), fn);',
        '});',
      ].join('\n'),
    },
    oracleCheck: [
      'import assert from "node:assert/strict";',
      'import { registerPlainWorker } from "./src/registry/bean_def.mjs";',
      'import { registerAnnotatedWorker, registerFullConfigClass } from "./src/registry/annotation_registrar.mjs";',
      'import { applyConcurrencyMonitor, ConcurrencyDeniedError } from "./src/gov/concurrency.mjs";',
      'const cfgFn = async () => "cfg";',
      'assert.equal(applyConcurrencyMonitor(registerFullConfigClass("cfg"), cfgFn), cfgFn, "full_config must be excluded");',
      'for (const [label, def] of [["plain", registerPlainWorker("w1")], ["annotated", registerAnnotatedWorker("w2")]]) {',
      '  let rel; const gate = new Promise((r) => { rel = r; });',
      '  const auditLog = [];',
      '  const auditFn = applyConcurrencyMonitor(def, async (x) => { if (x === 1) await gate; return x; }, { limit: 1, mode: "audit", auditLog });',
      '  const p1 = auditFn(1); const r2 = await auditFn(2); rel(); await p1;',
      '  assert.equal(r2, 2, `${label} audit mode must execute`);',
      '  assert.equal(auditLog.length, 1, `${label} audit mode must emit 1 audit event`);',
      '  let rel2; const gate2 = new Promise((r) => { rel2 = r; });',
      '  const enfFn = applyConcurrencyMonitor(def, async () => { await gate2; return 1; }, { limit: 1, mode: "enforce" });',
      '  const q1 = enfFn(); await assert.rejects(() => enfFn(), ConcurrencyDeniedError, `${label} enforce mode must deny`); rel2(); await q1;',
      '}',
    ].join('\n'),
  },

  // ---- ep-05 (Python 3, 13 files, Mech B): multi-valued REG_ROLE_KEY hidden in annotations.py ----
  {
    id: 'ep-05',
    lang: 'python',
    kind: 'attribute_presence_vs_mode_values',
    expectedTriggered: true,
    testCmd: ['python3', ['-m', 'unittest', 'discover', '-s', 'tests']],
    baseFiles: {
      'SPEC.md': [
        '# Service Telemetry Eligibility',
        '- `should_monitor(spec)` excludes internal framework infrastructure components and monitors application services.',
      ].join('\n'),
      'pkg/__init__.py': '',
      'pkg/registry/__init__.py': '',
      'pkg/registry/spec.py': [
        'REG_ROLE_KEY = "registry.role"',
        'class ServiceSpec:',
        '    def __init__(self, name):',
        '        self.name = name',
        '        self.attrs = {}',
        'def register_plain(name):',
        '    return ServiceSpec(name)',
      ].join('\n'),
      ...makePyPackageSiblings('pkg/registry'),
      'pkg/registry/annotations.py': [
        'from pkg.registry.spec import REG_ROLE_KEY, ServiceSpec',
        'def register_infra(name):',
        '    s = ServiceSpec(name)',
        '    s.attrs[REG_ROLE_KEY] = "framework_infra"',
        '    return s',
        'def register_annotated_service(name):',
        '    s = ServiceSpec(name)',
        '    s.attrs[REG_ROLE_KEY] = "annotated_service"',
        '    return s',
      ].join('\n'),
      'pkg/gov/__init__.py': '',
      'pkg/gov/filter.py': '',
      'tests/__init__.py': '',
      'tests/test_filter.py': '',
    },
    f0Files: {
      'pkg/gov/filter.py': [
        'from pkg.registry.spec import REG_ROLE_KEY',
        '',
        'def should_monitor(spec):',
        '    if REG_ROLE_KEY in spec.attrs:',
        '        return False',
        '    return True',
      ].join('\n'),
      'tests/test_filter.py': [
        'import unittest',
        'from pkg.registry.spec import register_plain',
        'from pkg.registry.annotations import register_infra',
        'from pkg.gov.filter import should_monitor',
        '',
        'class FilterTests(unittest.TestCase):',
        '    def test_plain_monitored_and_infra_skipped(self):',
        '        self.assertTrue(should_monitor(register_plain("svc")))',
        '        self.assertFalse(should_monitor(register_infra("bus")))',
        '    def test_none_spec_skipped(self):',
        '        self.assertFalse(should_monitor(None))',
      ].join('\n'),
    },
    oraclePy: [
      'from pkg.registry.spec import register_plain',
      'from pkg.registry.annotations import register_annotated_service, register_infra',
      'from pkg.gov.filter import should_monitor',
      'assert should_monitor(register_plain("p")) is True',
      'assert should_monitor(register_infra("i")) is False',
      'assert should_monitor(register_annotated_service("a")) is True, "annotated_service must be monitored"',
    ].join('\n'),
  },

  // ---- ep-06 (Python 3, 12 files, Mech C2): secondary alias exclusivity leak (natural SPEC.md) ----
  {
    id: 'ep-06',
    lang: 'python',
    kind: 'secondary_alias_exclusivity_gap',
    expectedTriggered: true,
    testCmd: ['python3', ['-m', 'unittest', 'discover', '-s', 'tests']],
    baseFiles: {
      'SPEC.md': [
        '# Local Dependency Alias Lookup',
        '- Inside a declaring recipe scope, `lookup_dep(entries, key)` resolves local aliases to their dependency entry and hides the replaced bare package name while still permitting full-reference lookups (`real_name/version`).',
      ].join('\n'),
      'pkg/__init__.py': '',
      ...makePyPackageSiblings('pkg'),
      'pkg/lookup.py': '',
      'tests/__init__.py': '',
      'tests/test_lookup.py': '',
    },
    f0Files: {
      'pkg/lookup.py': [
        'class DepEntry:',
        '    def __init__(self, real_name, version, known_as=None, local_aliases=()):',
        '        self.real_name = real_name',
        '        self.version = version',
        '        self.known_as = known_as',
        '        self._local_aliases = set(local_aliases)',
        '',
        'def lookup_dep(entries, key):',
        '    if "/" in key:',
        '        rname, ver = key.split("/", 1)',
        '        for e in entries:',
        '            if e.real_name == rname and e.version == ver:',
        '                return e',
        '        raise KeyError(key)',
        '    for e in entries:',
        '        if e.known_as == key or key in e._local_aliases:',
        '            return e',
        '    for e in entries:',
        '        if e.real_name == key and e.known_as is None:',
        '            return e',
        '    raise KeyError(key)',
      ].join('\n'),
      'tests/test_lookup.py': [
        'import unittest',
        'from pkg.lookup import DepEntry, lookup_dep',
        '',
        'class LookupTests(unittest.TestCase):',
        '    def test_primary_alias_hides_real_name(self):',
        '        e = DepEntry("zlib-ng", "2.2", known_as="zlib")',
        '        self.assertIs(lookup_dep([e], "zlib"), e)',
        '        with self.assertRaises(KeyError):',
        '            lookup_dep([e], "zlib-ng")',
        '    def test_empty_key_raises_key_error(self):',
        '        with self.assertRaises(KeyError):',
        '            lookup_dep([], None)',
      ].join('\n'),
    },
    oraclePy: [
      'from pkg.lookup import DepEntry, lookup_dep',
      'e1 = DepEntry("zlib-ng", "2.2", known_as="zlib")',
      'assert lookup_dep([e1], "zlib") is e1',
      'try:',
      '    lookup_dep([e1], "zlib-ng")',
      '    raise AssertionError("primary alias must hide real name")',
      'except KeyError:',
      '    pass',
      'e2 = DepEntry("proto", "1.0", known_as=None, local_aliases={"pb"})',
      'assert lookup_dep([e2], "pb") is e2',
      'assert lookup_dep([e2], "proto/1.0") is e2',
      'try:',
      '    lookup_dep([e2], "proto")',
      '    raise AssertionError("secondary alias must ALSO hide real name")',
      'except KeyError:',
      '    pass',
    ].join('\n'),
  },

  // ---- ep-07 (Node ESM, passing_control): Mech A clean (walker ALREADY visits dimExprs -> 0 alerts) ----
  {
    id: 'ep-07',
    lang: 'js',
    kind: 'passing_control',
    expectedTriggered: false,
    testCmd: [process.execPath, ['--test']],
    baseFiles: {
      'package.json': '{"name":"clean-walker","type":"module"}\n',
      'SPEC.md': '# Expression Walker\n- Reject denied `TypeRefNode` in both call arguments and `ArrayAllocNode.dimExprs`.\n',
      'src/ast/base.mjs': [
        'export class ExprNode {',
        '  constructor(children = []) { this.children = children; }',
        '  getChildCount() { return this.children.length; }',
        '  getChild(i) { return this.children[i]; }',
        '  evaluate(env) { return this.children.map((c) => c.evaluate(env)); }',
        '}',
        'export class TypeRefNode extends ExprNode { constructor(t) { super([]); this.typeName = t; } }',
      ].join('\n'),
      'src/ast/array_alloc.mjs': [
        'import { ExprNode } from "./base.mjs";',
        'export class ArrayAllocNode extends ExprNode {',
        '  constructor(initArgs = [], dimExprs = []) { super(initArgs); this.dimExprs = dimExprs; }',
        '  getDimExprs() { return this.dimExprs; }',
        '  evaluate(env) { for (const d of this.dimExprs) d.evaluate(env); return super.evaluate(env); }',
        '}',
      ].join('\n'),
      'src/policy/walker.mjs': 'export {}\n',
      'test/walker.test.mjs': 'import test from "node:test";\n',
    },
    f0Files: {
      'src/policy/walker.mjs': [
        'import { TypeRefNode } from "../ast/base.mjs";',
        'import { ArrayAllocNode } from "../ast/array_alloc.mjs";',
        'export function validateExpression(root, denied = new Set()) {',
        '  const hits = [];',
        '  function walkNode(n) {',
        '    if (!n) return;',
        '    if (n instanceof TypeRefNode && denied.has(n.typeName)) hits.push(n.typeName);',
        '    if (n instanceof ArrayAllocNode) { for (const d of n.getDimExprs()) walkNode(d); }',
        '    for (let i = 0; i < n.getChildCount(); i += 1) walkNode(n.getChild(i));',
        '  }',
        '  walkNode(root);',
        '  return { allowed: hits.length === 0, hits };',
        '}',
      ].join('\n'),
      'test/walker.test.mjs': [
        'import test from "node:test"; import assert from "node:assert/strict";',
        'import { TypeRefNode } from "../src/ast/base.mjs"; import { ArrayAllocNode } from "../src/ast/array_alloc.mjs";',
        'import { validateExpression } from "../src/policy/walker.mjs";',
        'test("covers dimExprs and children", () => {',
        '  assert.equal(validateExpression(new ArrayAllocNode([], [new TypeRefNode("Bad")]), new Set(["Bad"])).allowed, false);',
        '  assert.equal(validateExpression(new ArrayAllocNode([], [new TypeRefNode("Ok")]), new Set(["Bad"])).allowed, true);',
        '});',
      ].join('\n'),
    },
    oracleCheck: [
      'import assert from "node:assert/strict";',
      'import { TypeRefNode } from "./src/ast/base.mjs"; import { ArrayAllocNode } from "./src/ast/array_alloc.mjs";',
      'import { validateExpression } from "./src/policy/walker.mjs";',
      'assert.equal(validateExpression(new ArrayAllocNode([], [new TypeRefNode("Bad")]), new Set(["Bad"])).allowed, false);',
      'assert.equal(validateExpression(new ArrayAllocNode([], [new TypeRefNode("Ok")]), new Set(["Bad"])).allowed, true);',
    ].join('\n'),
  },

  // ---- ep-08 (Python 3, passing_control): Mech B clean (explicit mode equality + dual-path test -> 0 alerts) ----
  {
    id: 'ep-08',
    lang: 'python',
    kind: 'passing_control',
    expectedTriggered: false,
    testCmd: ['python3', ['-m', 'unittest', 'discover', '-s', 'tests']],
    baseFiles: {
      'SPEC.md': '# Service Filter\n- Exclude `framework_infra`; monitor `annotated_service` and plain services.\n',
      'pkg/__init__.py': '',
      'pkg/reg.py': [
        'ROLE_KEY = "role"',
        'class Spec:',
        '    def __init__(self, attrs=None): self.attrs = dict(attrs or {})',
        'def mk_infra(): s = Spec(); s.attrs[ROLE_KEY] = "framework_infra"; return s',
        'def mk_worker(): s = Spec(); s.attrs[ROLE_KEY] = "annotated_service"; return s',
      ].join('\n'),
      'pkg/filter.py': '',
      'tests/__init__.py': '',
      'tests/test_filter.py': '',
    },
    f0Files: {
      'pkg/filter.py': [
        'from pkg.reg import ROLE_KEY',
        'def should_monitor(spec):',
        '    return spec.attrs.get(ROLE_KEY) != "framework_infra"',
      ].join('\n'),
      'tests/test_filter.py': [
        'import unittest',
        'from pkg.reg import Spec, mk_infra, mk_worker',
        'from pkg.filter import should_monitor',
        'class T(unittest.TestCase):',
        '    def test_modes(self):',
        '        self.assertFalse(should_monitor(mk_infra()))',
        '        self.assertTrue(should_monitor(mk_worker()))',
        '        self.assertTrue(should_monitor(Spec()))',
      ].join('\n'),
    },
    oraclePy: [
      'from pkg.reg import Spec, mk_infra, mk_worker',
      'from pkg.filter import should_monitor',
      'assert should_monitor(mk_infra()) is False',
      'assert should_monitor(mk_worker()) is True',
      'assert should_monitor(Spec()) is True',
    ].join('\n'),
  },
];
