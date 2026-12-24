import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { crc32, inflateRawSync } from 'node:zlib';
import { buildSummaryData, createProofBundle } from '../scripts/ab.mjs';
import {
  metricsFromJsonl,
  parseV2RecordsJsonl,
  reconcileRunMetrics,
  summarizeV2Records,
} from '../src/run-metrics.mjs';
import {
  computeArmSummary,
  escapeHtml,
  extractTurnTimeline,
  generateAbHtmlReport,
  loadAbRunData,
  safeJsonForScript,
} from '../scripts/visualize-ab.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';

const AB_SCRIPT = fileURLToPath(new URL('../scripts/ab.mjs', import.meta.url));
const VIS_SCRIPT = fileURLToPath(new URL('../scripts/visualize-ab.mjs', import.meta.url));

function makeSampleEventsJsonl({ profiled = true } = {}) {
  if (!profiled) {
    return [
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'c1', name: 'edit', arguments: { path: 'src/queue.mjs' } }],
          usage: { input: 900, output: 140, cacheRead: 200, cost: { total: 0.004 } },
        },
      }),
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'toolResult',
          toolCallId: 'c1',
          toolName: 'edit',
          isError: false,
          content: [{ type: 'text', text: 'Updated src/queue.mjs' }],
          details: {},
        },
      }),
      JSON.stringify({ type: 'turn_end' }),
    ].join('\n');
  }

  return [
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'custom',
        customType: 'modulator-env-facts',
        content: '[env-fact-sheet] Node v24 · npm test · target: src/queue.mjs',
      },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'p1', name: 'edit', arguments: { path: 'src/queue.mjs' } },
          { type: 'toolCall', id: 'p2', name: 'read', arguments: { path: 'spec.md' } },
        ],
        usage: { input: 1200, output: 180, cacheRead: 400, cost: { total: 0.0052 } },
      },
    }),
    // Short-circuited tool_call block (structured_junior_protocol)
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolCallId: 'p1',
        toolName: 'edit',
        isError: true,
        content: [{ type: 'text', text: '[junior-protocol pre-edit matrix] Submit a matrix via modulator_artifact first.' }],
        details: {},
      },
    }),
    // Reactive nudge with adversarial XSS payload inside appended note text
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolCallId: 'p2',
        toolName: 'read',
        isError: false,
        content: [
          { type: 'text', text: '# Spec contents' },
          { type: 'text', text: '[fix_edit_anchor] Anchor hint with </script><script>alert("xss")</script> tag' },
          { type: 'text', text: '[recover_partial_write] Check closing brace in src/queue.mjs' },
        ],
        details: {
          modulator: [
            { ruleId: 'fix_edit_anchor', primitive: 'edit_ergonomics', action: 'nudge' },
            { ruleId: 'recover_partial_write', primitive: 'partial_write_recovery', action: 'nudge' },
          ],
        },
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'p3', name: 'modulator_complete_build', arguments: { summary: 'Done' } },
        ],
        usage: { input: 600, output: 90, cacheRead: 300, cost: { total: 0.0021 } },
      },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolCallId: 'p3',
        toolName: 'modulator_complete_build',
        isError: true,
        content: [{ type: 'text', text: '[keep_best_green_checkpoint] Regression detected after last green run.' }],
        details: {
          ok: false,
          modulator: [
            { ruleId: 'keep_best_green_checkpoint', primitive: 'green_checkpoint_guard', action: 'refuse_completion' },
          ],
        },
      },
    }),
    JSON.stringify({
      type: 'entry_appended',
      entry: {
        type: 'custom_message',
        customType: 'modulator-settle',
        content: '[modulator] Call modulator_complete_build after fixing.',
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
  ].join('\n');
}

function createFixtureAbDir() {
  const dir = mkdtempSync(join(tmpdir(), 'pi-mod-vis-'));
  const taskName = 'event-queue-ledger';
  const reqs = ['REQ-1', 'REQ-2', 'REQ-3', 'REQ-4', 'REQ-5', 'REQ-6'];

  const makeChecks = passCount => reqs.map((req, idx) => ({
    id: `${req.toLowerCase()}-behavior`,
    req,
    ok: idx < passCount,
    detail: idx < passCount
      ? `Verified ${req} invariant`
      : `Failed ${req}: got <img src=x onerror=alert(1)> instead of expected`,
  }));

  const runs = [
    {
      folder: 'vanilla-1',
      result: {
        task: taskName,
        role: 'build',
        arm: 'vanilla',
        repeat: 1,
        model: 'deepseek/deepseek-flash',
        profile: null,
        pass: false,
        gradedBy: 'check',
        wallMs: 42_000,
        turns: 11,
        singleCallTurns: 7,
        toolCalls: 14,
        errors: 2,
        inputTokens: 9000,
        outputTokens: 1400,
        cacheReadTokens: 2000,
        cacheWriteTokens: 0,
        costUsd: 0.0412,
        acted: {},
        wouldHaveFired: {},
        checksPassed: 3,
        checksTotal: 6,
        checks: makeChecks(3),
      },
      events: makeSampleEventsJsonl({ profiled: false }),
      patch: [
        'diff --git a/src/queue.mjs b/src/queue.mjs',
        '--- a/src/queue.mjs',
        '+++ b/src/queue.mjs',
        '@@ -1,2 +1,3 @@',
        ' export function enqueue() {',
        '-  return null;',
        '+  return "</script><script>alert(1)</script>";',
        ' }',
      ].join('\n'),
      checkLog: 'FAIL REQ-4: expected STALE_LEASE, saw <script>bad()</script>\n3/6 passed\n',
    },
    {
      folder: 'profiled-1',
      result: {
        task: taskName,
        role: 'build',
        arm: 'profiled',
        repeat: 1,
        model: 'deepseek/deepseek-flash',
        profile: 'deepseek-official-v2',
        pass: true,
        gradedBy: 'check',
        wallMs: 28_000,
        turns: 6,
        singleCallTurns: 1,
        toolCalls: 12,
        errors: 0,
        inputTokens: 7500,
        outputTokens: 1100,
        cacheReadTokens: 4500,
        cacheWriteTokens: 300,
        costUsd: 0.0295,
        acted: {
          env_fact_sheet: 1,
          structured_junior_protocol: 1,
          fix_edit_anchor: 1,
          recover_partial_write: 1,
          keep_best_green_checkpoint: 1,
          before_settle_contract: 1,
        },
        wouldHaveFired: {},
        buildCompleted: true,
        checksPassed: 6,
        checksTotal: 6,
        checks: makeChecks(6),
      },
      events: makeSampleEventsJsonl({ profiled: true }),
      patch: [
        'diff --git a/src/queue.mjs b/src/queue.mjs',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/queue.mjs',
        '@@ -0,0 +1,4 @@',
        '+export function ensureQueueSchema(db) {',
        '+  db.exec("BEGIN IMMEDIATE; COMMIT;");',
        '+}',
      ].join('\n'),
      checkLog: 'PASS REQ-1..REQ-6\n6/6 passed\n',
    },
  ];

  for (const r of runs) {
    const runDir = join(dir, taskName, r.folder);
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, 'result.json'), JSON.stringify(r.result, null, 2));
    writeFileSync(
      join(runDir, 'check-report.json'),
      JSON.stringify({ passed: r.result.checksPassed, total: r.result.checksTotal, checks: r.result.checks }, null, 2),
    );
    writeFileSync(join(runDir, 'events.jsonl'), r.events);
    writeFileSync(join(runDir, 'candidate.patch'), r.patch);
    writeFileSync(join(runDir, 'check.log'), r.checkLog);
  }

  // Plant a work/ directory and a secret .env inside vanilla-1 to verify bundle excludes them!
  const fakeWork = join(dir, taskName, 'vanilla-1', 'work');
  mkdirSync(fakeWork, { recursive: true });
  writeFileSync(join(fakeWork, 'index.mjs'), 'console.log("should never be bundled");\n');
  writeFileSync(join(fakeWork, '.env'), 'DEEPSEEK_API_KEY=sk-secret-must-not-leak\n');
  writeFileSync(join(dir, taskName, 'vanilla-1', '.env'), 'SECRET_TOKEN=must-not-leak\n');

  return dir;
}

test('visualize-ab: extractTurnTimeline captures exact interventions, injected bytes, blocks, refusals, and shadow=0 bytes', () => {
  const tl = extractTurnTimeline(makeSampleEventsJsonl({ profiled: true }));
  assert.equal(tl.turns.length, 2);
  assert.equal(tl.totalInterventions, 6);
  assert.equal(tl.totalShadowInterventions, 0);
  assert.ok(tl.totalInjectedBytes > 200);

  const turn1Rules = tl.turns[0].interventions.map(i => i.ruleId);
  assert.deepEqual(turn1Rules, [
    'env_fact_sheet',
    'structured_junior_protocol',
    'fix_edit_anchor',
    'recover_partial_write',
  ]);
  const turn2Rules = tl.turns[1].interventions.map(i => i.ruleId);
  assert.deepEqual(turn2Rules, [
    'keep_best_green_checkpoint',
    'before_settle_contract',
  ]);

  // Verify exact byte calculation matches UTF-8 length of injected texts
  const sumBytes = tl.turns.flatMap(t => t.interventions).reduce((acc, i) => acc + i.bytes, 0);
  assert.equal(sumBytes, tl.totalInjectedBytes);
  assert.equal(tl.turns[0].interventions[2].bytes, Buffer.byteLength(tl.turns[0].interventions[2].text, 'utf8'));

  // Shadow events inject 0 bytes
  const shadowTl = extractTurnTimeline(JSON.stringify({
    type: 'message_end',
    message: {
      role: 'toolResult',
      toolName: 'edit',
      isError: false,
      content: [{ type: 'text', text: 'ok' }],
      details: {
        modulator: [{ ruleId: 'fix_edit_anchor', action: 'would_have_fired' }],
      },
    },
  }));
  assert.equal(shadowTl.totalInterventions, 0);
  assert.equal(shadowTl.totalShadowInterventions, 1);
  assert.equal(shadowTl.totalInjectedBytes, 0);

  // Exact byte-for-byte reconciliation between extractTurnTimeline and metricsFromJsonl,
  // including start vs mid-session bytes and artifact records separated from interventions!
  const withArtifactJsonl = [
    makeSampleEventsJsonl({ profiled: true }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_artifact',
        isError: false,
        content: [{ type: 'text', text: 'Recorded matrix artifact at /tmp/matrix.json' }],
        details: {
          ok: true,
          modulator: [
            { ruleId: 'modulator_artifact', primitive: 'junior_protocol_gate', action: 'artifact_recorded', kind: 'matrix' },
          ],
        },
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
  ].join('\n');

  const tlArt = extractTurnTimeline(withArtifactJsonl);
  const mArt = metricsFromJsonl(withArtifactJsonl);
  assert.equal(tlArt.totalInjectedBytes, mArt.injectedBytes);
  assert.equal(tlArt.startInjectedBytes, mArt.startInjectedBytes);
  assert.equal(tlArt.midSessionInjectedBytes, mArt.midSessionInjectedBytes);
  assert.equal(tlArt.startInjectedBytes + tlArt.midSessionInjectedBytes, tlArt.totalInjectedBytes);
  assert.equal(tlArt.totalInterventions, 6);
  assert.equal(tlArt.totalInterventions, mArt.interventionCount);
  assert.equal(tlArt.totalArtifactRecords, 1);
  assert.equal(tlArt.totalArtifactRecords, mArt.artifactRecordCount);
  assert.ok(tlArt.startInjectedBytes > 0);
  assert.ok(tlArt.midSessionInjectedBytes > 0);
});

test('visualize-ab: generates self-contained HTML with zero external URLs, strict escaping, KPIs, REQ matrix, and timeline', () => {
  const outDir = createFixtureAbDir();
  try {
    const htmlPath = join(outDir, 'custom-report.html');
    const { html, data } = generateAbHtmlReport(outDir, htmlPath);
    assert.equal(existsSync(htmlPath), true);
    assert.equal(data.runs.length, 2);

    // Zero external JS/CSS/CDN links or http(s) URLs in generated report
    assert.ok(!/https?:\/\//i.test(html), 'Report must contain zero external http/https URLs');
    assert.ok(!/<link\b/i.test(html), 'Report must contain zero external <link> tags');
    assert.ok(!/<script[^>]+src=/i.test(html), 'Report must contain zero external <script src=...> tags');

    // Strict XSS / HTML escaping checks
    assert.ok(!html.includes('</script><script>alert'), 'Raw </script><script> must never appear unescaped');
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'), 'Raw <img> payload must be HTML-escaped');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'Escaped detail text should be present');
    assert.equal(escapeHtml('<script>"&\'"</script>'), '&lt;script&gt;&quot;&amp;&#39;&quot;&lt;/script&gt;');
    assert.ok(!safeJsonForScript({ s: '</script>' }).includes('</script>'));

    // Embedded JSON parses cleanly back to exact run data
    const jsonMatch = /<script id="ab-report-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(jsonMatch, 'Embedded ab-report-data script block missing');
    const embedded = JSON.parse(jsonMatch[1]);
    assert.equal(embedded.runs.length, 2);

    // Inline browser JS compiles with zero syntax errors
    const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
      .filter(m => !m[0].includes('application/json'));
    assert.equal(inlineScripts.length, 1);
    assert.doesNotThrow(() => new vm.Script(inlineScripts[0][1]));

    // Executive summary KPIs present
    assert.ok(html.includes('Pass Rate'));
    assert.ok(html.includes('Avg Check Score'));
    assert.ok(html.includes('Median Wall Time'));
    assert.ok(html.includes('Median Turns'));
    assert.ok(html.includes('Single-Call Turns'));
    assert.ok(html.includes('Median Cost'));
    assert.ok(html.includes('Interventions Acted'));
    assert.ok(html.includes('6/6'));
    assert.ok(html.includes('3/6'));

    // Per-Requirement Check Matrix (REQ-1..REQ-6)
    for (let i = 1; i <= 6; i += 1) {
      assert.ok(html.includes(`REQ-${i}`), `Missing REQ-${i} in check matrix`);
    }

    // Intervention badges & timeline entries present in SSR inspector
    for (const rule of [
      'env_fact_sheet',
      'structured_junior_protocol',
      'fix_edit_anchor',
      'recover_partial_write',
      'keep_best_green_checkpoint',
      'before_settle_contract',
    ]) {
      assert.ok(html.includes(rule), `Missing intervention badge ${rule}`);
    }
    assert.ok(html.includes('B injected'), 'Missing injected byte count badge');
    assert.ok(html.includes('ensureQueueSchema'), 'Missing candidate.patch diff content');

    // CLI invocations via both `ab.mjs visualize` and `visualize-ab.mjs`
    const cliHtml1 = join(outDir, 'via-ab.html');
    const out1 = execFileSync('node', [AB_SCRIPT, 'visualize', outDir, '--out', cliHtml1], { encoding: 'utf8' });
    assert.ok(out1.includes(cliHtml1));
    assert.equal(existsSync(cliHtml1), true);

    const cliHtml2 = join(outDir, 'via-vis.html');
    const out2 = execFileSync('node', [VIS_SCRIPT, outDir, '--out', cliHtml2], { encoding: 'utf8' });
    assert.ok(out2.includes(cliHtml2));
    assert.equal(existsSync(cliHtml2), true);

    // loadAbRunData sanity
    const loaded = loadAbRunData(outDir);
    assert.equal(loaded.summary.length, 2);
    assert.equal(loaded.summary[0].arm, 'vanilla');
    assert.equal(loaded.summary[1].arm, 'profiled');
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('ab.mjs bundle: writes summary.json + report.html and creates clean portable .zip (both system zip & pure-Node fallback) excluding work/ & .env files', () => {
  const outDir = createFixtureAbDir();
  try {
    const cliZip = join(outDir, 'cli-proof.zip');
    const out = execFileSync('node', [AB_SCRIPT, 'bundle', outDir, '--out', cliZip], { encoding: 'utf8' });
    assert.ok(out.includes(cliZip));
    assert.equal(existsSync(join(outDir, 'summary.json')), true);
    assert.equal(existsSync(join(outDir, 'report.html')), true);
    assert.equal(existsSync(cliZip), true);

    // Verify summary.json is valid, excludes the fixture .env value, and reconciles non-zero injectedBytes with timeline!
    const summaryText = readFileSync(join(outDir, 'summary.json'), 'utf8');
    const summaryObj = JSON.parse(summaryText);
    const loadedVis = loadAbRunData(outDir);
    assert.equal(summaryObj.totalRuns, 2);
    assert.equal(summaryObj.arms.length, 2);
    assert.ok(!summaryText.includes('sk-secret-must-not-leak'));
    assert.ok(summaryObj.metricsDefinition);
    const profArmSummary = summaryObj.arms.find(a => a.arm === 'profiled');
    const profArmVis = loadedVis.summary.find(a => a.arm === 'profiled');
    assert.ok(profArmSummary.totalInjectedBytes > 0, 'summary.json must not report 0 injected bytes when timeline recorded injections');
    assert.equal(profArmSummary.totalInjectedBytes, profArmVis.totalInjectedBytes);
    assert.equal(profArmSummary.totalStartInjectedBytes, profArmVis.totalStartInjectedBytes);
    assert.equal(profArmSummary.totalMidSessionInjectedBytes, profArmVis.totalMidSessionInjectedBytes);
    assert.equal(profArmSummary.cacheHitShare, profArmVis.cacheHitShare);

    // Also test pure-Node ZIP builder directly
    const nodeZip = join(outDir, 'node-proof.zip');
    const nodeBundle = createProofBundle(outDir, nodeZip, { preferNode: true });
    assert.equal(nodeBundle.engine, 'node-zip');
    assert.equal(existsSync(nodeZip), true);

    function verifyAndListZip(zipPath) {
      const buf = readFileSync(zipPath);
      let eocdOffset = -1;
      for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
          eocdOffset = i;
          break;
        }
      }
      assert.ok(eocdOffset >= 0, `Missing ZIP EOCD record in ${zipPath}`);
      const totalEntries = buf.readUInt16LE(eocdOffset + 10);
      const cdOffset = buf.readUInt32LE(eocdOffset + 16);
      const names = [];
      let cursor = cdOffset;
      for (let i = 0; i < totalEntries; i += 1) {
        assert.equal(buf.readUInt32LE(cursor), 0x02014b50, `Invalid central directory header in ${zipPath}`);
        const method = buf.readUInt16LE(cursor + 10);
        const expectedCrc = buf.readUInt32LE(cursor + 16);
        const compressedSize = buf.readUInt32LE(cursor + 20);
        const uncompressedSize = buf.readUInt32LE(cursor + 24);
        const nameLen = buf.readUInt16LE(cursor + 28);
        const extraLen = buf.readUInt16LE(cursor + 30);
        const commentLen = buf.readUInt16LE(cursor + 32);
        const localOffset = buf.readUInt32LE(cursor + 42);
        const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
        names.push(name);
        cursor += 46 + nameLen + extraLen + commentLen;

        assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, `Invalid local header for ${name} in ${zipPath}`);
        const localNameLen = buf.readUInt16LE(localOffset + 26);
        const localExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        const raw = buf.subarray(dataStart, dataStart + compressedSize);
        const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw) : null;
        assert.ok(data !== null, `Unsupported ZIP compression method ${method} for ${name}`);
        assert.equal(data.length, uncompressedSize, `Uncompressed size mismatch for ${name} in ${zipPath}`);
        assert.equal(crc32(data) >>> 0, expectedCrc, `CRC32 mismatch for ${name} in ${zipPath}`);
      }
      return names;
    }

    // Verify BOTH zip archives pass integrity verification and have exact expected allowlisted entries
    for (const zipPath of [cliZip, nodeZip]) {
      const entries = verifyAndListZip(zipPath);
      if (process.platform !== 'win32') {
        const testOut = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
        assert.ok(testOut.includes('No errors detected'), `unzip -t failed for ${zipPath}`);
        const listOut = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' });
        assert.deepEqual(listOut.trim().split('\n').filter(Boolean), entries);
      }

      assert.ok(entries.includes('summary.json'));
      assert.ok(entries.includes('report.html'));
      for (const arm of ['vanilla-1', 'profiled-1']) {
        for (const f of ['result.json', 'check-report.json', 'check.log', 'candidate.patch', 'events.jsonl']) {
          assert.ok(
            entries.includes(`event-queue-ledger/${arm}/${f}`),
            `Missing ${arm}/${f} in ${zipPath}`,
          );
        }
      }

      // Strictly excluded: work/ and any .env secrets
      assert.ok(!entries.some(e => e.includes('/work/')), `work/ leaked into ${zipPath}`);
      assert.ok(!entries.some(e => e.endsWith('.env')), `.env leaked into ${zipPath}`);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('visualize-ab: preserves timeouts, stage timings, cache hit share and legacy artifacts across reports', () => {
  const outDir = createFixtureAbDir();
  try {
    // Augment vanilla-1 with a budget timeout and profiled-1 with multi-stage phases & artifact records
    const vanillaResultPath = join(outDir, 'event-queue-ledger', 'vanilla-1', 'result.json');
    const vanillaResult = JSON.parse(readFileSync(vanillaResultPath, 'utf8'));
    vanillaResult.budgetMs = 2_700_000;
    vanillaResult.wallMs = 2_700_067;
    vanillaResult.timedOut = true;
    vanillaResult.pass = true; // stale pass from an older runner
    vanillaResult.infraErrorMessage = 'sensitive transport detail';
    vanillaResult.cutoffStage = 'build';
    vanillaResult.cutoffReason = 'timeout';
    vanillaResult.exitReason = 'timeout';
    vanillaResult.phases = {
      build: { wallMs: 2_700_067, turns: 11, costUsd: 0.0412, timedOut: true, exitReason: 'timeout', skipped: false },
      review: { wallMs: 0, turns: 0, costUsd: 0, timedOut: false, exitReason: 'skipped', skipped: true, skippedReason: 'budget_exhausted' },
    };
    vanillaResult.phases.build.lastErrorMessage = 'sensitive transport detail';
    writeFileSync(vanillaResultPath, JSON.stringify(vanillaResult, null, 2));

    const profiledResultPath = join(outDir, 'event-queue-ledger', 'profiled-1', 'result.json');
    const profiledResult = JSON.parse(readFileSync(profiledResultPath, 'utf8'));
    profiledResult.injectedBytes = 99999;
    profiledResult.acted.before_settle_contract = 2;
    delete profiledResult.acted.env_fact_sheet;
    profiledResult.acted.modulator_artifact = 6; // Simulate legacy v0.1 lumped artifact count
    profiledResult.phases = {
      build: { wallMs: 18_000, turns: 4, costUsd: 0.02, timedOut: false, exitReason: 'completed', skipped: false },
      review: { wallMs: 4_000, turns: 1, costUsd: 0.004, timedOut: false, exitReason: 'completed', skipped: false },
      repair: { wallMs: 6_000, turns: 1, costUsd: 0.0055, timedOut: false, exitReason: 'completed', skipped: false },
    };
    writeFileSync(profiledResultPath, JSON.stringify(profiledResult, null, 2));

    const { html, data } = generateAbHtmlReport(outDir, join(outDir, 'rich-report.html'));
    const summary = buildSummaryData(outDir);

    // Reconciliation check between loadAbRunData and buildSummaryData
    const vSum = summary.arms.find(a => a.arm === 'vanilla');
    const pSum = summary.arms.find(a => a.arm === 'profiled');
    const vVis = data.summary.find(a => a.arm === 'vanilla');
    const pVis = data.summary.find(a => a.arm === 'profiled');

    assert.equal(vSum.timedOutCount, 1);
    assert.equal(vVis.timedOutCount, 1);
    assert.equal(pSum.totalArtifactRecordCount, 6);
    assert.equal(pVis.totalArtifactRecordCount, 6);
    assert.equal(pSum.totalActedCount, 6);
    assert.equal(pVis.totalActedCount, 6);
    assert.equal(pSum.totalInjectedBytes, pVis.totalInjectedBytes);
    assert.ok(pSum.totalInjectedBytes > 200);

    const vanilla = data.runs.find(r => r.arm === 'vanilla');
    assert.equal(vanilla.pass, false);
    assert.equal(vSum.passedCount, 0);
    assert.ok(!JSON.stringify(summary).includes('sensitive transport detail'));
    assert.equal(vanilla.cutoffStage, 'build');
    assert.equal(vanilla.phases.review.skippedReason, 'budget_exhausted');
    assert.equal(vanilla.budgetMs, 2_700_000);
    assert.equal(vanilla.phases.build.timedOut, true);
    assert.equal(vVis.stageWallMs.review, undefined);
    assert.equal(pVis.stageWallMs.repair.medianWallMs, 6000);
    assert.equal(pVis.stageWallMs.review.totalWallMs, 4000);
    assert.equal(pVis.cacheHitShare, 0.3659);
    assert.equal(pSum.acted.before_settle_contract, 1);
    assert.equal(pSum.acted.env_fact_sheet, 1);
    assert.equal(pSum.totalInjectedBytes, data.runs.find(r => r.arm === 'profiled').timeline.totalInjectedBytes);
    assert.ok(!/https?:\/\//i.test(html));

    // Embedded inline JS compiles cleanly
    const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
      .filter(m => !m[0].includes('application/json'));
    assert.equal(inlineScripts.length, 1);
    assert.doesNotThrow(() => new vm.Script(inlineScripts[0][1]));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

// node --test --test-name-pattern='scored runs' test/visualize-ab.test.mjs
test('visualize-ab: scored runs include timeouts and exclude infrastructure failures in every summary', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-scores-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const attempts = [
    { arm: 'vanilla', pass: true, wallMs: 10, checksPassed: 2, costUsd: 0.5, injectedBytes: 12 },
    { arm: 'vanilla', timedOut: true, piExitCode: null, piSignal: 'SIGKILL', wallMs: 30, checksPassed: 1, costUsd: 1 },
    { arm: 'vanilla', infraError: true, wallMs: 999, checksPassed: 0, costUsd: 7 },
    { arm: 'profiled', infraError: true, wallMs: 100, checksPassed: 0 },
  ];
  for (const [index, run] of attempts.entries()) {
    const dir = join(root, 'task', run.arm + '-' + (index + 1));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ task: 'task', checksTotal: 2, ...run }));
  }
  const summary = buildSummaryData(root);
  const report = loadAbRunData(root);
  assert.equal(summary.totalRuns, 4);
  assert.equal(report.runs.length, 4);
  assert.equal(summary.table[0].passed, '1/2 (+1 infra)');
  assert.equal(summary.table[0].checks, '3/4');
  assert.deepEqual(summary.arms, report.summary);
  const [vanilla, profiled] = summary.arms;
  assert.equal(vanilla.timedOutCount, 1);
  assert.equal(vanilla.infraErrorCount, 1);
  assert.equal(vanilla.passRatePct, 50);
  assert.equal(vanilla.medianWallMs, 20);
  assert.equal(vanilla.attempts, 3);
  assert.equal(vanilla.totalCostUsd, 8.5);
  assert.equal(vanilla.totalWallMs, 1039);
  assert.equal(vanilla.medianCostUsd, 0.75);
  assert.equal(vanilla.totalInjectedBytes, 12);
  assert.equal(summary.runs.find(r => r.timedOut).piExitCode, null);
  assert.equal(report.runs.find(r => r.timedOut).piExitCode, null);
  assert.equal(profiled.runs, 0);
  assert.equal(profiled.passRatePct, null);
});

// node --test --test-name-pattern='native tool output' test/visualize-ab.test.mjs
test('run-metrics: native tool output stays separate from appended guidance and multi-block refusals', () => {
  const event = (toolName, texts, actions) => JSON.stringify({
    type: 'message_end',
    message: {
      role: 'toolResult', toolName, isError: toolName === 'modulator_complete_review',
      content: texts.map(text => ({ type: 'text', text })),
      details: { modulator: actions.map(action => ({ action, ruleId: action })) },
    },
  });
  const log = [
    event('read', ['file', 'more output'], ['widen_small_reads']),
    event('edit', ['ok', 'extra output', 'é'], ['normalize_overlapping_edits', 'nudge']),
    event('modulator_complete_review', ['review', 'refused'], ['refuse_completion']),
  ].join('\n');
  const timeline = extractTurnTimeline(log);
  const metrics = metricsFromJsonl(log);
  assert.deepEqual(timeline.turns[0].interventions.map(i => i.text), ['', '', 'é', 'review\n\nrefused']);
  assert.equal(metrics.injectedMessages, 2);
  assert.equal(metrics.injectedBytes, 17);
  assert.equal(timeline.totalInjectedBytes, 17);
});

test('run-metrics & visualize-ab: reconciles product study costs, survivorship and v2 records', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-vis-v2-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // 1. Unit check: v2 turn-tail custom message and v2 refused completion details
  const v2Events = [
    JSON.stringify({
      type: 'entry_appended',
      entry: { type: 'custom_message', customType: 'modulator-turn-tail', content: '[use-edit-tools] Prefer edit.' },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_complete_build',
        isError: true,
        content: [{ type: 'text', text: 'Inspect your diff before finishing.' }],
        details: { ok: false, refused: true, ruleIds: ['inspect-diff', 'green-checkpoint'] },
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
  ].join('\n');
  const m = metricsFromJsonl(v2Events);
  assert.equal(m.acted.turn_tail_message, 1);
  assert.equal(m.acted['inspect-diff'], 1);
  assert.equal(m.acted['green-checkpoint'], 1);
  assert.equal(m.midSessionMessages, 2);
  assert.equal(
    m.midSessionInjectedBytes,
    Buffer.byteLength('[use-edit-tools] Prefer edit.', 'utf8') + Buffer.byteLength('Inspect your diff before finishing.', 'utf8'),
  );

  // 2. Unit check: parseV2RecordsJsonl & summarizeV2Records deduplicate snapshots and separate active vs silent
  const recBase = {
    schema_version: SCHEMA_VERSIONS.RECORD,
    record_id: 'r1',
    session_id: 's1',
    phase: 'build-1',
    role: 'build',
    mode: 'active',
    opportunity: {
      event_type: 'tool_result', turn: 3, seq: 1, call_id: 'c1',
      model: 'deepseek/deepseek-flash', normalized_model: 'deepseek-flash',
      rule_id: 'use-edit-tools', pack_id: 'pathguided-universal', pack_layer: 'universal',
      pack_version: '2.0.0', pack_digest: 'sha256:' + 'b'.repeat(64), engine_version: '2.0.0', action_type: 'tell',
      obligation_armed: false, obligation_id: null,
    },
    decision: { status: 'selected', suppression_reason: null, superseded_by_rule_id: null, budget_slot_consumer_rule_id: null, combined_with_rule_ids: [] },
    delivery: { status: 'delivered', prompt_position: 'tool_result', proposed_bytes: 64, injected_bytes: 64, failure_reason: null, stored_artifact_path: null, input_rewrite: null },
    response: { status: 'within_window', turns_after_delivery: 1, cleared_finish_gate: false, detail: null },
    cost: { direct: { injected_bytes: 64, input_tokens: 50, output_tokens: 10, cache_read_tokens: 0, cache_write_tokens: 0, elapsed_ms: 50, spend_usd: 0.0001 }, total: null },
    trace: { replayable: true, redacted: false, incomplete: false, incomplete_reasons: [], timestamp: '2026-12-23T00:00:00.000Z' },
  };
  const parsedRecs = parseV2RecordsJsonl([
    JSON.stringify({ ...recBase, response: { ...recBase.response, status: 'unknown' } }),
    JSON.stringify(recBase), // later snapshot supersedes earlier one
  ].join('\n'));
  assert.equal(parsedRecs.length, 1);
  assert.equal(parsedRecs[0].response.status, 'within_window');
  const v2Sum = summarizeV2Records(parsedRecs);
  assert.equal(v2Sum.delivered, 1);
  assert.equal(v2Sum.acted['use-edit-tools'], 1);
  assert.equal(v2Sum.midSessionInjectedBytes, 64);

  const reconciled = reconcileRunMetrics({ arm: 'p2-default-pack', pass: true, costUsd: 0.04 }, null, parsedRecs);
  assert.equal(reconciled.injectedBytes, 64);
  assert.equal(reconciled.v2Summary.delivered, 1);

  // 3. Full Step 5 Product-vs-Frontier HTML visualization + summary.json reconciliation
  const armRuns = [
    { arm: 'p0-stock', model: 'deepseek/deepseek-flash', pass: false, turns: 18, costUsd: 0.05 },
    { arm: 'p1-rules-only', model: 'deepseek/deepseek-flash', pass: true, turns: 12, costUsd: 0.055, noReview: true },
    { arm: 'p2-default-pack', model: 'deepseek/deepseek-flash', pass: true, turns: 10, costUsd: 0.06, hasV2Rec: true },
    { arm: 'p3-frontier', model: 'anthropic/claude-opus-4-6', pass: true, turns: 9, costUsd: 0.25 },
  ];
  for (const r of armRuns) {
    const dir = join(root, 'ts-holdout-01', `${r.arm}-1`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'result.json'), JSON.stringify({
      task: 'ts-holdout-01',
      role: 'build',
      arm: r.arm,
      engine: 'v2',
      stacks: r.arm === 'p1-rules-only' || r.arm === 'p2-default-pack' ? ['typescript-node'] : [],
      noReview: Boolean(r.noReview),
      repeat: 1,
      model: r.model,
      pass: r.pass,
      wallMs: 15_000,
      turns: r.turns,
      singleCallTurns: 2,
      toolCalls: 10,
      costUsd: r.costUsd,
      checksPassed: r.pass ? 2 : 1,
      checksTotal: 2,
      checks: [
        { id: 'c1', req: 'REQ-1', ok: true, detail: 'ok' },
        { id: 'c2', req: 'REQ-2', ok: r.pass, detail: r.pass ? 'ok' : 'fail' },
      ],
    }, null, 2));
    if (r.hasV2Rec) {
      const recDir = join(dir, 'v2-records');
      mkdirSync(recDir, { recursive: true });
      writeFileSync(join(recDir, 's1.jsonl'), `${JSON.stringify(recBase)}\n`);
    }
  }

  const reportPath = join(root, 'v2-report.html');
  const { html, data } = generateAbHtmlReport(root, reportPath);
  const summary = buildSummaryData(root);

  assert.equal(data.studyKind, 'product-vs-frontier');
  assert.deepEqual(data.summary.map(s => s.arm), ['p0-stock', 'p1-rules-only', 'p2-default-pack', 'p3-frontier']);
  assert.deepEqual(summary.arms, data.summary);
  assert.equal(data.summary.find(s => s.arm === 'p2-default-pack').v2Metrics.delivered, 1);
  assert.equal(data.summary.find(s => s.arm === 'p0-stock').cppUsd, null);
  assert.equal(data.summary.find(s => s.arm === 'p2-default-pack').cppUsd, 0.06);
  assert.equal(data.summary.find(s => s.arm === 'p3-frontier').cppUsd, 0.25);

  const reloaded = reconcileRunMetrics({ ...reconciled, upfrontGuidanceBytes: 11 }, m, parsedRecs);
  assert.equal(reloaded.injectedBytes, 75);
  assert.equal(reloaded.startInjectedBytes, 11);
  assert.equal(reloaded.midSessionInjectedBytes, 64);
  assert.equal(reconcileRunMetrics(reloaded, m, parsedRecs).injectedBytes, 75);

  assert.ok(!/https?:\/\//i.test(html));

  const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter(m => !m[0].includes('application/json'));
  assert.equal(inlineScripts.length, 1);
  assert.doesNotThrow(() => new vm.Script(inlineScripts[0][1]));
});

// node --test --test-name-pattern='study includes' test/visualize-ab.test.mjs
test('v2 study includes infrastructure failures and withholds CPP on incomplete spend', () => {
  const runs = [
    { arm: 'p0-stock', pass: true, costUsd: 1, turns: 5 },
    { arm: 'p0-stock', pass: false, costUsd: 2, turns: 16, infraError: true },
  ];
  const [arm] = computeArmSummary(runs);
  assert.equal(arm.passRatePct, 50);
  assert.equal(arm.runsReachingLate, 1);
  assert.equal(arm.cppUsd, 3);
  runs[1].costIncomplete = true;
  assert.equal(computeArmSummary(runs)[0].cppUsd, null);
});
