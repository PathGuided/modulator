import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../demo/run-demo.mjs';
import { USAGE as AB_USAGE } from '../scripts/ab.mjs';
import { USAGE as SCREEN_USAGE } from '../scripts/screen-checkpoints.mjs';
import { buildPiAdapterCapabilities } from '../src/adapters/pi/index.mjs';
import { computePackDigest, validateRulePack } from '../src/contracts/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { lintRuleGeneralizability } from '../src/distill/index.mjs';
import { assertPackNoPrivilegeExpansion } from '../src/packs/trust-store.mjs';

const SKILLS_DIR = fileURLToPath(new URL('../skills', import.meta.url));
const RULE_SKILL_PATH = join(SKILLS_DIR, 'modulator-rule', 'SKILL.md');
const SIBLING_SKILLS = ['modulator-spec', 'modulator-build', 'modulator-review'];

function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(markdown);
  assert.ok(match, 'SKILL.md must start with a YAML frontmatter block delimited by ---');
  const fields = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const sepIdx = line.indexOf(':');
    assert.ok(sepIdx > 0, `Malformed frontmatter line: ${rawLine}`);
    const key = line.slice(0, sepIdx).trim();
    const value = line.slice(sepIdx + 1).trim();
    fields[key] = value;
  }
  return { fields, body: match[2] };
}

function extractCodeBlocks(markdown, lang) {
  const blocks = [];
  const re = new RegExp('```' + lang + '\\r?\\n([\\s\\S]*?)```', 'g');
  let m;
  while ((m = re.exec(markdown)) !== null) {
    blocks.push(m[1]);
  }
  return blocks;
}

function extractCommandFlags(shBlocks, commandPattern) {
  const flags = new Set();
  for (const block of shBlocks) {
    // Join backslash line continuations so multi-line commands stay intact.
    const logicalLines = block.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
    for (const line of logicalLines) {
      if (!commandPattern.test(line)) continue;
      for (const m of line.matchAll(/(?:^|[\s\[])(--[a-z][a-z0-9-]*)/g)) {
        flags.add(m[1]);
      }
    }
  }
  return [...flags];
}

const skillRaw = readFileSync(RULE_SKILL_PATH, 'utf8');
const { fields: skillMeta, body: skillBody } = parseFrontmatter(skillRaw);

test('modulator-rule SKILL.md frontmatter matches sibling skill conventions', () => {
  const siblingKeySets = SIBLING_SKILLS.map((name) => {
    const raw = readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8');
    return Object.keys(parseFrontmatter(raw).fields).sort();
  });

  for (const keys of siblingKeySets) {
    assert.deepEqual(Object.keys(skillMeta).sort(), keys);
  }

  assert.equal(skillMeta.name, 'modulator-rule');
  assert.equal(skillMeta['disable-model-invocation'], 'true');
  assert.equal(skillMeta.license, 'Apache-2.0');
  assert.ok(skillMeta.description.length >= 40, 'description should be clear and informative');
  assert.match(skillMeta.description, /Invoke via \/skill:modulator-rule\.$/);

  // Zero hardcoded host paths or leaked benchmark names.
  assert.doesNotMatch(skillRaw, /\/(?:Users|home)\/[A-Za-z0-9._-]+\//);
  assert.doesNotMatch(skillRaw, /\b(?:pg17|sysver|swe-bench|swebench)\b/i);
});

test('modulator-rule SKILL.md references valid CLI commands and flags aligned with v2 tooling', () => {
  const shBlocks = extractCodeBlocks(skillBody, 'sh');
  assert.ok(shBlocks.length >= 8, 'expected runnable command examples across all 5 steps');

  // Verify every Step 1–5 pi-modulator command and key flag is present.
  const requiredSnippets = [
    'pi-modulator detectors',
    'pi-modulator transforms',
    'pi-modulator facts',
    'pi-modulator distill mine',
    '--min-occurrences',
    'pi-modulator distill draft',
    '--cluster',
    '--pack-id',
    '--pack-out',
    '--dossier-out',
    '--model-runner',
    'pi-modulator rule init',
    '--force',
    'pi-modulator rule digest',
    '--write',
    'pi-modulator rule validate',
    'pi-modulator trust check',
    'pi-modulator trust approve',
    'pi-modulator trust revoke',
    'pi-modulator explain',
    'pi-modulator distill trial',
    '--rule',
    '--events',
    '--modulator-mode silent',
    'scripts/screen-checkpoints.mjs',
    '--dry-run',
    'scripts/ab.mjs',
    '--arms rule-disabled,rule-enabled',
    '--disable-rule',
    'pi-modulator distill decide',
    '--silent',
    '--screen',
    '--paired',
    'not_enough_runs',
  ];

  for (const snippet of requiredSnippets) {
    assert.ok(skillBody.includes(snippet), `SKILL.md must reference "${snippet}"`);
  }

  // Every flag passed to scripts/screen-checkpoints.mjs in SKILL.md must exist in SCREEN_USAGE.
  const screenFlags = extractCommandFlags(shBlocks, /scripts\/screen-checkpoints\.mjs/);
  assert.ok(screenFlags.length >= 6, 'expected concrete flags on screen-checkpoints.mjs examples');
  for (const flag of screenFlags) {
    assert.ok(
      SCREEN_USAGE.includes(flag),
      `Flag "${flag}" used with scripts/screen-checkpoints.mjs is not documented in USAGE`,
    );
  }

  // Every flag passed to scripts/ab.mjs in SKILL.md must exist in AB_USAGE.
  const abFlags = extractCommandFlags(shBlocks, /scripts\/ab\.mjs/);
  assert.ok(abFlags.length >= 6, 'expected concrete flags on ab.mjs examples');
  for (const flag of abFlags) {
    assert.ok(
      AB_USAGE.includes(flag),
      `Flag "${flag}" used with scripts/ab.mjs is not documented in USAGE`,
    );
  }
});

test('modulator-rule SKILL.md embedded JSON pack example passes v2 schema, registry, security, and lint checks', () => {
  const jsonBlocks = extractCodeBlocks(skillBody, 'json');
  assert.ok(jsonBlocks.length >= 1, 'SKILL.md should include at least one valid JSON pack example');

  const registry = createDefaultRegistry();
  const capabilities = buildPiAdapterCapabilities();

  for (const rawJson of jsonBlocks) {
    const parsed = JSON.parse(rawJson);
    const stamped = { ...parsed, digest: computePackDigest(parsed) };

    const sec = assertPackNoPrivilegeExpansion(stamped);
    assert.equal(sec.ok, true, `Example pack failed security check: ${sec.errors.join('; ')}`);

    const val = validateRulePack(stamped, {
      registry,
      capabilities,
      requireDetectorImpl: true,
      requireTransformImpl: true,
      verifyDigest: true,
    });
    assert.equal(val.ok, true, `Example pack failed validateRulePack: ${val.errors.join('; ')}`);

    for (const rule of stamped.rules) {
      if (rule.when?.detector) {
        assert.equal(
          registry.hasDetector(rule.when.detector),
          true,
          `Unregistered trigger detector "${rule.when.detector}" in SKILL.md example`,
        );
      }
      if (rule.expect?.detector) {
        assert.equal(
          registry.hasDetector(rule.expect.detector),
          true,
          `Unregistered expect detector "${rule.expect.detector}" in SKILL.md example`,
        );
      }
      const lint = lintRuleGeneralizability(rule);
      assert.equal(lint.ok, true, `Example rule "${rule.id}" failed anti-contamination lint: ${lint.errors.join('; ')}`);
    }
  }
});

test('modulator-rule SKILL.md enforces Guarantees 1-2, anti-contamination checklist, and honest evaluation limits', () => {
  const lower = skillBody.toLowerCase();

  // Guarantee 1: data-only packs & trusted registry; never invent unregistered detectors.
  assert.match(lower, /data only/);
  assert.match(lower, /trusted (?:built-in )?registry/);
  assert.match(lower, /never invent unregistered detector/);

  // Guarantee 2: fail-closed validation; never silently turn a refusal into advice.
  assert.match(lower, /fail-closed/);
  assert.match(lower, /never silently turns a refusal into advice/);

  // Anti-contamination & review checklist requirements.
  assert.match(skillBody, /expect\.detector/);
  assert.match(skillBody, /within_turns/);
  assert.match(lower, /benchmark|holdout/);
  assert.match(lower, /permission|spend/);
  assert.match(skillBody, /when\.model/);

  // Honest measurement verdicts and evidence limits.
  for (const verdict of ['`keep`', '`revise`', '`drop`', '`not_enough_runs`']) {
    assert.ok(skillBody.includes(verdict), `SKILL.md must explain verdict ${verdict}`);
  }
  assert.match(lower, /cannot prove.*causal|causal effect/);
});

test('Pi DefaultResourceLoader discovers modulator-rule cleanly alongside the other 3 bundled skills', async () => {
  const { piAgent } = await loadHostPi();
  const dir = mkdtempSync(join(tmpdir(), 'pi-modulator-rule-skill-'));
  try {
    const loader = new piAgent.DefaultResourceLoader({
      cwd: dir,
      agentDir: join(dir, 'agent'),
      noExtensions: true,
      noSkills: true,
      additionalSkillPaths: [SKILLS_DIR],
    });
    await loader.reload();

    const { skills, diagnostics } = loader.getSkills();
    const errors = (diagnostics ?? []).filter((d) => d.severity === 'error' || d.type === 'error');
    assert.deepEqual(errors, [], `Expected zero skill load errors, got: ${JSON.stringify(errors)}`);
    assert.deepEqual(diagnostics ?? [], [], `Expected zero skill diagnostics, got: ${JSON.stringify(diagnostics)}`);

    const byName = new Map(skills.map((s) => [s.name, s]));
    for (const expected of [...SIBLING_SKILLS, 'modulator-rule']) {
      assert.ok(byName.has(expected), `Expected Pi to discover skill "${expected}", got: ${[...byName.keys()].join(', ')}`);
    }

    const ruleSkill = byName.get('modulator-rule');
    assert.equal(ruleSkill.disableModelInvocation, true);
    assert.equal(ruleSkill.description, skillMeta.description);
    assert.ok(
      ruleSkill.filePath.replaceAll('\\', '/').endsWith('skills/modulator-rule/SKILL.md'),
      `Unexpected filePath: ${ruleSkill.filePath}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
