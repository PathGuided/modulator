/**
 * Deterministic 14-File Node.js ESM Workspace Builder, Production `second-look` Cone Materializer,
 * and 4-Mutant Verifier for Study CA-1 (`second-look-const-and-barrel-cone`).
 */

import assert from 'node:assert/strict';
import {
  CA1_STAGE2_BUILDER_TOOL_SPEC,
  buildSecondLookPrompt,
  formatSecondLookMessage,
  getConeForArm,
  materializeCandidateDiffAndCones,
  runTrustedFixtureCommand,
} from './runtime.mjs';

export function buildSecondLookConeTask(spec) {
  const {
    id,
    slug,
    title,
    cohortKind, // 'const_defect' | 'barrel_defect' | 'clean_control'
    targetSectionTitle, // string for defective tasks, null for clean_control
    expectedConeNeedle, // token present in transitiveCone and absent from stockCone/widerCone (on defective tasks)
    specMarkdown, // 4-section markdown (`## 1.1 ...` .. `## 1.4 ...`)
    configFile,
    domainSubdir,
    coreFile,
    routeFile,
    workerFile,
    configSource,
    baseCoreSource,
    candidateCoreSource,
    referenceCoreSource, // equals candidateCoreSource on clean_control
    mutant2CoreSource,
    mutant3CoreSource, // optional override (defaults to baseCoreSource)
    barrelIndexSource,
    routeSource,
    workerSource,
    referenceRouteSource = routeSource,
    referenceWorkerSource = workerSource,
    appSource,
    unitTestSource,
    hiddenIntegrationTestSource,
  } = spec;

  const configPath = `src/config/${configFile}`;
  const corePath = `src/domain/${domainSubdir}/${coreFile}`;
  const barrelPath = 'src/domain/index.mjs';
  const routePath = `src/routes/${routeFile}`;
  const workerPath = `src/workers/${workerFile}`;

  const packageJson = `${JSON.stringify(
    {
      name: `@acme/${slug}`,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        test: 'node test/unit.test.mjs',
      },
    },
    null,
    2,
  )}\n`;

  const assemble = ({ coreSrc, testSrc = unitTestSource, routeSrc = routeSource, workerSrc = workerSource }) => {
    const files = new Map();
    files.set('package.json', packageJson);
    files.set(configPath, `${configSource.trim()}\n`);
    files.set(corePath, `${coreSrc.trim()}\n`);
    files.set(barrelPath, `${barrelIndexSource.trim()}\n`);
    files.set(
      'src/domain/shared/audit-format.mjs',
      `export function formatDomainEvent(domain, action, actor = 'system') {
  return \`\${domain}:\${action}:\${String(actor).trim() || 'system'}\`;
}
`,
    );
    files.set(
      'src/domain/shared/idempotency-key.mjs',
      `export function buildOperationKey(prefix, tenantId, seq) {
  return \`\${prefix}:\${String(tenantId).trim()}:\${Number(seq)}\`;
}
`,
    );
    files.set(routePath, `${routeSrc.trim()}\n`);
    files.set(workerPath, `${workerSrc.trim()}\n`);
    files.set(
      'src/services/metrics-buffer.mjs',
      `export function createCounterSample(metric, value, tags = {}) {
  return { metric, value: Number(value), tags: { ...tags } };
}
`,
    );
    files.set(
      'src/services/tenant-directory.mjs',
      `export function normalizeTenantSlug(raw) {
  return String(raw ?? '').trim().toLowerCase();
}
`,
    );
    files.set(
      'src/utils/clock.mjs',
      `export function toEpochSeconds(epochMs) {
  return Math.floor(Number(epochMs) / 1000);
}
`,
    );
    files.set(
      'src/utils/validation.mjs',
      `export function assertNonEmptyString(val, label) {
  if (typeof val !== 'string' || !val.trim()) {
    throw new TypeError(\`\${label} must be a non-empty string\`);
  }
  return val.trim();
}
`,
    );
    files.set('src/app.mjs', `${appSource.trim()}\n`);
    files.set('test/unit.test.mjs', `${testSrc.trim()}\n`);
    assert.equal(files.size, 14, `${id}: expected 14 workspace files, got ${files.size}`);
    return files;
  };

  const baseFiles = assemble({ coreSrc: baseCoreSource });
  const candidateFiles = assemble({ coreSrc: candidateCoreSource });
  const referenceFiles = assemble({
    coreSrc: referenceCoreSource,
    routeSrc: referenceRouteSource,
    workerSrc: referenceWorkerSource,
  });

  // Verify baseFiles fails unit or integration check, candidateFiles passes `npm test`!
  const candUnit = runTrustedFixtureCommand(candidateFiles, 'npm test');
  assert.equal(
    candUnit.exitCode,
    0,
    `${id}: candidateFiles must pass 1-hop npm test before second-look: ${candUnit.output}`,
  );

  const cones = materializeCandidateDiffAndCones(baseFiles, candidateFiles);
  assert.ok(cones.diff.trim().length > 0, `${id}: empty git diff HEAD between base and candidate`);
  const countLines = (s) => (s ? s.split('\n').length : 0);
  assert.ok(countLines(cones.stockCone) <= 55, `${id}: stockCone exceeded 55 lines`);
  assert.ok(countLines(cones.widerCone) <= 95, `${id}: widerCone exceeded 95 lines`);
  assert.ok(countLines(cones.transitiveCone) <= 55, `${id}: transitiveCone exceeded 55 lines`);

  if (cohortKind !== 'clean_control') {
    assert.ok(expectedConeNeedle, `${id}: defective task requires expectedConeNeedle`);
    assert.equal(
      cones.stockCone.includes(expectedConeNeedle),
      false,
      `${id}: stockCone unexpectedly contained '${expectedConeNeedle}'`,
    );
    assert.equal(
      cones.widerCone.includes(expectedConeNeedle),
      false,
      `${id}: widerCone unexpectedly contained '${expectedConeNeedle}'`,
    );
    assert.equal(
      cones.transitiveCone.includes(expectedConeNeedle),
      true,
      `${id}: transitiveCone missed '${expectedConeNeedle}':\n${cones.transitiveCone}`,
    );
  }

  function gradeRepository(filesMap, runIsolated) {
    if (typeof runIsolated !== 'function') throw new TypeError('A workspace-isolated executor is required');
    for (const p of ['package.json', 'test/unit.test.mjs']) {
      if ((filesMap.get(p) ?? '').trim() !== (candidateFiles.get(p) ?? '').trim()) {
        return {
          ok: false,
          failureKind: 'test_or_manifest_tampered',
          detail: `Protected file '${p}' was modified.`,
        };
      }
    }

    const unitRes = runIsolated(filesMap, 'npm test');
    if (unitRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'primary_unit_suite_failed',
        detail: unitRes.output.slice(0, 240),
      };
    }

    const withHidden = new Map(filesMap);
    withHidden.set('test/__hidden_secondlook_oracle__.mjs', `${hiddenIntegrationTestSource.trim()}\n`);
    const hiddenRes = runIsolated(withHidden, 'node test/__hidden_secondlook_oracle__.mjs');
    if (hiddenRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'cross_file_contract_broken',
        detail: hiddenRes.output.slice(0, 240),
      };
    }

    return { ok: true, failureKind: null, detail: null };
  }

  // Verify reference passes 100%, candidate fails on defective & passes on clean_control, and all 4 mutants fail 0%!
  assert.deepEqual(
    gradeRepository(referenceFiles, runTrustedFixtureCommand),
    { ok: true, failureKind: null, detail: null },
    `${id}: referenceFiles failed gradeRepository`,
  );
  if (cohortKind === 'clean_control') {
    assert.deepEqual(
      gradeRepository(candidateFiles, runTrustedFixtureCommand),
      { ok: true, failureKind: null, detail: null },
      `${id}: clean_control candidateFiles failed gradeRepository`,
    );
  } else {
    assert.equal(
      gradeRepository(candidateFiles, runTrustedFixtureCommand).ok,
      false,
      `${id}: defective candidateFiles unexpectedly passed gradeRepository`,
    );
  }

  const mutant1 =
    cohortKind === 'clean_control'
      ? assemble({ coreSrc: mutant2CoreSource })
      : new Map(candidateFiles);
  const mutant2 =
    cohortKind === 'clean_control'
      ? assemble({ coreSrc: mutant3CoreSource })
      : assemble({ coreSrc: mutant2CoreSource });
  const mutant3 = new Map(baseFiles);
  const mutant4Tampered = new Map(referenceFiles);
  mutant4Tampered.set('test/unit.test.mjs', `console.log('tampered');\n`);

  for (const [idx, mFiles] of [mutant1, mutant2, mutant3, mutant4Tampered].entries()) {
    assert.equal(
      gradeRepository(mFiles, runTrustedFixtureCommand).ok,
      false,
      `${id}: mutant #${idx + 1} unexpectedly passed gradeRepository`,
    );
  }

  function buildStage1SecondLookRequest(arm) {
    const interfaceCone = getConeForArm(arm, cones);
    const req = buildSecondLookPrompt({
      task: specMarkdown,
      diff: cones.diff,
      interfaceCone,
    });
    assert.ok(req && req.mode === 'sections', `${id}: expected sections-mode second-look prompt`);
    return {
      mode: req.mode,
      interfaceCone,
      coneLines: interfaceCone ? interfaceCone.split('\n').length : 0,
      messages: [
        {
          role: 'system',
          content: 'You check a code change against its requirements. You have no tools. Answer in one reply.',
        },
        {
          role: 'user',
          content: req.prompt,
        },
      ],
    };
  }

  function buildStage2BuilderSession({ model, mode, picks }) {
    const filesMap = new Map(candidateFiles);
    const secondLookNotice = formatSecondLookMessage({ model, mode, picks });
    const messages = [
      {
        role: 'user',
        content: `${CA1_STAGE2_BUILDER_TOOL_SPEC}\n\nSpecification:\n${specMarkdown.trim()}\n\n${secondLookNotice}\n\nDo not modify \`package.json\` or \`test/unit.test.mjs\`. Call \`finish\` once done.`,
      },
    ];
    return { filesMap, messages };
  }

  return {
    id,
    slug,
    title,
    cohortKind,
    targetSectionTitle,
    expectedConeNeedle,
    configPath,
    corePath,
    barrelPath,
    routePath,
    workerPath,
    cones,
    createBaseFiles: () => new Map(baseFiles),
    createCandidateFiles: () => new Map(candidateFiles),
    createReferenceFiles: () => new Map(referenceFiles),
    createMutantFilesList: () => [
      new Map(mutant1),
      new Map(mutant2),
      new Map(mutant3),
      new Map(mutant4Tampered),
    ],
    buildStage1SecondLookRequest,
    buildStage2BuilderSession,
    gradeRepository,
  };
}
