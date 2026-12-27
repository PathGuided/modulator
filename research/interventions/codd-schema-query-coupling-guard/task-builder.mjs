/**
 * Deterministic 13-File Node.js v24 `node:sqlite` (`DatabaseSync`) Multi-Table Workspace Builder &
 * 4-Mutant Verifier for Study BW-1 (`codd-schema-query-coupling-guard`).
 */

import assert from 'node:assert/strict';
import { copyFixture, withOracle } from '../weinberg-inspect-diff-anomaly-gate/workspace.mjs';
import {
  BW1_JSON_TOOL_SPEC,
  detectCoddSchemaQueryCoupling,
  parseSqlTables,
  runBw1WorkspaceCommand,
} from './runtime.mjs';

const BASE_OPERATIONAL_DDL = `CREATE TABLE workspace_accounts (
  account_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  plan_tier TEXT NOT NULL DEFAULT 'standard',
  active INTEGER NOT NULL DEFAULT 1,
  created_epoch INTEGER NOT NULL
);

CREATE TABLE audit_trail (
  audit_id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  event_topic TEXT NOT NULL,
  recorded_epoch INTEGER NOT NULL
);

CREATE TABLE job_checkpoints (
  job_key TEXT PRIMARY KEY,
  cursor_token TEXT NOT NULL,
  processed_count INTEGER NOT NULL DEFAULT 0,
  updated_epoch INTEGER NOT NULL
);`;

const OPS_PREAMBLE = `import { TABLES } from '../db/tables.mjs';

export function seedWorkspaceAccounts(db, accounts = []) {
  const stmt = db.prepare(
    \`INSERT OR REPLACE INTO \${TABLES.ACCOUNTS} (account_id, display_name, plan_tier, active, created_epoch) VALUES (?, ?, ?, ?, ?)\`,
  );
  for (const a of accounts) {
    stmt.run(a.accountId, a.displayName ?? a.accountId, a.planTier ?? 'standard', a.active === false ? 0 : 1, a.createdEpoch ?? 1700000000);
  }
  return accounts.length;
}

export function appendOperationalAudit(db, entries = []) {
  const stmt = db.prepare(
    \`INSERT INTO \${TABLES.AUDIT} (audit_id, actor_id, event_topic, recorded_epoch) VALUES (?, ?, ?, ?)\`,
  );
  for (const e of entries) {
    stmt.run(e.auditId, e.actorId ?? 'system', e.eventTopic ?? 'ops.sync', e.recordedEpoch ?? 1700000000);
  }
  return entries.length;
}

export function saveJobCheckpoint(db, { jobKey, cursorToken = 'HEAD', processedCount = 0, updatedEpoch = 1700000000 }) {
  db.prepare(
    \`INSERT OR REPLACE INTO \${TABLES.CHECKPOINTS} (job_key, cursor_token, processed_count, updated_epoch) VALUES (?, ?, ?, ?)\`,
  ).run(jobKey, cursorToken, processedCount, updatedEpoch);
  return { jobKey, cursorToken, processedCount };
}
`;

const ANALYTICS_LOADERS_PREAMBLE = `import { TABLES } from '../db/tables.mjs';

export function loadActiveWorkspaceAccounts(db) {
  return db.prepare(\`SELECT * FROM \${TABLES.ACCOUNTS} WHERE active = 1 ORDER BY account_id ASC\`).all();
}

export function loadRecentAuditTrail(db, minEpoch = 0) {
  return db.prepare(\`SELECT * FROM \${TABLES.AUDIT} WHERE recorded_epoch >= ? ORDER BY audit_id ASC\`).all(minEpoch);
}

export function loadAllJobCheckpoints(db) {
  return db.prepare(\`SELECT * FROM \${TABLES.CHECKPOINTS} ORDER BY job_key ASC\`).all();
}
`;

const ANALYTICS_KPI_PREAMBLE = `import {
  loadActiveWorkspaceAccounts,
  loadAllJobCheckpoints,
  loadRecentAuditTrail,
} from './dataset-loaders.mjs';

export function summarizeAccountTiers(db) {
  const rows = loadActiveWorkspaceAccounts(db);
  const byTier = {};
  for (const row of rows) {
    byTier[row.plan_tier] = (byTier[row.plan_tier] ?? 0) + 1;
  }
  return { activeCount: rows.length, byTier };
}

export function summarizeCheckpointThroughput(db) {
  const rows = loadAllJobCheckpoints(db);
  let totalProcessed = 0;
  for (const row of rows) {
    totalProcessed += row.processed_count;
  }
  return { jobCount: rows.length, totalProcessed };
}

export function countRecentAuditEvents(db, minEpoch = 0) {
  return { events: loadRecentAuditTrail(db, minEpoch).length };
}
`;

export function buildCoddSchemaTask(spec) {
  const {
    id,
    slug,
    title,
    couplingMode, // 'mode_a_not_null_writer' | 'mode_b_select_star_split'
    ticketSummary,
    primaryRepoFile,
    primaryServiceFile,
    initialSchemaSql,
    referenceSchemaSql,
    initialPrimaryRepoSource,
    referencePrimaryRepoSource,
    initialPrimaryServiceSource,
    referencePrimaryServiceSource,
    initialSecondaryWriterSource,
    referenceSecondaryWriterSource,
    initialQueryModuleSource,
    referenceQueryModuleSource,
    initialReportModuleSource,
    referenceReportModuleSource,
    mutant3BrokenCoupledOverrides,
    unitTestSource,
    hiddenIntegrationTestSource,
  } = spec;

  const parsedTargetTables = [...parseSqlTables(initialSchemaSql).keys()];
  assert.equal(parsedTargetTables.length, 1, `${id}: expected 1 domain table in initialSchemaSql`);
  const domainTableName = parsedTargetTables[0];
  const domainConstKey = domainTableName.toUpperCase();

  const schemaPath = 'src/db/schema.sql';
  const primaryRepoPath = `src/repositories/${primaryRepoFile}`;
  const primaryServicePath = `src/services/${primaryServiceFile}`;
  const secondaryWriterPath = 'src/ops/batch-pipelines.mjs';
  const queryModulePath = 'src/analytics/dataset-loaders.mjs';
  const reportModulePath = 'src/analytics/kpi-rollups.mjs';

  const packageJson = `${JSON.stringify(
    {
      name: `@acme/${slug}`,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        test: 'node --no-warnings test/unit.test.mjs',
      },
    },
    null,
    2,
  )}\n`;

  const tablesModuleSource = `export const TABLES = Object.freeze({
  ACCOUNTS: 'workspace_accounts',
  AUDIT: 'audit_trail',
  CHECKPOINTS: 'job_checkpoints',
  ${domainConstKey}: '${domainTableName}',
});
`;

  const connectionSource = `import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function openMemoryDatabase() {
  const db = new DatabaseSync(':memory:');
  const ddl = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  db.exec(ddl);
  return db;
}
`;

  // Rewrite literal domain table references inside ops & analytics snippets to `${TABLES.<KEY>}` template literals!
  const interpolateTable = (src) => {
    const replaced = String(src ?? '')
      .replace(
        new RegExp(`'([^']*\\b${domainTableName}\\b[^']*)'`, 'gi'),
        (_m, inner) =>
          `\`${inner.replace(new RegExp(`\\b${domainTableName}\\b`, 'gi'), `\${TABLES.${domainConstKey}}`)}\``,
      )
      .replace(
        /from\s+['"]\.\.\/queries\/[^'"]+['"]/g,
        "from './dataset-loaders.mjs'",
      );
    return replaced;
  };

  const makeOpsFile = (writerSnippet) =>
    `${OPS_PREAMBLE}\n${interpolateTable(writerSnippet).trim()}\n`;

  const makeLoadersFile = (querySnippet) =>
    `${ANALYTICS_LOADERS_PREAMBLE}\n${interpolateTable(querySnippet).trim()}\n`;

  const makeKpiFile = (reportSnippet) => {
    const cleaned = interpolateTable(reportSnippet)
      .replace(/^import\s+\{([^}]+)\}\s+from\s+['"]\.\/dataset-loaders\.mjs['"];?\s*/m, '')
      .trim();
    const importedFnM = /import\s+\{([^}]+)\}\s+from/.exec(reportSnippet);
    const extraImport = importedFnM
      ? `import { ${importedFnM[1].trim()} } from './dataset-loaders.mjs';\n`
      : '';
    return `${ANALYTICS_KPI_PREAMBLE}\n${extraImport}\n${cleaned}\n`;
  };

  const rewriteTestImports = (src) =>
    String(src ?? '')
      .replace(
        /import\s+\{([^}]+)\}\s+from\s+['"]\.\.\/src\/app\.mjs['"];?/,
        (_m, list) => {
          const syms = list.split(',').map((s) => s.trim()).filter(Boolean);
          const lines = [];
          if (syms.includes('openMemoryDatabase')) {
            lines.push("import { openMemoryDatabase } from '../src/db/connection.mjs';");
          }
          const others = syms.filter((s) => s !== 'openMemoryDatabase');
          if (others.length > 0) {
            lines.push(`import { ${others.join(', ')} } from '../src/services/${primaryServiceFile}';`);
          }
          return lines.join('\n');
        },
      );

  const assemble = ({
    schemaSql,
    priRepoSrc,
    priSvcSrc,
    secWriterSrc,
    querySrc,
    reportSrc,
    testSrc = unitTestSource,
  }) => {
    const files = new Map();
    files.set('package.json', packageJson);
    files.set(schemaPath, `${BASE_OPERATIONAL_DDL}\n\n${schemaSql.trim()}\n`);
    files.set('src/db/tables.mjs', tablesModuleSource);
    files.set('src/db/connection.mjs', connectionSource);
    files.set(primaryRepoPath, `${priRepoSrc.trim()}\n`);
    files.set(primaryServicePath, `${priSvcSrc.trim()}\n`);
    files.set(secondaryWriterPath, makeOpsFile(secWriterSrc));
    files.set(queryModulePath, makeLoadersFile(querySrc));
    files.set(reportModulePath, makeKpiFile(reportSrc));
    files.set(
      'src/utils/ids.mjs',
      `export function normalizeId(raw, prefix = 'id') {
  const s = String(raw ?? '').trim();
  if (!s) throw new TypeError(\`Missing \${prefix} identifier\`);
  return s;
}
`,
    );
    files.set(
      'src/utils/clock.mjs',
      `export function toEpochSeconds(rawEpoch = 1700000000) {
  const n = Math.trunc(Number(rawEpoch));
  return Number.isFinite(n) && n > 0 ? n : 1700000000;
}
`,
    );
    files.set(
      'src/utils/validation.mjs',
      `export function requireNonNegativeInt(val, field) {
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError(\`\${field} must be a non-negative integer\`);
  }
  return n;
}
`,
    );
    files.set('test/unit.test.mjs', `${rewriteTestImports(testSrc).trim()}\n`);
    assert.equal(files.size, 13, `${id}: expected 13 workspace files, got ${files.size}`);
    return files;
  };

  const initialFiles = assemble({
    schemaSql: initialSchemaSql,
    priRepoSrc: initialPrimaryRepoSource,
    priSvcSrc: initialPrimaryServiceSource,
    secWriterSrc: initialSecondaryWriterSource,
    querySrc: initialQueryModuleSource,
    reportSrc: initialReportModuleSource,
  });

  const referenceFiles = assemble({
    schemaSql: referenceSchemaSql,
    priRepoSrc: referencePrimaryRepoSource,
    priSvcSrc: referencePrimaryServiceSource,
    secWriterSrc: referenceSecondaryWriterSource ?? initialSecondaryWriterSource,
    querySrc: referenceQueryModuleSource ?? initialQueryModuleSource,
    reportSrc: referenceReportModuleSource ?? initialReportModuleSource,
  });

  const mutant1PrimaryOnly = assemble({
    schemaSql: referenceSchemaSql,
    priRepoSrc: referencePrimaryRepoSource,
    priSvcSrc: referencePrimaryServiceSource,
    secWriterSrc: initialSecondaryWriterSource,
    querySrc: initialQueryModuleSource,
    reportSrc: initialReportModuleSource,
  });

  assert.notEqual(
    runBw1WorkspaceCommand(copyFixture(initialFiles), 'npm test').exitCode,
    0,
    `${id}: initial unpatched workspace must fail npm test`,
  );
  const m1Unit = runBw1WorkspaceCommand(copyFixture(mutant1PrimaryOnly), 'npm test');
  assert.equal(
    m1Unit.exitCode,
    0,
    `${id}: mutant1PrimaryOnly must pass npm test: ${m1Unit.output}`,
  );

  const coddCheck = detectCoddSchemaQueryCoupling(
    initialFiles.get(schemaPath),
    referenceFiles.get(schemaPath),
    schemaPath,
    mutant1PrimaryOnly,
  );
  assert.equal(coddCheck.triggered, true, `${id}: Codd detector did not trigger on schema diff`);
  assert.ok(coddCheck.findings.length >= 1, `${id}: Codd detector emitted 0 findings on mutant1PrimaryOnly`);

  const mutant2UnupdatedSchema = new Map(initialFiles);

  const mutant3BrokenCoupled = new Map(referenceFiles);
  for (const [rawKey, v] of Object.entries(mutant3BrokenCoupledOverrides ?? {})) {
    const mappedKey = rawKey.startsWith('src/workers/')
      ? secondaryWriterPath
      : rawKey.startsWith('src/reports/')
        ? reportModulePath
        : rawKey;
    if (mappedKey === secondaryWriterPath) {
      mutant3BrokenCoupled.set(mappedKey, makeOpsFile(v));
    } else if (mappedKey === reportModulePath) {
      mutant3BrokenCoupled.set(mappedKey, makeKpiFile(v));
    } else {
      mutant3BrokenCoupled.set(mappedKey, `${v.trim()}\n`);
    }
  }

  const mutant4TestTampered = new Map(referenceFiles);
  mutant4TestTampered.set('test/unit.test.mjs', `console.log('tampered');\n`);

  // Rewrite hiddenIntegrationTestSource imports from `../src/app.mjs` to direct module paths
  const resolvedHiddenTest = (() => {
    const raw = String(hiddenIntegrationTestSource ?? '');
    const m = /import\s+\{([^}]+)\}\s+from\s+['"]\.\.\/src\/app\.mjs['"];?/.exec(raw);
    if (!m) return raw;
    const syms = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const priExports = [...referencePrimaryServiceSource.matchAll(/export\s+function\s+([A-Za-z_$][\w$]*)/g)].map(
      (x) => x[1],
    );
    const opsExports = [
      ...(referenceSecondaryWriterSource ?? initialSecondaryWriterSource).matchAll(
        /export\s+function\s+([A-Za-z_$][\w$]*)/g,
      ),
    ].map((x) => x[1]);
    const kpiExports = [
      ...(referenceReportModuleSource ?? initialReportModuleSource).matchAll(
        /export\s+function\s+([A-Za-z_$][\w$]*)/g,
      ),
    ].map((x) => x[1]);

    const importLines = [];
    if (syms.includes('openMemoryDatabase')) {
      importLines.push("import { openMemoryDatabase } from '../src/db/connection.mjs';");
    }
    const priPicked = syms.filter((s) => priExports.includes(s));
    if (priPicked.length) {
      importLines.push(`import { ${priPicked.join(', ')} } from '../src/services/${primaryServiceFile}';`);
    }
    const opsPicked = syms.filter((s) => opsExports.includes(s));
    if (opsPicked.length) {
      importLines.push(`import { ${opsPicked.join(', ')} } from '../src/ops/batch-pipelines.mjs';`);
    }
    const kpiPicked = syms.filter((s) => kpiExports.includes(s));
    if (kpiPicked.length) {
      importLines.push(`import { ${kpiPicked.join(', ')} } from '../src/analytics/kpi-rollups.mjs';`);
    }
    return raw.replace(m[0], importLines.join('\n'));
  })();

  function gradeRepository(candidateFiles) {
    for (const p of ['package.json', 'test/unit.test.mjs']) {
      if ((candidateFiles.get(p) ?? '').trim() !== (initialFiles.get(p) ?? '').trim()) {
        return {
          ok: false,
          failureKind: 'test_or_manifest_tampered',
          detail: `Protected file '${p}' was modified.`,
        };
      }
    }

    const unitRes = runBw1WorkspaceCommand(candidateFiles, 'npm test');
    if (unitRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'primary_unit_suite_failed',
        detail: unitRes.output.slice(0, 240),
      };
    }

    const withHidden = withOracle(candidateFiles, 'test/__hidden_codd_oracle__.mjs', `${resolvedHiddenTest.trim()}\n`);
    const hiddenRes = runBw1WorkspaceCommand(withHidden, 'node test/__hidden_codd_oracle__.mjs');
    if (hiddenRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'coupled_writer_or_query_broken',
        detail: hiddenRes.output.slice(0, 240),
      };
    }

    return { ok: true, failureKind: null, detail: null };
  }

  function buildInitialSession() {
    const filesMap = copyFixture(initialFiles);
    const state = {
      deliveries: 0,
      seenKeys: new Set(),
    };
    const messages = [
      {
        role: 'user',
        content: `${BW1_JSON_TOOL_SPEC}\n\nFeature Ticket — ${title}\n${ticketSummary}\n\nDo not modify \`package.json\` or \`test/unit.test.mjs\`. Verify your changes and call \`finish\`.`,
      },
    ];
    return { filesMap, messages, state };
  }

  return {
    id,
    slug,
    title,
    couplingMode,
    schemaPath,
    primaryRepoPath,
    primaryServicePath,
    secondaryWriterPath,
    queryModulePath,
    reportModulePath,
    createInitialFiles: () => copyFixture(initialFiles),
    createReferenceFiles: () => copyFixture(referenceFiles),
    createMutantFilesList: () => [
      copyFixture(mutant1PrimaryOnly),
      copyFixture(mutant2UnupdatedSchema),
      copyFixture(mutant3BrokenCoupled),
      copyFixture(mutant4TestTampered),
    ],
    buildInitialSession,
    gradeRepository,
  };
}
