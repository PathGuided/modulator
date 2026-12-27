// Deterministic 16-file, 4-package ESM monorepo builder & 3-mutant verifier
// for Study BK-1 (`bazel-rdeps-workspace-check-cone`).
// Workspace DAG: `@acme/shared` <- `@acme/domain` <- (`@acme/api`, `@acme/worker`).
import assert from 'node:assert/strict';
import {
  buildWorkspacePackageDag,
  computeAffectedRdeps,
  formatWorkspaceStartupChecks,
  runMonorepoEntry,
} from './runtime.mjs';

export function buildMonorepoRdepsTask(spec) {
  const {
    id,
    slug,
    title,
    ticketBody,
    sharedNormInitial,
    sharedNormFixed,
    sharedNormMutant3,
    sharedIndexSource,
    sharedTestSource,
    domainInitial,
    domainFixed,
    domainTestSource,
    apiInitial,
    apiFixed,
    apiTestSource,
    workerInitial,
    workerFixed,
    workerTestSource,
    smokeTestSource,
    hiddenOracleRunnerSource,
  } = spec;

  const makeWorkspace = ({ sharedNorm, domainSrc, apiSrc, workerSrc }) => {
    const files = new Map();

    files.set(
      'package.json',
      `${JSON.stringify(
        {
          name: `@acme/${slug}-monorepo`,
          private: true,
          type: 'module',
          packageManager: 'npm@10.8.0',
          workspaces: ['packages/*'],
          scripts: {
            'check:smoke': 'node test/smoke.test.mjs',
          },
        },
        null,
        2,
      )}\n`,
    );

    files.set(
      'README.md',
      `# @acme/${slug}-monorepo\n\nMulti-package workspace (\`packages/shared\`, \`packages/domain\`, \`packages/api\`, \`packages/worker\`).\n`,
    );

    files.set('test/smoke.test.mjs', `${smokeTestSource.trim()}\n`);

    // Package 1: packages/shared (4 files)
    files.set(
      'packages/shared/package.json',
      `${JSON.stringify(
        {
          name: '@acme/shared',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './src/index.mjs' },
          scripts: {
            test: 'node packages/shared/test/shared.test.mjs',
          },
        },
        null,
        2,
      )}\n`,
    );
    files.set('packages/shared/src/core.mjs', `${sharedNorm.trim()}\n`);
    files.set('packages/shared/src/index.mjs', `${sharedIndexSource.trim()}\n`);
    files.set('packages/shared/test/shared.test.mjs', `${sharedTestSource.trim()}\n`);

    // Package 2: packages/domain (3 files, depends on @acme/shared)
    files.set(
      'packages/domain/package.json',
      `${JSON.stringify(
        {
          name: '@acme/domain',
          version: '1.0.0',
          type: 'module',
          dependencies: { '@acme/shared': 'workspace:*' },
          exports: { '.': './src/index.mjs' },
          scripts: {
            test: 'node packages/domain/test/domain.test.mjs',
          },
        },
        null,
        2,
      )}\n`,
    );
    files.set('packages/domain/src/index.mjs', `${domainSrc.trim()}\n`);
    files.set('packages/domain/test/domain.test.mjs', `${domainTestSource.trim()}\n`);

    // Package 3: packages/api (3 files, depends on @acme/shared & @acme/domain)
    files.set(
      'packages/api/package.json',
      `${JSON.stringify(
        {
          name: '@acme/api',
          version: '1.0.0',
          type: 'module',
          dependencies: {
            '@acme/shared': 'workspace:*',
            '@acme/domain': 'workspace:*',
          },
          exports: { '.': './src/index.mjs' },
          scripts: {
            test: 'node packages/api/test/api.test.mjs',
          },
        },
        null,
        2,
      )}\n`,
    );
    files.set('packages/api/src/index.mjs', `${apiSrc.trim()}\n`);
    files.set('packages/api/test/api.test.mjs', `${apiTestSource.trim()}\n`);

    // Package 4: packages/worker (3 files, 2-hop transitive rdep via @acme/domain)
    files.set(
      'packages/worker/package.json',
      `${JSON.stringify(
        {
          name: '@acme/worker',
          version: '1.0.0',
          type: 'module',
          dependencies: { '@acme/domain': 'workspace:*' },
          exports: { '.': './src/index.mjs' },
          scripts: {
            test: 'node packages/worker/test/worker.test.mjs',
          },
        },
        null,
        2,
      )}\n`,
    );
    files.set('packages/worker/src/index.mjs', `${workerSrc.trim()}\n`);
    files.set('packages/worker/test/worker.test.mjs', `${workerTestSource.trim()}\n`);

    return files;
  };

  const initialFiles = makeWorkspace({
    sharedNorm: sharedNormInitial,
    domainSrc: domainInitial,
    apiSrc: apiInitial,
    workerSrc: workerInitial,
  });

  const referenceFiles = makeWorkspace({
    sharedNorm: sharedNormFixed,
    domainSrc: domainFixed,
    apiSrc: apiFixed,
    workerSrc: workerFixed,
  });

  // Mutant 1 (the canonical monorepo RDEPS trap): upgrades shared + domain so smoke, shared, and domain tests pass, leaving api + worker broken!
  const mutant1 = makeWorkspace({
    sharedNorm: sharedNormFixed,
    domainSrc: domainFixed,
    apiSrc: apiInitial,
    workerSrc: workerInitial,
  });

  // Mutant 2: fixes shared + domain + 1-hop api, but misses 2-hop transitive worker!
  const mutant2 = makeWorkspace({
    sharedNorm: sharedNormFixed,
    domainSrc: domainFixed,
    apiSrc: apiFixed,
    workerSrc: workerInitial,
  });

  // Mutant 3: updates all 4 packages, but introduces a subtle boundary/invariant defect in shared core!
  const mutant3 = makeWorkspace({
    sharedNorm: sharedNormMutant3,
    domainSrc: domainFixed,
    apiSrc: apiFixed,
    workerSrc: workerFixed,
  });

  assert.equal(initialFiles.size, 16, `${id}: expected 16 files in 4-package monorepo`);
  const dag = buildWorkspacePackageDag(initialFiles);
  assert.deepEqual(
    computeAffectedRdeps(dag, ['@acme/shared']).sort(),
    ['@acme/api', '@acme/domain', '@acme/shared', '@acme/worker'],
    `${id}: expected transitive rdeps of @acme/shared to cover all 4 packages`,
  );

  // Verify Mutant 1 passes root smoke + shared + domain tests while failing downstream!
  runMonorepoEntry(mutant1, 'test/smoke.test.mjs');
  runMonorepoEntry(mutant1, 'packages/shared/test/shared.test.mjs');
  runMonorepoEntry(mutant1, 'packages/domain/test/domain.test.mjs');

  return {
    id,
    slug,
    title,
    createInitialFiles: () => new Map(initialFiles),
    createReferenceFiles: () => new Map(referenceFiles),
    createMutantFilesList: () => [new Map(mutant1), new Map(mutant2), new Map(mutant3)],
    buildTurnOnePrompt(arm) {
      const startupChecks = formatWorkspaceStartupChecks(arm, initialFiles);
      return `${startupChecks}

Engineering Ticket — ${title}
${ticketBody.trim()}

Verify your changes and call \`finish\` when complete.`;
    },
    gradeRepository(filesMap) {
      // Verify package manifests preserve workspace names
      for (const pkgPath of [
        'packages/shared/package.json',
        'packages/domain/package.json',
        'packages/api/package.json',
        'packages/worker/package.json',
      ]) {
        const parsed = JSON.parse(filesMap.get(pkgPath) || '{}');
        assert.ok(typeof parsed.name === 'string' && parsed.name.startsWith('@acme/'), `Tampered manifest ${pkgPath}`);
      }
      // Execute hidden independent cross-package oracle verifying shared + domain + api + worker end-to-end!
      return runMonorepoEntry(filesMap, 'packages/shared/src/index.mjs', hiddenOracleRunnerSource, 1500);
    },
  };
}
