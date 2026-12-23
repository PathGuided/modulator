import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  RESPONSE_STATUSES,
  SUPPRESSION_REASONS,
  validateEvent,
  validateRecord,
} from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { computeScorecard } from '../src/eval/index.mjs';
import { importPg17ReportFile, replayTrace, verifyReplayDeterminism } from '../src/replay/index.mjs';
import {
  createReplayCapabilities,
  DEFAULT_PG17_REPORT_PATH,
  DEFAULT_UNIVERSAL_PACK_PATH,
  formatReplayReportMarkdown,
  formatReplayReportText,
  loadUniversalPack,
  parseCliArgs,
  runPg17Replay,
} from '../scripts/pg17-replay.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('../scripts/pg17-replay.mjs', import.meta.url));

describe('Real v2 PG17 Offline Replay (scripts/pg17-replay.mjs)', () => {
  it('replays docs/pg17-sysver/index.html twice through the real v2 engine with byte-for-byte determinism, schema validity, and exact scorecard consistency', () => {
    const first = runPg17Replay({ runs: 2 });
    const second = runPg17Replay({ runs: 2 });

    assert.equal(first.api_cost_usd, 0);
    assert.equal(first.offline_only, true);
    assert.equal(first.pack.pack_id, 'pathguided-universal');
    assert.equal(first.pack.version, '2.0.0');
    assert.equal(first.pack.rule_count, 19);
    assert.equal(first.runs.length, 2);

    // Byte-for-byte determinism across independent runPg17Replay() invocations
    const stripRecords = ({ all_records: _r, ...rest }) => rest;
    assert.deepEqual(stripRecords(first), stripRecords(second));
    assert.deepEqual(first.all_records, second.all_records);

    // Every single emitted record across both runs passes strict v2 schema validation & replay invariants
    assert.ok(first.all_records.length > 0);
    for (const rec of first.all_records) {
      const check = validateRecord(rec);
      assert.equal(check.ok, true, `Invalid record ${rec.record_id}: ${check.errors.join('; ')}`);
      assert.equal(rec.mode, 'replay');
      assert.equal(rec.delivery.injected_bytes, 0);
      assert.equal(rec.cost.direct.injected_bytes, 0);
      assert.ok(['proposed', 'not_attempted'].includes(rec.delivery.status));
      assert.equal(rec.trace.incomplete, true);
      assert.equal(rec.trace.redacted, false);
      assert.equal(rec.trace.replayable, false);
    }

    const byArm = Object.fromEntries(first.runs.map((r) => [r.arm, r]));
    assert.ok(byArm.vanilla, 'Expected vanilla run');
    assert.ok(byArm.profiled, 'Expected profiled run');

    // Explicit incomplete-trace markers for vanilla's turn-368 exit-143 cutoff
    const vanilla = byArm.vanilla;
    assert.equal(vanilla.determinism.deterministic, true);
    assert.equal(vanilla.determinism.runs_completed, 2);
    assert.match(vanilla.determinism.digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(vanilla.metadata.completed_turns, 367);
    assert.equal(vanilla.metadata.timeline_turns, 368);
    assert.equal(vanilla.metadata.excluded_trailing_turns, 1);
    assert.equal(vanilla.metadata.pi_exit_code, 143);
    assert.equal(vanilla.trace.incomplete, true);
    assert.equal(vanilla.trace.redacted, false);
    assert.equal(vanilla.trace.replayable, false);
    assert.ok(vanilla.trace.incomplete_reasons.includes('timeout'));
    assert.ok(vanilla.trace.incomplete_reasons.includes('unclosed_tool_call'));
    assert.ok(vanilla.trace.incomplete_reasons.includes('truncated_output'));
    assert.ok(vanilla.trace.incomplete_reasons.includes('missing_observations'));
    assert.equal(vanilla.trace.unclosed_tool_calls.length, 1);
    assert.equal(vanilla.trace.unclosed_tool_calls[0].turn, 368);
    assert.equal(vanilla.trace.unclosed_tool_calls[0].tool, 'bash');

    // Exact non-double-counted vanilla spend & tokens
    assert.equal(vanilla.scorecard.overall.cost.total.spend_usd, 1.817892);
    assert.equal(vanilla.scorecard.overall.cost.total.input_tokens, 1150854);
    assert.equal(vanilla.scorecard.overall.cost.total.output_tokens, 396369);
    assert.equal(vanilla.scorecard.overall.cost.total.cache_read_tokens, 166165504);
    assert.equal(vanilla.scorecard.overall.cost.total.elapsed_ms, 2700067);

    // Profiled run phases, completeness flags, and exact non-double-counted spend & tokens
    const profiled = byArm.profiled;
    assert.equal(profiled.determinism.deterministic, true);
    assert.match(profiled.determinism.digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(profiled.metadata.completed_turns, 527);
    assert.equal(profiled.metadata.excluded_trailing_turns, 0);
    assert.equal(profiled.metadata.pi_exit_code, 0);
    assert.equal(profiled.trace.incomplete, true);
    assert.equal(profiled.trace.redacted, false);
    assert.equal(profiled.trace.replayable, false);
    assert.equal(profiled.trace.unclosed_tool_calls.length, 0);
    assert.deepEqual(
      profiled.phases.map((p) => p.phase),
      ['build-1', 'review-1', 'repair-1'],
    );
    assert.equal(profiled.scorecard.overall.cost.total.spend_usd, 2.671992);
    assert.equal(profiled.scorecard.overall.cost.total.input_tokens, 1363154);
    assert.equal(profiled.scorecard.overall.cost.total.output_tokens, 813150);
    assert.equal(profiled.scorecard.overall.cost.total.cache_read_tokens, 214544256);
    assert.equal(profiled.scorecard.overall.cost.total.elapsed_ms, 4713256);

    // Scorecard internal consistency on both runs and combined scorecard
    for (const sc of [vanilla.scorecard, profiled.scorecard, first.combined_scorecard]) {
      const o = sc.overall;
      assert.equal(o.selected + o.suppressed, o.opportunities);
      assert.equal(o.delivery.delivered, 0);
      assert.equal(o.delivery.failed, 0);
      assert.equal(o.delivery.proposed, o.selected);
      assert.equal(o.delivery.not_attempted, o.suppressed);
      assert.equal(o.injected_bytes.total, 0);
      assert.equal(o.injected_bytes.start, 0);
      assert.equal(o.injected_bytes.mid_session, 0);

      const suppSum = SUPPRESSION_REASONS.reduce((sum, r) => sum + o.suppressions_by_reason[r], 0);
      assert.equal(suppSum, o.suppressed);

      const respSum = RESPONSE_STATUSES.reduce((sum, s) => sum + o.responses[s], 0);
      assert.equal(respSum, o.opportunities);

      const ruleOppSum = sc.rules.reduce((sum, r) => sum + r.opportunities, 0);
      assert.equal(ruleOppSum, o.opportunities);
    }

    assert.equal(
      first.combined_scorecard.overall.opportunities,
      vanilla.scorecard.overall.opportunities + profiled.scorecard.overall.opportunities,
    );
    assert.equal(first.combined_scorecard.overall.sessions_count, 2);

    // Formatters produce clean text and markdown without leaking host paths
    const txt = formatReplayReportText(first);
    const md = formatReplayReportMarkdown(first);
    assert.ok(txt.includes(vanilla.determinism.digest));
    assert.ok(txt.includes(profiled.determinism.digest));
    assert.ok(txt.includes('docs/pg17-sysver/index.html'));
    assert.ok(md.includes('# Pi Modulator v2 Offline Replay Summary'));
  });

  it('validates the historical events and replays them without calling fetch', () => {
    const imported = importPg17ReportFile(DEFAULT_PG17_REPORT_PATH);
    for (const run of imported.runs) {
      for (const ev of run.events) {
        assert.equal(validateEvent(ev).ok, true);
      }
    }

    const registry = createDefaultRegistry();
    const pack = loadUniversalPack(DEFAULT_UNIVERSAL_PACK_PATH, registry).pack;
    const capabilities = createReplayCapabilities();

    // Guard against any accidental fetch() call during offline replay
    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = () => {
      fetchCalled = true;
      throw new Error('Offline replay must never call fetch()');
    };

    try {
      const vanilla = imported.by_arm.vanilla;
      const det = verifyReplayDeterminism({
        events: vanilla.events,
        createEngine: () => createEngine({ packs: [pack], registry, capabilities, mode: 'replay' }),
        runs: 2,
      });
      assert.equal(fetchCalled, false);
      assert.equal(det.deterministic, true);
      const single = replayTrace({
        events: vanilla.events,
        engine: createEngine({ packs: [pack], registry, capabilities, mode: 'replay' }),
      });
      assert.equal(single.digest, det.digest);
      assert.equal(computeScorecard(single.records).overall.opportunities, det.result.records.length);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('executes scripts/pg17-replay.mjs twice as a CLI subprocess with identical JSON output and supports --jsonl transcripts', () => {
    const out1 = execFileSync(process.execPath, [SCRIPT_PATH, '--json'], { encoding: 'utf8' });
    const out2 = execFileSync(process.execPath, [SCRIPT_PATH, '--json'], { encoding: 'utf8' });
    assert.equal(out1, out2, 'Consecutive CLI --json outputs must be byte-for-byte identical');

    const parsed = JSON.parse(out1);
    assert.equal(parsed.api_cost_usd, 0);
    assert.equal(parsed.runs.length, 2);
    assert.ok(parsed.runs.every((r) => r.determinism.deterministic === true));

    // Exercise --jsonl <path> with a realistic multi-turn Pi JSONL fixture including an unclosed call
    const dir = mkdtempSync(join(tmpdir(), 'pg17-replay-jsonl-'));
    try {
      const jsonlPath = join(dir, 'events.jsonl');
      const lines = [
        JSON.stringify({
          type: 'message_end',
          timestamp: '2026-12-23T01:00:00.000Z',
          message: {
            role: 'custom',
            customType: 'modulator-env-facts',
            content: 'PostgreSQL 17 build workspace',
          },
        }),
        JSON.stringify({
          type: 'message_end',
          timestamp: '2026-12-23T01:00:02.000Z',
          message: {
            role: 'assistant',
            model: 'deepseek/deepseek-flash',
            stopReason: 'toolUse',
            content: [
              { type: 'toolCall', id: 'c1', name: 'edit', arguments: { path: 'src/a.c', oldText: 'x', newText: 'y' } },
            ],
            usage: { input: 1000, output: 100, cacheRead: 9000, cacheWrite: 0, cost: { total: 0.0025 } },
          },
        }),
        JSON.stringify({
          type: 'message_end',
          timestamp: '2026-12-23T01:00:03.000Z',
          message: {
            role: 'toolResult',
            toolCallId: 'c1',
            toolName: 'edit',
            isError: true,
            content: [{ type: 'text', text: 'Could not find the exact text in src/a.c. The old text did not match.' }],
            details: {},
          },
        }),
        JSON.stringify({ type: 'turn_end' }),
        JSON.stringify({
          type: 'message_end',
          timestamp: '2026-12-23T01:00:10.000Z',
          message: {
            role: 'assistant',
            model: 'deepseek/deepseek-flash',
            stopReason: 'toolUse',
            content: [
              { type: 'toolCall', id: 'c2', name: 'bash', arguments: { command: 'make check' } },
            ],
            usage: { input: 500, output: 50, cacheRead: 9500, cacheWrite: 0, cost: { total: 0.0015 } },
          },
        }),
      ];
      writeFileSync(jsonlPath, `${lines.join('\n')}\n`, 'utf8');

      const jsonlOut1 = execFileSync(
        process.execPath,
        [SCRIPT_PATH, '--jsonl', jsonlPath, '--label', 'sample-jsonl', '--exit-code', '143', '--timed-out', '--json'],
        { encoding: 'utf8' },
      );
      const jsonlOut2 = execFileSync(
        process.execPath,
        [SCRIPT_PATH, '--jsonl', jsonlPath, '--label', 'sample-jsonl', '--exit-code', '143', '--timed-out', '--json'],
        { encoding: 'utf8' },
      );
      assert.equal(jsonlOut1, jsonlOut2);

      const jsonlParsed = JSON.parse(jsonlOut1);
      assert.equal(jsonlParsed.sources[0].path, 'events.jsonl');
      assert.equal(jsonlParsed.runs.length, 1);
      const run = jsonlParsed.runs[0];
      assert.equal(run.label, 'sample-jsonl');
      assert.equal(run.source_format, 'pi-events-jsonl');
      assert.equal(run.determinism.deterministic, true);
      assert.equal(run.trace.incomplete, true);
      assert.ok(run.trace.incomplete_reasons.includes('timeout'));
      assert.ok(run.trace.incomplete_reasons.includes('unclosed_tool_call'));
      assert.equal(run.trace.unclosed_tool_calls.length, 1);
      assert.equal(run.trace.unclosed_tool_calls[0].call_id, 'c2');
      // Exact non-double-counted spend: 0.0025 + 0.0015 = 0.004
      assert.equal(run.scorecard.overall.cost.total.spend_usd, 0.004);
      assert.equal(run.scorecard.overall.cost.total.input_tokens, 1500);
      assert.ok(run.selected_records.some((r) => r.rule_id === 'edit-mismatch'));
      assert.doesNotMatch(run.zero_opportunity_rules.find((r) => r.rule_id === 'offload-large-output').reason, /preview/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses CLI flags and rejects invalid options fail-closed', () => {
    const parsed = parseCliArgs(['--jsonl', 'a.jsonl', '--label', 'run-a', '--runs', '3', '--markdown']);
    assert.equal(parsed.runs, 3);
    assert.equal(parsed.format, 'markdown');
    assert.equal(parsed.jsonlInputs.length, 1);
    assert.equal(parsed.jsonlInputs[0].label, 'run-a');

    assert.throws(() => parseCliArgs(['--runs', '1']), /--runs must be an integer >= 2/);
    assert.throws(() => parseCliArgs(['--runs', '2.5']), /--runs must be an integer/);
    assert.throws(() => parseCliArgs(['--jsonl', 'a', '--exit-code', '0x']), /--exit-code must be an integer/);
    assert.throws(() => parseCliArgs(['--jsonl', 'a', '--role', 'typo']), /--role/);
    assert.throws(() => parseCliArgs(['--label', 'a']), /preceding --jsonl/);
    assert.throws(() => parseCliArgs(['--jsonl', '--json']), /Missing value/);
    assert.throws(() => parseCliArgs(['--unknown-flag']), /Unknown CLI argument/);
  });

  // node --test --test-name-pattern='separates transcript' test/pg17-replay.test.mjs
  it('separates transcript metadata and rejects session collisions after normalization', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'pg17-sessions-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'events.jsonl');
    writeFileSync(path, JSON.stringify({
      type: 'message_end', message: { role: 'assistant', stopReason: 'stop', usage: { cost: { total: 0.01 } } },
    }));
    const options = parseCliArgs([
      '--jsonl', path, '--label', 'A', '--session-id', 'first', '--task-id', 'task-a', '--timed-out',
      '--jsonl', path, '--label', 'B', '--session-id', 'second', '--role', 'review', '--exit-code', '0',
    ]);
    const report = runPg17Replay(options);
    assert.deepEqual(report.runs.map((r) =>
      [r.label, r.session_id, r.task_id, r.phases[0].role, r.trace.incomplete_reasons.includes('timeout')]), [
      ['A', 'first', 'task-a', 'build', true],
      ['B', 'second', null, 'review', false],
    ]);
    assert.equal(report.combined_scorecard.overall.sessions_count, 2);
    assert.equal(report.combined_scorecard.overall.cost.total.spend_usd, 0.02);
    assert.throws(() => runPg17Replay({ jsonlInputs: [
      { path, sessionId: 'a b' }, { path, sessionId: 'a-b' },
    ] }), /Duplicate session ID/);
  });

  // node --test --test-name-pattern='synthetic start' test/pg17-replay.test.mjs
  it('refuses to score a synthetic start without Pi messages', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'pg17-inactive-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'events.jsonl');
    for (const content of ['', '{"unrelated":true}\n{partial']) {
      writeFileSync(path, content);
      assert.throws(() => runPg17Replay({ jsonlInputs: [path] }), /No Pi assistant or tool result/);
    }
  });
});
