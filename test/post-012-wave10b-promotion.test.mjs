import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  annotateFindingsWithWorkspaceParityChecks,
  detectDisplacedHookAndRoundTripParityGap,
  formatReviewFindingsForBuilder,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';

function makeWorkspace(t, files = {}) {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p012-w10b-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, rel)), { recursive: true });
    writeFileSync(join(cwd, rel), content, 'utf8');
  }
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });
  return cwd;
}

test('Wave 10B Study 34 profile-scoped promotion: enabled on marathoner (DeepSeek), excluded on sprinter (Ember), and free of benchmark tokens', () => {
  const deepseek = { model: 'deepseek/deepseek-flash' };
  const ember = { model: 'openrouter-meta/meta/muse-ember-1.1' };

  assert.equal(isGuardEnabled('displaced-hook-and-durable-roundtrip-parity', deepseek), true);
  assert.equal(isGuardEnabled('displaced-hook-and-durable-roundtrip-parity', ember), false);
  assert.equal(
    isGuardEnabled('displaced-hook-and-durable-roundtrip-parity', {
      ...deepseek,
      disabledRules: ['displaced-hook-and-durable-roundtrip-parity'],
    }),
    false,
  );

  const forbiddenRe =
    /\b(?:sqlalchemy|conan|mypy|svelte|caddy|opentofu|mikroorm|meson|cpython|jackson|spring|sqlite|webpack|django|xref_policy)\b/i;
  const src = readFileSync(
    new URL('../src/adapters/pi/displaced-hook-and-durable-parity-audit.mjs', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(src, forbiddenRe);
});

test('Study 34 workspace parity annotations: covers displaced hooks, override serialization round-trips, and per-step durable checkpoints with zero false triggers on ordinary repairs', (t) => {
  // 1. Displaced lifecycle hook + outer wrapper plugin
  const hookWs = makeWorkspace(t, {
    'src/symbols.mjs': 'export const WRAPPED_TARGET = Symbol.for("svc.wrappedTarget");\n',
    'src/plugins/shield.mjs':
      'import { WRAPPED_TARGET } from "../symbols.mjs";\nexport const INTERNAL_SHIELD = "__internal_shield__";\nexport function shieldWithLimit(t) { return new Proxy(t, { get(o, p) { if (p === WRAPPED_TARGET) return o; return o[p]; } }); }\n',
    'src/registry.mjs':
      'export class Registry { runPostInit(n, x) { this.counts.set(n, 1); return x; } expose(n, x) { return x; } }\n',
  });
  const hookPrompt = formatReviewFindingsForBuilder(
    {
      verdict: 'needs-fix',
      reviewer_session_id: 'rev-hook',
      summary: 'Bootstrap services bypass post-init accounting.',
      findings: [
        {
          severity: 'blocking',
          path: 'src/registry.mjs',
          line: 1,
          summary: 'Bootstrap services bypass runPostInit(), omitting attached user middleware counts.',
        },
      ],
    },
    {
      cwd: hookWs,
      displacedHookAndDurableParity: true,
      changedFiles: ['src/registry.mjs'],
    },
  );
  assert.match(hookPrompt, /WORKSPACE COMPOSITION CHECK.*src\/plugins\/shield\.mjs/);

  // 2. Override precedence + sibling lockfile serializer
  const lockWs = makeWorkspace(t, {
    'pkg/resolver.py': 'def resolve_deps(reqs):\n    return reqs\n',
    'pkg/persistence/lockfile.py':
      'import json\ndef serialize_lock(g):\n    return json.dumps({k: v._chosen_candidate.name for k, v in g.items()})\ndef load_lock(raw):\n    return json.loads(raw)\n',
  });
  const lockAnn = annotateFindingsWithWorkspaceParityChecks(
    [
      {
        severity: 'blocking',
        path: 'pkg/resolver.py',
        line: 1,
        summary: 'Transitive traversal ignores forced override precedence on non-root nodes.',
      },
    ],
    { cwd: lockWs, changedFiles: ['pkg/resolver.py'] },
  );
  assert.equal(lockAnn.triggered, true);
  assert.match(lockAnn.annotations.get(0), /WORKSPACE SERIALIZATION ROUND-TRIP CHECK.*lockfile\.py/);

  // 3. Interrupted mid-run execution + per-step durable checkpoint store
  const durWs = makeWorkspace(t, {
    'engine/apply.go':
      'package engine\nfunc Apply(steps []Step, h Hooks) error {\n  for _, s := range steps {\n    if err := s.Run(); err != nil { return err }\n    _ = h.AfterStep(s.ID)\n  }\n  return nil\n}\n',
    'persistence/store.go':
      'package persistence\nimport "os"\ntype Store struct{ p string }\nfunc OpenStore(p string) *Store { return &Store{p: p} }\nfunc (s *Store) Save(b []byte) error { return os.WriteFile(s.p, b, 0o600) }\nfunc (s *Store) Load() ([]byte, error) { return os.ReadFile(s.p) }\n',
  });
  const durAnn = annotateFindingsWithWorkspaceParityChecks(
    [
      {
        severity: 'blocking',
        path: 'engine/apply.go',
        line: 4,
        summary: 'When Apply() returns early on a step error, downstream replacements are omitted.',
      },
    ],
    { cwd: durWs, changedFiles: ['engine/apply.go', 'persistence/store.go'] },
  );
  assert.equal(durAnn.triggered, true);
  assert.match(durAnn.annotations.get(0), /WORKSPACE DURABILITY CHECK.*persistence\/store\.go/);

  // 4. Negative control with coexisting storage module: must stay silent
  const ctrlWs = makeWorkspace(t, {
    'src/snapshot-store.mjs':
      'import { readFileSync, writeFileSync } from "node:fs";\nexport const save = (p, x) => writeFileSync(p, JSON.stringify(x));\nexport const load = (p) => JSON.parse(readFileSync(p, "utf8"));\n',
    'src/quota.mjs': 'export const check = (u, c, l) => u + c < l;\n',
  });
  const ctrlAnn = annotateFindingsWithWorkspaceParityChecks(
    [
      {
        severity: 'blocking',
        path: 'src/quota.mjs',
        line: 1,
        summary: 'Quota check uses < instead of <= at hardLimit boundary.',
      },
    ],
    { cwd: ctrlWs, changedFiles: ['src/quota.mjs'] },
  );
  assert.equal(ctrlAnn.triggered, false);
  assert.equal(detectDisplacedHookAndRoundTripParityGap({ cwd: ctrlWs }).triggered, false);
});
