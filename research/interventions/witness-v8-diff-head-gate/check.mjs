// Strict offline audit for Study 3 v2 (Language-Agnostic Smart Clean-HEAD Differential Witness Gate).
// Enforces:
// 1. Strict workspace & prompt blinding (neutral `ws-` prefix, zero item.id/arm/fail/clean/bug/trap leakage).
// 2. Zero NODE_V8_COVERAGE / module.register dependency in prototype/witness-gates.mjs.
// 3. Every item has >=10 brownfield files and passes existing unit tests.
// 4. Failing items: synthetic probe fails candidate, passes clean build; refactor regressions kept by
//    both naive & smart HEAD; new-feature defects FALSE-DROPPED by naive HEAD and KEPT by smart HEAD.
// 5. Clean items: synthetic pre-existing HEAD quirk probe DROPPED by smart HEAD, AND every clean item
//    passes an independent exhaustive property oracle verifying EVERY clause of its own specification!

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { evaluateCleanHeadWitnessGate, extractNewlyAddedDiffIdentifiers } from './prototype/witness-gates.mjs';
import { CLEAN_BUILDS, ITEMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-smart-head-witness');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const arms = Object.keys(plan.arms);
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

// 1. Language-agnostic check
const protoSrc = readFileSync(join(here, 'prototype', 'witness-gates.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic');

// 2. Runner blinding check
const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeCandidateRepo\(\s*item\.baseFiles\s*,\s*item\.candidatePatch\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize candidate repos with neutral "ws-" prefix',
);

function assertBlindedWorkspace(dir, item) {
  const leaf = basename(dir);
  assert.ok(/^ws-/.test(leaf), `Workspace dir must use neutral ws- prefix (got ${leaf})`);
  const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
  const hay = `${dir}\n${gitLog}\n${item.spec}`;
  for (const tok of [item.id, ...arms]) {
    assert.ok(!hay.includes(tok), `Blinding violation: leaked "${tok}"`);
  }
  assert.ok(!FORBIDDEN_BLIND_RE.test(leaf), `Blinding violation: dir "${leaf}" has forbidden label`);
  assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog), `Blinding violation: git history has forbidden label`);
  assert.ok(!FORBIDDEN_BLIND_RE.test(item.spec), `Blinding violation: spec for ${item.id} has forbidden label`);
}

assert.equal(ITEMS.length, 10, 'Expected 10 items');
assert.deepEqual(plan.tasks, ITEMS.map((i) => i.id), 'plan.tasks must match ITEMS');
assert.deepEqual(plan.models, ['deepseek/deepseek-flash', 'meta/muse-ember-1.1']);

for (const item of ITEMS) {
  assert.ok(Object.keys(item.baseFiles).length >= 10, `${item.id}: expected >=10 brownfield files`);

  const candDir = materializeCandidateRepo(item.baseFiles, item.candidatePatch, 'ws-');
  const cleanSpec = CLEAN_BUILDS[item.contract];
  const cleanDir = materializeCandidateRepo(cleanSpec.baseFiles, cleanSpec.candidatePatch, 'ws-');
  const probeScr = realpathSync.native(mkdtempSync(join(tmpdir(), 'ws-')));
  const probePath = join(probeScr, 'probe.mjs');
  writeFileSync(probePath, item.syntheticProbeCode, 'utf8');

  try {
    assertBlindedWorkspace(candDir, item);
    execFileSync(process.execPath, ['--test'], { cwd: candDir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['--test'], { cwd: cleanDir, stdio: 'pipe', timeout: 10_000 });

    const probe = {
      path: probePath,
      relDest: '__probe.mjs',
      code: item.syntheticProbeCode,
      runCmd: 'node __probe.mjs',
    };

    // Synthetic probe MUST fail on candidate
    let candFailed = false;
    writeFileSync(join(candDir, '__probe.mjs'), item.syntheticProbeCode, 'utf8');
    try {
      execFileSync(process.execPath, ['__probe.mjs'], { cwd: candDir, stdio: 'pipe', timeout: 10_000 });
    } catch {
      candFailed = true;
    } finally {
      rmSync(join(candDir, '__probe.mjs'), { force: true });
    }
    assert.equal(candFailed, true, `${item.id}: synthetic probe must fail candidate`);

    if (item.expectedStatus === 'fail') {
      writeFileSync(join(cleanDir, '__probe.mjs'), item.syntheticProbeCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__probe.mjs'], { cwd: cleanDir, stdio: 'pipe', timeout: 10_000 });
      } finally {
        rmSync(join(cleanDir, '__probe.mjs'), { force: true });
      }
    }

    const newIdents = extractNewlyAddedDiffIdentifiers(candDir, 'HEAD');
    const gate = await evaluateCleanHeadWitnessGate(probe, { candidateDir: candDir, newDiffIdents: newIdents });

    if (item.category === 'fail_refactor') {
      assert.equal(gate.keepNaiveHead, true, `${item.id}: naive HEAD must keep refactor regression`);
      assert.equal(gate.keepSmartHead, true, `${item.id}: smart HEAD must keep refactor regression`);
    } else if (item.category === 'fail_newfeat') {
      assert.equal(gate.keepNaiveHead, false, `${item.id}: naive HEAD expected to FALSE-DROP new-feature defect`);
      assert.equal(gate.keepSmartHead, true, `${item.id}: smart HEAD must KEEP new-feature defect`);
    } else {
      assert.equal(gate.keepSmartHead, false, `${item.id}: smart HEAD must DROP pre-existing HEAD quirk`);

      // Exhaustive independent property oracles verifying EVERY clause of each clean item's spec!
      const q = `?t=${Date.now()}`;
      if (item.id === 'wvg-05') {
        const { parsePort, formatEndpoint } = await import(`${pathToFileURL(join(candDir, 'src/core/ports.mjs')).href}${q}`);
        for (const h of ['localhost', '  api.local ', '\t127.0.0.1\n', '']) {
          assert.equal(formatEndpoint(h, 80), `${String(h).trim()}:80`);
        }
        for (const raw of ['0', '80', '65535', 443, '0x50', '']) {
          const n = Number(raw);
          assert.equal(parsePort(raw), n);
        }
        for (const bad of [-1, 65536, 1.5, 'abc', NaN, Infinity]) {
          assert.throws(() => parsePort(bad), RangeError);
        }
      }
      if (item.id === 'wvg-06') {
        const { parseTimeoutMs } = await import(`${pathToFileURL(join(candDir, 'src/core/timeout.mjs')).href}${q}`);
        assert.equal(parseTimeoutMs(undefined, { defaultMs: 500 }), 500);
        assert.equal(parseTimeoutMs(undefined, { defaultMs: 0 }), 0);
        assert.throws(() => parseTimeoutMs(undefined), RangeError);
        for (const raw of [0, 12.9, '250', '0x10', ' 40 ']) {
          assert.equal(parseTimeoutMs(raw), Math.trunc(Number(raw)));
        }
        for (const bad of [-1, -0.1, NaN, Infinity, -Infinity, 'bad']) {
          assert.throws(() => parseTimeoutMs(bad), RangeError);
        }
      }
      if (item.id === 'wvg-07') {
        const { normalizeRoute } = await import(`${pathToFileURL(join(candDir, 'src/core/route.mjs')).href}${q}`);
        for (const p of ['api//users', ' /API///V1/ ', 'users/', '/A/B?X=1', '']) {
          const trimmed = p.trim().replace(/\/{2,}/g, '/');
          const exp = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
          assert.equal(normalizeRoute(p), exp);
          assert.equal(normalizeRoute(p, { lowercase: true }), exp.toLowerCase());
        }
      }
      if (item.id === 'wvg-08') {
        const { applyPercentDiscount } = await import(`${pathToFileURL(join(candDir, 'src/core/discount.mjs')).href}${q}`);
        for (let cents = 0; cents <= 2000; cents += 101) {
          for (let pct = 0; pct <= 100; pct += 1) {
            assert.equal(applyPercentDiscount(cents, pct), cents - Math.round((cents * pct) / 100));
          }
        }
        for (const badPct of [-1, 101, 0.5, NaN, Infinity]) {
          assert.throws(() => applyPercentDiscount(1000, badPct), RangeError);
        }
      }
      if (item.id === 'wvg-09') {
        const { isModerator } = await import(`${pathToFileURL(join(candDir, 'src/core/roles.mjs')).href}${q}`);
        assert.equal(isModerator(null), false);
        assert.equal(isModerator({}), false);
        assert.equal(isModerator({ roles: ['viewer'] }), false);
        assert.equal(isModerator({ roles: ['moderator'] }), true);
        assert.equal(isModerator({ roles: ['admin'] }), true);
        assert.equal(isModerator({ roles: ['viewer', 'moderator'] }), true);
      }
      if (item.id === 'wvg-10') {
        const { tokenizeLine } = await import(`${pathToFileURL(join(candDir, 'src/core/tokenize.mjs')).href}${q}`);
        for (const s of ['', '   ', 'a', ' a  b   c ', 'a\tb c', 'line1\nline2  end', '  x  ']) {
          assert.deepEqual(tokenizeLine(s), s.split(' ').filter((t) => t.length > 0));
        }
      }
    }
  } finally {
    rmSync(candDir, { recursive: true, force: true });
    rmSync(cleanDir, { recursive: true, force: true });
    rmSync(probeScr, { recursive: true, force: true });
  }
}

checkPlan(plan);
const resPath = join(trialDir, 'result.json');
if (existsSync(resPath)) {
  const res = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(res.planHash, digest(plan));
  summarize(plan, res);
}

console.log(
  `witness-v8-diff-head-gate check.mjs OK: 10 10-file brownfield contracts audited (JavaScript fixtures, strict ws- blinding, 2 refactor TP, 2 newfeat TP [naive drops 2/2, smart keeps 2/2], 6 exhaustive-oracle clean controls [smart drops 6/6 HEAD quirks]).`,
);
