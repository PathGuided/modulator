import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeConvergentPathAgreement,
  createConvergentPathTracker,
  createPiAdapter,
  createPiHookController,
  findingTouchesLookupTraversalOrBranch,
  formatConvergentPathAuditBlock,
  formatReviewFindingsForBuilder,
  isDiamondEdgePropagationTested,
  isMultiPassSharedSinkTested,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p005-ember-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const workbenchDir = join(outer, 'workbench');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const write = (rel, text) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });
  return { outer, cwd, scratchDir, workbenchDir, stateDir, write };
}

test('post-005 built-in guards activate on sprinter Muse Ember 1.1 and marathoner DeepSeek Flash while keeping repair-repro-before-edit sprinter-excluded', () => {
  const ember = 'openrouter-meta/meta/muse-ember-1.1';
  const deepseek = 'deepseek/deepseek-flash';

  assert.equal(isGuardEnabled('repair-repro-before-edit', { model: ember }), false);
  assert.equal(isGuardEnabled('repair-repro-before-edit', { model: deepseek }), true);

  assert.equal(isGuardEnabled('repair-preserve-working-control', { model: ember }), true);
  assert.equal(isGuardEnabled('repair-preserve-working-control', { model: deepseek }), true);
  assert.equal(
    isGuardEnabled('repair-preserve-working-control', {
      model: ember,
      disabledRules: ['repair-preserve-working-control'],
    }),
    false,
  );

  assert.equal(isGuardEnabled('convergent-path-agreement', { model: ember }), true);
  assert.equal(isGuardEnabled('convergent-path-agreement', { model: deepseek }), true);
  assert.equal(
    isGuardEnabled('convergent-path-agreement', {
      model: ember,
      disabledRules: ['convergent-path-agreement'],
    }),
    false,
  );
});

test('Priority 2 (Conan 005 T219->T221 replay): sprinter Ember repair prompt delivers positive-control preservation on traversal/branch repairs without forcing reproduction rounds on minor fixes', async (t) => {
  const { cwd, scratchDir, stateDir } = makeRepo(t, {
    'graph/resolver.py': [
      'class GraphResolver:',
      '    def choose_status(self, node, req, cand):',
      '        excluded, already = False, False',
      '        anc = node',
      '        while anc.dependants and len(anc.dependants) == 1:',
      '            anc = anc.dependants[0].src',
      '            for trans in anc.transitive_deps.values():',
      '                if trans.build != req.build:',
      '                    continue',
      '                already = True',
      '        return excluded, already',
    ].join('\n'),
    'pkg/lib.rs': [
      'pub mod diagnostics;',
      'pub fn version() -> u32 {',
      '    1',
      '}',
    ].join('\n'),
  });

  // 1. Structural classifier distinguishes traversal/lookup/branch repairs from minor/static fixes
  assert.equal(
    findingTouchesLookupTraversalOrBranch(
      {
        severity: 'blocking',
        path: 'graph/resolver.py',
        line: 5,
        summary: 'choose_status walks raw req.build instead of effective build context across edges.',
      },
      cwd,
    ),
    true,
  );
  assert.equal(
    findingTouchesLookupTraversalOrBranch(
      {
        severity: 'blocking',
        path: 'pkg/lib.rs',
        line: 1,
        summary: 'Missing pub use crate::diagnostics::TextEditError re-export at crate root.',
      },
      cwd,
    ),
    false,
  );

  // 2. End-to-end Pi adapter delivery for Muse Ember 1.1 (`sprinter` — `repair-repro-before-edit` OFF, `repair-preserve-working-control` ON)
  let nextReviewFindings = [];
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      findings: nextReviewFindings,
    }),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'openrouter-meta/meta/muse-ember-1.1',
    sessionId: 'ember-conan-t219',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
  });

  await controller.onSessionStart(
    {
      session_id: 'ember-conan-t219',
      role: 'build',
      mode: 'active',
      model: 'openrouter-meta/meta/muse-ember-1.1',
      allowReviewCalls: true,
    },
    { cwd },
  );

  writeFileSync(
    join(cwd, 'graph/resolver.py'),
    `${execFileSync('git', ['show', 'HEAD:graph/resolver.py'], { cwd, encoding: 'utf8' })}\n# dirty\n`,
  );
  const diffCmd = { toolName: 'bash', toolCallId: 'd1', input: { command: 'git diff' } };
  await controller.onToolCall(diffCmd);
  await controller.onToolResult({ ...diffCmd, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  nextReviewFindings = [
    {
      severity: 'blocking',
      path: 'graph/resolver.py',
      line: 5,
      summary: 'choose_status compares raw req.build instead of effective context.',
      evidence: 'while anc.dependants and len(anc.dependants) == 1:',
    },
  ];
  const finish1 = await controller.onFinishAttempt({ summary: 'Ready' });
  assert.equal(finish1.accepted, false);
  assert.match(
    finish1.reason,
    /retain every distinct fact the original branch accumulated and keep a passing positive control/,
    'sprinter Ember must receive positive-control preservation on traversal/branch findings',
  );
  assert.doesNotMatch(
    finish1.reason,
    /BEFORE editing production source files/,
    'sprinter Ember must not receive marathoner pre-edit reproduction mandate',
  );

  const marathonerPrompt = formatReviewFindingsForBuilder(
    { verdict: 'needs-fix', findings: nextReviewFindings },
    { cwd, preserveWorkingControl: true, reproduceBeforeEdit: true },
  );
  assert.match(marathonerPrompt, /BEFORE editing production source files/);
  assert.match(marathonerPrompt, /retain every distinct fact/);

  // A newly introduced hazard during repair still belongs in the reviewer audit.
  assert.ok(controller.getBuildLifecycleSummary().f0);
  const content = [
    'def propagate(node, down_options):',
    '    for edge in node.dependencies:',
    '        if edge in seen: continue',
    '        for k, v in down_options.items():',
    '            edge[translate(k)] = v',
  ].join('\n');
  const repair = { toolName: 'write', toolCallId: 'repair', input: { path: 'graph/options.py', content } };
  await controller.onToolCall(repair);
  writeFileSync(join(cwd, repair.input.path), content);
  await controller.onToolResult({ ...repair, isError: false, content: [{ type: 'text', text: 'wrote' }] });
  const green = { toolName: 'bash', toolCallId: 'green', input: { command: 'pytest' } };
  await controller.onToolCall(green);
  await controller.onToolResult({
    ...green, isError: false, exitCode: 0, content: [{ type: 'text', text: '1 passed in 0.1s' }],
  });
  assert.equal(controller.evaluateConvergentPaths().triggered, true);
  assert.equal(controller.getBuildLifecycleSummary().guardTelemetry.convergentPaths.firstGreenNotesDelivered, 0);

  // Minor static/export finding produces 0 positive-control boilerplate noise
  const staticPrompt = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'rev-static',
      verdict: 'needs-fix',
      findings: [
        {
          severity: 'blocking',
          path: 'pkg/lib.rs',
          line: 1,
          summary: 'Missing pub use TextEditError at crate root.',
        },
      ],
    },
    { cwd, preserveWorkingControl: true, reproduceBeforeEdit: false },
  );
  assert.doesNotMatch(staticPrompt, /retain every distinct fact/);
});

test('Priority 1A (OXC 005 F0 replay): sprinter Ember receives pre-F0 multi-pass shared-sink convergence guidance on first green test of untracked Rust analyzer, and clears after 4-way alias test', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'Cargo.toml': '[package]\nname = "demo_lint"\nversion = "0.1.0"\nedition = "2021"\n',
    'src/lib.rs': 'pub mod policy;\n',
  });

  // Newly created untracked `src/policy.rs` with Rust lifetimes `'a`, `&'s`, multiple passes emitting into
  // `push_violation`, `alias_map` + `alias_init_skip`, and inline `#[cfg(test)]` missing unused member alias positive check
  const f0PolicyRs = [
    'use std::collections::{HashMap, HashSet};',
    "struct Ctx<'a, 's> {",
    "    src: &'s str,",
    "    marker: &'a str,",
    '    alias_map: HashMap<u32, String>,',
    '}',
    'fn push_violation(code: &str, out: &mut Vec<String>) { out.push(code.to_string()); }',
    "pub fn analyze<'a>(nodes: &'a [u32]) -> Vec<String> {",
    '    let mut violations = Vec::new();',
    '    let mut alias_init_skip: HashSet<u32> = HashSet::new();',
    '    let ctx = Ctx { src: "", marker: "", alias_map: HashMap::new() };',
    '    for &n in nodes {',
    '        alias_init_skip.insert(n);',
    '        if n == 1 { push_violation("forbidden_global", &mut violations); }',
    '    }',
    '    for &n in nodes {',
    '        if alias_init_skip.contains(&n) { continue; }',
    '        if n == 2 { push_violation("forbidden_global", &mut violations); }',
    '    }',
    '    for (_sym, target) in &ctx.alias_map {',
    '        if target == "eval" { push_violation("forbidden_eval", &mut violations); }',
    '        else { push_violation("forbidden_global", &mut violations); }',
    '    }',
    '    violations',
    '}',
    '#[cfg(test)]',
    'mod tests {',
    '    #[test]',
    '    fn eval_and_write_only() {',
    '        let _a = "const e = eval; e(1)";',
    '        let _b = "let s = el.innerHTML;";',
    '        assert_eq!(1, 1);',
    '    }',
    '}',
  ].join('\n');

  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => ({ verdict: 'pass', findings: [] }),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'openrouter-meta/meta/muse-ember-1.1',
    sessionId: 'ember-oxc-t104',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
  });

  await controller.onSessionStart(
    {
      session_id: 'ember-oxc-t104',
      role: 'build',
      mode: 'active',
      model: 'openrouter-meta/meta/muse-ember-1.1',
      allowReviewCalls: true,
    },
    { cwd },
  );

  const wCall = { toolName: 'write', toolCallId: 'w1', input: { path: 'src/policy.rs', content: f0PolicyRs } };
  await controller.onToolCall(wCall);
  write('src/policy.rs', f0PolicyRs);
  await controller.onToolResult({ ...wCall, isError: false, content: [{ type: 'text', text: 'wrote' }] });

  for (const [i, command] of ['cargo test --no-run', 'go test -c', 'mix test --help'].entries()) {
    const call = { toolName: 'bash', toolCallId: 'skip' + i, input: { command } };
    await controller.onToolCall(call);
    const result = await controller.onToolResult({
      ...call, isError: false, exitCode: 0, content: [{ type: 'text', text: 'ok' }],
    });
    assert.doesNotMatch((result?.content ?? []).map(b => b.text).join(''), /convergent-path-agreement/, command);
  }

  // First green `cargo test` BEFORE F0 must deliver `[convergent-path-agreement]` to sprinter Ember!
  const cargo1 = { toolName: 'bash', toolCallId: 'c1', input: { command: 'cargo test --lib policy' } };
  await controller.onToolCall(cargo1);
  const res1 = await controller.onToolResult({
    ...cargo1,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'running 1 test\ntest policy::tests::eval_and_write_only ... ok\ntest result: ok. 1 passed; 0 failed;\n' }],
  });
  const res1Text = (res1?.content ?? []).map((b) => b.text).join('\n');
  assert.match(res1Text, /\[convergent-path-agreement\]/);
  assert.match(res1Text, /unused member-expression alias \(`const x = obj\.prop;`/);

  // Delivered at most once on subsequent green test runs
  const res2 = await controller.onToolResult({
    ...cargo1,
    toolCallId: 'c2',
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'running 1 test\ntest policy::tests::eval_and_write_only ... ok\ntest result: ok. 1 passed; 0 failed;\n' }],
  });
  const res2Text = (res2?.content ?? []).map((b) => b.text).join('\n');
  assert.doesNotMatch(res2Text, /\[convergent-path-agreement\]/);

  // Reviewer audit block still flags the gap while uncovered
  const auditBefore = formatConvergentPathAuditBlock(controller.evaluateConvergentPaths());
  assert.match(auditBefore, /\[convergent-path-agreement\]/);
  assert.match(auditBefore, /src\/policy\.rs/);

  // Adding the 4-way discriminating test (bare + unused direct alias + unused member alias + used alias) clears the audit!
  const fixedPolicyRs = f0PolicyRs.replace(
    '        assert_eq!(1, 1);',
    [
      '        let _bare = "process.exit";',
      '        let _unused_direct = "const g = process;";',
      '        let _unused_member = "const p = process.exit;";',
      '        let _used_member = "const p = process.exit; p();";',
      '        assert_eq!(1, 1);',
    ].join('\n'),
  );
  write('src/policy.rs', fixedPolicyRs);
  assert.equal(controller.evaluateConvergentPaths().triggered, false);
  assert.equal(formatConvergentPathAuditBlock(controller.evaluateConvergentPaths()), '');
});

test('Priority 1B (Conan 005 F0 replay) & Chi/Django/symlink zero-FP controls: diamond_edge_propagation detects per-edge graph option translation without diamond order test, clears on swapped order, and stays silent on controls', (t) => {
  const { outer, cwd, write } = makeRepo(t, {
    'graph/propagator.py': 'class GraphPropagator:\n    pass\n',
    'router/mux.go': 'package router\ntype Mux struct{}\n',
  });

  // Out-of-checkout symlink must never be read
  const outsideFile = join(outer, 'outside.py');
  writeFileSync(outsideFile, 'for k, v in down_options.items():\n    pass\n', 'utf8');
  symlinkSync(outsideFile, join(cwd, 'graph/linked_outside.py'));

  // 1. Chi / Django style linear route-policy diff -> 0 triggers
  write(
    'router/mux.go',
    [
      'package router',
      'type Mux struct { policyOps []string; budgetOps []int }',
      'func (m *Mux) Mount(p string) {',
      '    for _, op := range m.policyOps { _ = op }',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeConvergentPathAgreement({ cwd }).triggered, false, 'Chi/Django style route ops must produce 0 triggers');

  // 2. Conan 005 F0 style DAG traversal + per-edge key translation & local-key skip without diamond order test -> triggers!
  write(
    'graph/propagator.py',
    [
      'class GraphPropagator:',
      '    def walk_ancestors(self, node):',
      '        seen = set()',
      '        while node.dependants and id(node) not in seen:',
      '            seen.add(id(node))',
      '            for trans in node.transitive_deps.values():',
      '                pass',
      '            node = node.dependants[0].src',
      '    def propagate_down_options(self, down_options, local_alias, all_locals, target_name):',
      '        out = {}',
      '        def transform_key(k):',
      '            return f"{target_name}/{k.split(\'/\', 1)[1]}"',
      '        for pat, val in down_options.items():',
      '            if pat.split("/")[0] == local_alias:',
      '                out[transform_key(pat)] = val',
      '        for pat, val in down_options.items():',
      '            if pat.split("/")[0] in all_locals:',
      '                continue',
      '            out[pat] = val',
      '        return out',
    ].join('\n'),
  );
  write(
    'tests/test_options.py',
    [
      'def test_single_edge_local_option():',
      '    # Only direct edge tested, no diamond or reversed order',
      '    assert run_graph(["target/1.0"], options={"alias/*:mode": "b"}) == "b"',
    ].join('\n'),
  );

  const beforeDiamond = analyzeConvergentPathAgreement({ cwd });
  assert.equal(beforeDiamond.triggered, true);
  assert.equal(beforeDiamond.hazards[0].kind, 'diamond_edge_propagation');
  assert.match(formatConvergentPathAuditBlock(beforeDiamond), /indirect-before-direct diamond/);

  // 3. Adding an order-swapped diamond test (`["mid/1.0", "target/1.0"]` and `["target/1.0", "mid/1.0"]`) clears!
  write(
    'tests/test_options.py',
    [
      'def test_diamond_both_edge_orders():',
      '    r1 = run_graph(["mid/1.0", "target/1.0"], options={"alias/*:mode": "b"})',
      '    r2 = run_graph(["target/1.0", "mid/1.0"], options={"alias/*:mode": "b"})',
      '    r3 = run_graph(["mid/1.0", "target/1.0"], options={"target/*:mode": "b"})',
      '    assert r1 == r2 == r3',
    ].join('\n'),
  );
  assert.equal(analyzeConvergentPathAgreement({ cwd }).triggered, false);
});

test('three alias cases cannot replace the bare access control or the used member case', () => {
  const covered = cases => isMultiPassSharedSinkTested([{
    path: 'policy.test.ts',
    text: 'test("aliases", () => assert.deepEqual(' + JSON.stringify(cases) + '.map(count), expected))',
  }]);
  const aliases = ['const a = obj;', 'const b = obj.prop;'];
  assert.equal(covered([...aliases, 'const c = obj.prop; c();']), false);
  assert.equal(covered(['obj.prop', ...aliases, 'const c = obj; c();']), false);
  assert.equal(covered(['obj.prop', ...aliases, 'const c = obj.prop; c();']), true);
});

test('a single order or two different pairs cannot establish diamond order agreement', () => {
  const covered = body => isDiamondEdgePropagationTested([{
    path: 'tests/test_graph.py', text: 'def test_graph():\n    ' + body,
  }]);
  assert.equal(covered('direct_first = run_graph(["target", "mid"], options={})'), false);
  assert.equal(covered('for pair in (["mid", "target"], ["mid", "alias"]): run_graph(pair, options={})'), false);
  assert.equal(covered('for pair in (["mid", "target"], ["target", "mid"]): run_graph(pair, options={})'), true);
});

test('two convergence hazards use only one slot in the shared first-green note', () => {
  const tracker = createConvergentPathTracker();
  const analysis = { triggered: true, bullets: ['alias', 'diamond'] };
  assert.deepEqual(tracker.peekFirstGreenBullets(analysis), ['alias']);
});
