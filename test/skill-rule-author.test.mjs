import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../demo/run-demo.mjs';
import { parseAbArgs, preflightV2Runs, validateRunOptions } from '../scripts/ab.mjs';
import { parseCliArgs as parseScreenArgs } from '../scripts/screen-checkpoints.mjs';
import { buildPiAdapterCapabilities } from '../src/adapters/pi/index.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { computePackDigest, validateRulePack } from '../src/contracts/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { decideRuleLifecycle, lintRuleGeneralizability } from '../src/distill/index.mjs';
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

// These examples use simple, space-separated arguments. Never execute shell text from the skill.
function exampleArgs(prefix, variables) {
  const commands = extractCodeBlocks(skillBody, 'sh').join('\n').replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  return commands.filter(line => line.startsWith(prefix + ' ')).map(line =>
    line.slice(prefix.length).trim().split(/\s+/).map(token =>
      token.replaceAll('"', '').replace(/\$([A-Z_]+)/g, (_, key) => {
        assert.ok(Object.hasOwn(variables, key), 'Missing example value for ' + key);
        return variables[key];
      })));
}

test('modulator-rule documents the CLI workflow and module alternatives', () => {
  const requiredSnippets = [
    'pi-modulator --help',
    'createDefaultRegistry',
    'validateDraftPack',
    'runSilentTrial',
    'falsePositiveClassifier',
    'decideRuleLifecycle',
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
    '--candidate-pack',
    '--candidate-digest',
    'pi-modulator distill decide',
    '--silent',
    '--screen',
    '--paired',
    'not_enough_runs',
  ];

  for (const snippet of requiredSnippets) {
    assert.ok(skillBody.includes(snippet), `SKILL.md must reference "${snippet}"`);
  }
});

// node --test --test-name-pattern='screening and paired' test/skill-rule-author.test.mjs
test('screening and paired examples parse with real runner options and cost limits', t => {
  const work = mkdtempSync(join(tmpdir(), 'pi-ab-example-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const pack = JSON.parse(extractCodeBlocks(skillBody, 'json')[0]);
  mkdirSync(join(work, '.modulator'));
  writeFileSync(join(work, '.modulator/pack.json'), JSON.stringify(pack));
  const vars = { WORK: work, CANDIDATE_DIGEST: computePackDigest(pack), EVENTS: 'events.jsonl', RULE_ID: pack.rules[0].id, MODEL: 'provider/model',
    CAP: '2.00', TASKS: 'tasks.json', MAX_CPP_RATIO: '1.05' };
  const [dryRun, screen] = exampleArgs('node scripts/screen-checkpoints.mjs', vars)
    .map(args => parseScreenArgs(args).options);
  assert.equal(dryRun.dryRun, true);
  assert.equal(screen.dryRun, false);
  assert.equal(screen.ruleId, vars.RULE_ID);
  assert.equal(screen.eventsPath, dryRun.eventsPath);
  assert.equal(screen.recordsPath, dryRun.recordsPath);
  assert.equal(screen.maxSpendUsd, 2);
  assert.ok(screen.ruleFile);
  const abCommands = exampleArgs('node scripts/ab.mjs', vars);
  assert.equal(abCommands.length, 2, 'SKILL.md should document both ab.mjs run and analyze examples');
  const [run, analyze] = abCommands.map(args => parseAbArgs(args));
  assert.deepEqual(run.positionals, ['run']);
  assert.equal(resolve(run.values['candidate-pack']), join(work, '.modulator/pack.json'));
  assert.equal(run.values['candidate-digest'], vars.CANDIDATE_DIGEST);
  assert.equal(run.values.arms, 'rule-disabled,rule-enabled');
  assert.equal(run.values['disable-rule'], vars.RULE_ID);
  assert.equal(run.values.interleave, true);
  assert.equal(run.values.seed, '42');
  const options = validateRunOptions(run.values);
  const taskRepo = join(work, 'task');
  mkdirSync(taskRepo);
  const { candidatePack } = preflightV2Runs({ opts: options, tasks: [{ repo: taskRepo, role: 'build' }] });
  assert.equal(candidatePack.digest, vars.CANDIDATE_DIGEST);
  assert.equal(options.engine, 'v2');
  assert.deepEqual(options.arms, ['rule-disabled', 'rule-enabled']);
  assert.deepEqual(options.disableRules, [vars.RULE_ID]);
  assert.equal(options.candidateDigest, vars.CANDIDATE_DIGEST);
  assert.equal(options.candidatePack, join(work, '.modulator/pack.json'));
  assert.equal(options.interleave, true);
  assert.equal(options.seed, '42');
  assert.deepEqual(analyze.positionals, ['analyze', run.values.out]);
  assert.equal(analyze.values['candidate-rule'], vars.RULE_ID);
  assert.equal(analyze.values['max-cpp-ratio'], vars.MAX_CPP_RATIO);

  // Bundled-rule variant (omitting both candidate flags) also parses cleanly,
  // while pinning --candidate-digest without --candidate-pack fails closed.
  const bundledArgs = abCommands[0].filter((token, idx, arr) => {
    const prev = arr[idx - 1];
    return token !== '--candidate-pack' && prev !== '--candidate-pack'
      && token !== '--candidate-digest' && prev !== '--candidate-digest';
  });
  const bundledOpts = validateRunOptions(parseAbArgs(bundledArgs).values);
  assert.equal(bundledOpts.engine, 'v2');
  assert.equal(bundledOpts.candidatePack, null);
  assert.equal(bundledOpts.candidateDigest, null);
  assert.deepEqual(bundledOpts.arms, ['rule-disabled', 'rule-enabled']);

  const digestOnlyArgs = abCommands[0].filter((token, idx, arr) =>
    token !== '--candidate-pack' && arr[idx - 1] !== '--candidate-pack');
  assert.throws(
    () => validateRunOptions(parseAbArgs(digestOnlyArgs).values),
    /--candidate-digest requires --candidate-pack/,
  );
});

// node --test --test-name-pattern='trust examples' test/skill-rule-author.test.mjs
test('trust examples activate the reviewed pack and digest in the target repository', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-rule-approval-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'target repo');
  const pack = JSON.parse(extractCodeBlocks(skillBody, 'json')[0]);
  pack.digest = computePackDigest(pack);
  mkdirSync(join(repo, '.modulator'), { recursive: true });
  writeFileSync(join(repo, '.modulator', 'pack.json'), JSON.stringify(pack));
  const vars = { REPO: repo, PACK_ID: pack.pack_id, MODEL: 'provider/model' };
  const store = join(dir, 'trust.json');
  const invoke = async (args, expected) => {
    let output = '';
    const code = await runCli([...args, '--trust-store', store, '--json'], {
      stdout: s => { output += s; }, stderr: assert.fail,
    });
    assert.equal(code, expected, output);
    return JSON.parse(output);
  };

  const [before, approve, after] = exampleArgs('pi-modulator trust', vars);
  const [explain] = exampleArgs('pi-modulator explain', vars);
  assert.equal((await invoke(['trust', ...before], 1)).checks[0].approved, false);
  assert.equal(approve[approve.indexOf('--pack-id') + 1], pack.pack_id);
  await invoke(['trust', ...approve], 0);
  assert.equal((await invoke(['trust', ...after], 0)).checks[0].digest, pack.digest);
  const result = await invoke(['explain', ...explain], 0);
  const active = result.explain.entries.find(entry => entry.rule_id === pack.rules[0].id && entry.status === 'active');
  assert.equal(active?.pack_digest, pack.digest);
});

// node --test --test-name-pattern='silent audit' test/skill-rule-author.test.mjs
test('silent audit examples produce screening inputs without requiring a test target', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-rule-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pack = JSON.parse(extractCodeBlocks(skillBody, 'json')[0]);
  const events = JSON.parse(readFileSync(new URL('./fixtures/events.session.valid.json', import.meta.url)));
  for (const event of events) {
    for (const testRun of event.observations?.test_runs ?? []) delete testRun.target;
  }
  const vars = { EVENTS: join(dir, 'source.json'), RULE_ID: pack.rules[0].id,
    REPO: join(dir, 'repo'), WORK: join(dir, 'staging') };
  mkdirSync(vars.REPO);
  mkdirSync(join(vars.WORK, '.modulator'), { recursive: true });
  writeFileSync(join(vars.WORK, '.modulator/pack.json'), JSON.stringify(pack));
  writeFileSync(vars.EVENTS, JSON.stringify(events));

  const invoke = async args => {
    let output = '';
    const code = await runCli([...args, '--state-dir', join(dir, 'state'), '--json'], {
      stdout: s => { output += s; }, stderr: assert.fail,
    });
    assert.equal(code, 0, output);
    return JSON.parse(output);
  };
  const [digest, validate] = exampleArgs('pi-modulator rule', vars).filter(args => args[0] !== 'init');
  await invoke(['rule', ...digest]);
  assert.equal((await invoke(['rule', ...validate])).digest.matched, true);
  const [first, second] = exampleArgs('pi-modulator distill trial', vars);
  const trial = await invoke(['distill', 'trial', ...first]);
  assert.equal(trial.non_interference.ok, true);
  assert.equal(trial.verdict, 'audit_required');
  assert.equal(decideRuleLifecycle({ silentTrial: trial }).recommendation, 'not_enough_runs');
  assert.equal(trial.audit_sample_ids.length, 1);
  writeFileSync(join(vars.WORK, 'labels.json'), JSON.stringify({ [trial.audit_sample_ids[0]]: false }));
  const audited = await invoke(['distill', 'trial', ...second]);
  assert.equal(audited.metrics.within_window, 1);
  assert.equal(audited.verdict, 'retire_high_baseline');
  assert.equal(decideRuleLifecycle({ silentTrial: audited }).recommendation, 'drop');
  const [dryRun] = exampleArgs('node scripts/screen-checkpoints.mjs', { ...vars, MODEL: 'provider/model', CAP: '2' });
  const { options } = parseScreenArgs(dryRun);
  assert.equal(options.eventsPath, audited.events_out);
  assert.equal(options.recordsPath, audited.records_out);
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

  // Stage 3 paired A/B safety invariants: operator authorization before paid runs,
  // candidate staged outside $REPO/.modulator/pack.json, and trusted package root invocation.
  const pairedSection = skillBody.slice(skillBody.indexOf('### Paired full runs on fresh tasks'));
  assert.match(pairedSection, /operator authorization/i);
  assert.match(pairedSection, /outside `\$REPO\/\.modulator\/pack\.json`/);
  assert.match(pairedSection, /trusted Pi Modulator package root/);
});

test('Pi DefaultResourceLoader discovers modulator-rule cleanly alongside the other bundled skills', async () => {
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
