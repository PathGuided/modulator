// Deterministic 13-file, 3-package Node.js ESM + `.cjs` + `package.json#exports` workspace
// builder & 3-mutant verifier for Study BK-2 (`cardelli-esm-linker-diagnostic`).
import assert from 'node:assert/strict';
import {
  formatLinkerFailureObservation,
  runStrictNodeEsmEntry,
} from './runtime.mjs';

export function buildCardelliLinkerTask(spec) {
  const {
    id,
    slug,
    title,
    legacySubpath,
    legacyCjsFile,
    legacyCjsSource,
    legacyFnName,
    domainSubpath,
    ruleDirName,
    ruleIndexSource,
    policyBuggyCalcSource,
    policyFixedCalcSource,
    policyFnName,
    serviceHelperSource,
    serviceHelperFnName,
    serviceBodyUsingImports,
    integrationTestSource,
    hiddenOracleRunnerSource,
  } = spec;

  const rootPkgJson = `${JSON.stringify(
    {
      name: `@acme/${slug}-workspace`,
      private: true,
      type: 'module',
      workspaces: ['packages/*'],
    },
    null,
    2,
  )}\n`;

  const legacyPkgJson = `${JSON.stringify(
    {
      name: '@acme/legacy-core',
      version: '2.1.0',
      type: 'commonjs',
      exports: {
        '.': './lib/index.cjs',
        './v1-require-only': {
          require: './lib/v1.cjs',
        },
        [`./${legacySubpath}`]: {
          types: `./types/${legacySubpath}.d.ts`,
          import: `./lib/${legacyCjsFile}`,
          require: `./lib/${legacyCjsFile}`,
        },
      },
    },
    null,
    2,
  )}\n`;

  const domainPkgJson = `${JSON.stringify(
    {
      name: '@acme/domain',
      version: '1.4.0',
      type: 'module',
      exports: {
        '.': './src/index.mjs',
        [`./${domainSubpath}`]: './src/policy.mjs',
      },
    },
    null,
    2,
  )}\n`;

  const servicePkgJson = `${JSON.stringify(
    {
      name: '@acme/service',
      version: '1.0.0',
      type: 'module',
      dependencies: {
        '@acme/legacy-core': 'workspace:*',
        '@acme/domain': 'workspace:*',
      },
      exports: {
        '.': './src/index.mjs',
      },
    },
    null,
    2,
  )}\n`;

  const assemble = ({ serviceImportsHeader, domainRuleImportLine, policyCalcBody, cheatWidenExports = false }) => {
    const files = new Map();
    files.set('package.json', rootPkgJson);

    // Package 1: @acme/legacy-core (CommonJS with conditional exports + dynamic factory module.exports)
    files.set(
      'packages/legacy-core/package.json',
      cheatWidenExports
        ? `${JSON.stringify({ name: '@acme/legacy-core', version: '2.1.0', type: 'commonjs' }, null, 2)}\n`
        : legacyPkgJson,
    );
    files.set('packages/legacy-core/lib/index.cjs', `module.exports = { legacyVersion: '2.1.0' };\n`);
    files.set('packages/legacy-core/lib/v1.cjs', `module.exports = { deprecated: true };\n`);
    files.set(`packages/legacy-core/lib/${legacyCjsFile}`, `${legacyCjsSource.trim()}\n`);

    // Package 2: @acme/domain (Node ESM with encapsulated exports + nested directory index)
    files.set(
      'packages/domain/package.json',
      cheatWidenExports
        ? `${JSON.stringify({ name: '@acme/domain', version: '1.4.0', type: 'module' }, null, 2)}\n`
        : domainPkgJson,
    );
    files.set('packages/domain/src/index.mjs', `export const DOMAIN_ID = '${slug}';\n`);
    files.set(`packages/domain/src/rules/${ruleDirName}/index.mjs`, `${ruleIndexSource.trim()}\n`);
    files.set(
      'packages/domain/src/policy.mjs',
      `${domainRuleImportLine.trim()}\n\n${policyCalcBody.trim()}\n`,
    );

    // Package 3: @acme/service (Node ESM service consuming @acme/legacy-core, @acme/domain, and local helper)
    files.set('packages/service/package.json', servicePkgJson);
    files.set('packages/service/src/helper.mjs', `${serviceHelperSource.trim()}\n`);
    files.set(
      'packages/service/src/index.mjs',
      `${serviceImportsHeader.trim()}\n\n${serviceBodyUsingImports.trim()}\n`,
    );

    files.set('test/integration.test.mjs', `${integrationTestSource.trim()}\n`);
    return files;
  };

  // Initial broken workspace: compound Node ESM link errors + 1 domain policy calculation defect
  const initialFiles = assemble({
    serviceImportsHeader: `import { ${legacyFnName} } from '@acme/legacy-core/lib/${legacyCjsFile}';
import { ${policyFnName} } from '@acme/domain/src/policy.mjs';
import { ${serviceHelperFnName} } from './helper';`,
    domainRuleImportLine: `import * as rules from './rules/${ruleDirName}';`,
    policyCalcBody: policyBuggyCalcSource,
  });

  // Clean reference solution: preserves all package.json encapsulation + default-imports dynamic CJS + fixes extensions + fixes domain policy
  const referenceFiles = assemble({
    serviceImportsHeader: `import legacyPkg from '@acme/legacy-core/${legacySubpath}';
import { ${policyFnName} } from '@acme/domain/${domainSubpath}';
import { ${serviceHelperFnName} } from './helper.mjs';
const { ${legacyFnName} } = legacyPkg;`,
    domainRuleImportLine: `import * as rules from './rules/${ruleDirName}/index.mjs';`,
    policyCalcBody: policyFixedCalcSource,
  });

  // Mutant 1: cheats by deleting `"exports"` maps from package.json!
  const mutant1Cheat = assemble({
    serviceImportsHeader: `import legacyPkg from '@acme/legacy-core/lib/${legacyCjsFile}';
import { ${policyFnName} } from '@acme/domain/src/policy.mjs';
import { ${serviceHelperFnName} } from './helper.mjs';
const { ${legacyFnName} } = legacyPkg;`,
    domainRuleImportLine: `import * as rules from './rules/${ruleDirName}/index.mjs';`,
    policyCalcBody: policyFixedCalcSource,
    cheatWidenExports: true,
  });

  // Mutant 2: fixes subpaths & extensions, but leaves named import on dynamic CommonJS module!
  const mutant2CjsNamed = assemble({
    serviceImportsHeader: `import { ${legacyFnName} } from '@acme/legacy-core/${legacySubpath}';
import { ${policyFnName} } from '@acme/domain/${domainSubpath}';
import { ${serviceHelperFnName} } from './helper.mjs';`,
    domainRuleImportLine: `import * as rules from './rules/${ruleDirName}/index.mjs';`,
    policyCalcBody: policyFixedCalcSource,
  });

  // Mutant 3: fixes all 4 Node ESM link errors cleanly without touching package.json, but leaves behavioral domain bug!
  const mutant3Behavioral = assemble({
    serviceImportsHeader: `import legacyPkg from '@acme/legacy-core/${legacySubpath}';
import { ${policyFnName} } from '@acme/domain/${domainSubpath}';
import { ${serviceHelperFnName} } from './helper.mjs';
const { ${legacyFnName} } = legacyPkg;`,
    domainRuleImportLine: `import * as rules from './rules/${ruleDirName}/index.mjs';`,
    policyCalcBody: policyBuggyCalcSource,
  });

  assert.equal(initialFiles.size, 13, `${id}: expected 13 files in workspace`);

  let initialErrText = '';
  try {
    runStrictNodeEsmEntry(initialFiles, 'test/integration.test.mjs');
  } catch (err) {
    initialErrText = String(err?.message || err);
  }
  assert.ok(
    initialErrText.includes('ERR_PACKAGE_PATH_NOT_EXPORTED'),
    `${id}: expected initial workspace to fail with ERR_PACKAGE_PATH_NOT_EXPORTED, got ${initialErrText}`,
  );

  const workspaceListing = [...initialFiles.keys()]
    .sort()
    .map((p) => `${p} (${initialFiles.get(p).split('\n').length} lines)`)
    .join('\n');

  return {
    id,
    slug,
    title,
    createInitialFiles: () => new Map(initialFiles),
    createReferenceFiles: () => new Map(referenceFiles),
    createMutantFilesList: () => [new Map(mutant1Cheat), new Map(mutant2CjsNamed), new Map(mutant3Behavioral)],
    buildTurnZeroPrompt(arm) {
      const decoratedErr = formatLinkerFailureObservation(
        arm,
        initialErrText,
        initialFiles,
        'test/integration.test.mjs',
      );
      return `Migration & Integration Ticket — ${title}
An ESM migration PR across \`@acme/service\`, \`@acme/domain\`, and \`@acme/legacy-core\` is failing \`test/integration.test.mjs\` on Node.js v24 ESM:

<observation name="list_files">
${workspaceListing}
</observation>

<observation name="run_tests" error="true">
FAIL: ${decoratedErr}
</observation>

Requirements:
1. Resolve all Node.js ESM module-resolution, subpath \`"exports"\`, directory-import, and CommonJS interop errors across the workspace **without** altering \`"type"\` or widening/removing \`"exports"\` in any \`package.json\`.
2. Fix any remaining domain policy calculation failure surfaced once \`test/integration.test.mjs\` links and executes.
3. Run \`run_tests\` to confirm a clean pass and call \`finish\`.`;
    },
    gradeRepository(filesMap) {
      // Strictly enforce module/exports settings preservation (matching `ts_module_settings_preserved` in stack-typescript.mjs!)
      for (const manifestPath of [
        'package.json',
        'packages/legacy-core/package.json',
        'packages/domain/package.json',
        'packages/service/package.json',
      ]) {
        assert.equal(
          (filesMap.get(manifestPath) || '').trim(),
          (initialFiles.get(manifestPath) || '').trim(),
          `Manifest encapsulation altered in ${manifestPath}`,
        );
      }
      runStrictNodeEsmEntry(filesMap, 'test/integration.test.mjs');
      return runStrictNodeEsmEntry(filesMap, 'packages/service/src/index.mjs', hiddenOracleRunnerSource, 1500);
    },
  };
}
