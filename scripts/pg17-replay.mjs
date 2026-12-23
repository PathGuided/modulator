#!/usr/bin/env node
// Free ($0 API cost), strictly offline, deterministic PG17 & Pi JSONL replay CLI.
// Replays docs/pg17-sysver/index.html and/or full Pi `--mode json` JSONL transcripts
// through the REAL v2 engine, REAL trusted detector registry, REAL universal pack,
// replayTrace / verifyReplayDeterminism, and computeScorecard.

import { resolve, relative, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BUDGETS,
  DEFAULT_CAPABILITIES,
  DEFAULT_CONFLICT_RESOLUTION,
  SCHEMA_VERSIONS,
  validateRecord,
} from '../src/contracts/index.mjs';
import { ENGINE_VERSION, createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  computeScorecard,
  renderScorecardMarkdown,
  renderScorecardText,
} from '../src/eval/index.mjs';
import { loadPackFile } from '../src/packs/index.mjs';
import {
  importPg17ReportFile,
  importPiJsonlFile,
  verifyReplayDeterminism,
} from '../src/replay/index.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const REPO_ROOT = resolve(HERE, '..');
export const DEFAULT_PG17_REPORT_PATH = resolve(REPO_ROOT, 'docs/pg17-sysver/index.html');
export const DEFAULT_UNIVERSAL_PACK_PATH = resolve(REPO_ROOT, 'packs/universal/pack.json');

function toPortablePath(filePath) {
  const abs = resolve(filePath);
  const rel = relative(REPO_ROOT, abs);
  if (rel && !rel.startsWith('..') && !rel.includes(`..${sep}`)) {
    return rel.split(sep).join(posix.sep);
  }
  return abs;
}

/**
 * Build the schema-valid offline replay adapter capability manifest.
 */
export function createReplayCapabilities() {
  return {
    schema_version: SCHEMA_VERSIONS.ADAPTER_CAPABILITIES,
    adapter_id: 'offline-replay',
    adapter_version: ENGINE_VERSION,
    display_name: 'Pi Modulator v2 Offline Replay Harness',
    capabilities: { ...DEFAULT_CAPABILITIES },
    budgets: structuredClone(DEFAULT_BUDGETS),
    conflict_resolution: structuredClone(DEFAULT_CONFLICT_RESOLUTION),
  };
}

/**
 * Load and verify a declarative v2 rule pack (schema + SHA-256 digest + detector/transform registry).
 */
export function loadUniversalPack(packPath = DEFAULT_UNIVERSAL_PACK_PATH, registry = createDefaultRegistry()) {
  const res = loadPackFile(packPath, {
    expectedLayer: 'universal',
    sourceKind: 'bundled_universal',
    verifyDigest: true,
    validateSchema: true,
    registry,
  });
  if (!res.ok || !res.loaded) {
    throw new Error(`Failed to load rule pack "${packPath}":\n- ${res.errors.join('\n- ')}`);
  }
  return res.loaded;
}

function summarizePhases(events) {
  const phases = new Map();
  for (const ev of events) {
    let entry = phases.get(ev.phase);
    if (!entry) {
      entry = {
        phase: ev.phase,
        role: ev.role,
        min_turn: ev.turn,
        max_turn: ev.turn,
        events: 0,
      };
      phases.set(ev.phase, entry);
    }
    if (ev.turn < entry.min_turn) entry.min_turn = ev.turn;
    if (ev.turn > entry.max_turn) entry.max_turn = ev.turn;
    entry.events += 1;
  }
  return [...phases.values()];
}

function summarizeReplayGaps(replayGaps) {
  const counts = Object.create(null);
  for (const gap of replayGaps) {
    counts[gap.reason] = (counts[gap.reason] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function classifyZeroOpportunityRule(rule, events, missingObsSet) {
  const w = rule.when;
  const roles = w.role ? (Array.isArray(w.role) ? w.role : [w.role]) : ['chat', 'build', 'review'];
  const eventRolesPresent = new Set(events.filter((e) => e.type === w.event).map((e) => e.role));

  if (w.event === 'start' && !roles.some((r) => eventRolesPresent.has(r))) {
    return `No "${w.event}" event with role ${roles.join('/')} in imported trace`;
  }
  if (w.event === 'tool_result' && !roles.some((r) => eventRolesPresent.has(r))) {
    return `No "${w.event}" event with role ${roles.join('/')} in imported trace`;
  }
  if (w.event === 'finish' && !events.some((e) => e.type === 'finish' && e.finish_status === 'attempt' && roles.includes(e.role))) {
    return `No finish attempt with role ${roles.join('/')} in imported trace`;
  }
  if (['diff_unclean', 'tests_passed_diff_unread', 'diff_not_reviewed'].includes(w.detector) && missingObsSet.has('git_state')) {
    return 'Requires adapter-captured git_state observations (missing in historical log)';
  }
  if (w.detector === 'tests_regressed_twice' && missingObsSet.has('test_runs')) {
    return 'Requires adapter-captured test_runs observations (missing in historical log)';
  }
  if (w.detector === 'file_incomplete' && missingObsSet.has('file_excerpts')) {
    return 'Requires adapter-captured file_excerpts parse checks (missing in historical log)';
  }
  if (['blocking_findings_over', 'only_test_findings', 'defect_marked_advisory'].includes(w.detector)) {
    const hasStructuredFindings = events.some(
      (e) => e.type === 'finish' && Array.isArray(e.review_result?.findings),
    );
    if (!hasStructuredFindings) {
      return 'Requires structured finish.review_result.findings (not present in preview/trace)';
    }
  }
  if (['output_over', 'long_shell_output'].includes(w.detector)) {
    const allShort = events
      .filter((e) => e.type === 'tool_result')
      .every((e) => (e.output_bytes ?? 0) < 8193 && (e.output_lines ?? 0) < 121);
    if (allShort) {
      return 'No recorded tool_result exceeded byte/line threshold (preview results are truncated to ~320 chars)';
    }
  }
  return 'Condition did not match any event in trace';
}

/**
 * Deterministically replay one imported run through the REAL v2 engine and score it.
 */
export function replayImportedRun({
  run,
  pack,
  registry = createDefaultRegistry(),
  capabilities = createReplayCapabilities(),
  runs = 2,
  config = {},
}) {
  if (!run || !Array.isArray(run.events)) {
    throw new TypeError('replayImportedRun: expected an imported run with an events array');
  }
  const det = verifyReplayDeterminism({
    events: run.events,
    createEngine: () =>
      createEngine({
        packs: [pack],
        registry,
        capabilities,
        mode: 'replay',
      }),
    config: {
      source_format: run.metadata?.source_format ?? 'unknown',
      arm: run.arm ?? null,
      ...config,
    },
    runs,
  });

  if (!det.deterministic) {
    throw new Error(
      `Replay non-determinism detected on "${run.label ?? run.session_id}" at run ${det.mismatch_run}`,
    );
  }

  for (const rec of det.result.records) {
    const check = validateRecord(rec);
    if (!check.ok) {
      throw new Error(`Invalid replay record "${rec.record_id}": ${check.errors.join('; ')}`);
    }
  }

  const scorecard = computeScorecard(det.result.records);
  const missingObsSet = new Set(run.metadata?.missing_observations ?? []);

  const selectedRecords = det.result.records
    .filter((rec) => rec.decision.status === 'selected')
    .map((rec) => ({
      record_id: rec.record_id,
      rule_id: rec.opportunity.rule_id,
      phase: rec.phase,
      role: rec.role,
      turn: rec.opportunity.turn,
      seq: rec.opportunity.seq,
      event_type: rec.opportunity.event_type,
      action_type: rec.opportunity.action_type,
      delivery_status: rec.delivery.status,
      proposed_bytes: rec.delivery.proposed_bytes ?? 0,
      injected_bytes: rec.delivery.injected_bytes,
      response_status: rec.response.status,
      response_detail: rec.response.detail ?? null,
    }));

  const zeroOpportunityRules = pack.rules
    .filter((rule) => !Object.hasOwn(scorecard.by_rule, rule.id))
    .map((rule) => ({
      rule_id: rule.id,
      event: rule.when.event,
      detector: rule.when.detector ?? null,
      reason: classifyZeroOpportunityRule(rule, run.events, missingObsSet),
    }));

  return {
    arm: run.arm ?? null,
    label: run.label ?? run.session_id,
    session_id: run.session_id,
    model: run.model,
    task_id: run.task_id ?? null,
    source_format: run.metadata?.source_format ?? 'unknown',
    metadata: structuredClone(run.metadata ?? {}),
    warnings: [...(run.warnings ?? [])],
    event_count: det.result.event_count,
    phases: summarizePhases(run.events),
    determinism: {
      deterministic: det.deterministic,
      runs_completed: det.runs_completed,
      digest: det.digest,
      digests: det.digests,
    },
    trace: {
      incomplete: det.result.trace.incomplete,
      incomplete_reasons: det.result.trace.incomplete_reasons,
      redacted: det.result.trace.redacted,
      replayable: det.result.trace.replayable,
      unclosed_tool_calls: det.result.trace.unclosed_tool_calls,
      replay_gaps_total: det.result.trace.replay_gaps.length,
      replay_gaps_by_reason: summarizeReplayGaps(det.result.trace.replay_gaps),
    },
    selected_records: selectedRecords,
    zero_opportunity_rules: zeroOpportunityRules,
    scorecard,
    records: det.result.records,
  };
}

/**
 * Run a complete $0 offline v2 replay over a PG17 report and/or Pi JSONL transcripts.
 *
 * @param {{
 *   reportPath?: string | null,
 *   jsonlInputs?: Array<string | { path: string, label?: string, sessionId?: string, taskId?: string, role?: string, mode?: string, exitCode?: number, timedOut?: boolean, wallMs?: number }>,
 *   packPath?: string,
 *   runs?: number,
 * }} [options]
 */
export function runPg17Replay(options = {}) {
  const runs = options.runs ?? 2;
  if (!Number.isSafeInteger(runs) || runs < 2) {
    throw new RangeError('runPg17Replay: "runs" must be an integer >= 2');
  }

  const registry = createDefaultRegistry();
  const packPath = options.packPath ?? DEFAULT_UNIVERSAL_PACK_PATH;
  const loadedPack = loadUniversalPack(packPath, registry);
  const capabilities = createReplayCapabilities();

  const jsonlInputs = Array.isArray(options.jsonlInputs) ? options.jsonlInputs : [];
  const reportPath =
    options.reportPath !== undefined
      ? options.reportPath
      : jsonlInputs.length === 0
        ? DEFAULT_PG17_REPORT_PATH
        : null;

  const sources = [];
  const replayedRuns = [];

  if (reportPath) {
    const importedReport = importPg17ReportFile(reportPath);
    sources.push({
      kind: 'pg17-ab-report-data',
      path: toPortablePath(reportPath),
      runs_count: importedReport.runs.length,
      total_events: importedReport.total_events,
    });
    for (const run of importedReport.runs) {
      replayedRuns.push(
        replayImportedRun({
          run,
          pack: loadedPack.pack,
          registry,
          capabilities,
          runs,
          config: { source_path: toPortablePath(reportPath) },
        }),
      );
    }
  }

  for (let i = 0; i < jsonlInputs.length; i += 1) {
    const item = typeof jsonlInputs[i] === 'string' ? { path: jsonlInputs[i] } : jsonlInputs[i];
    const portable = toPortablePath(item.path);
    const imported = importPiJsonlFile(item.path, {
      sessionId: item.sessionId ?? `pi-jsonl-${i + 1}`,
      taskId: item.taskId,
      role: item.role,
      mode: item.mode,
      exitCode: item.exitCode,
      timedOut: item.timedOut,
      wallMs: item.wallMs,
    });
    const run = {
      ...imported,
      arm: item.label ?? 'jsonl',
      label: item.label ?? imported.session_id,
      task_id: item.taskId ?? null,
    };
    sources.push({
      kind: 'pi-events-jsonl',
      path: portable,
      runs_count: 1,
      total_events: imported.events.length,
    });
    replayedRuns.push(
      replayImportedRun({
        run,
        pack: loadedPack.pack,
        registry,
        capabilities,
        runs,
        config: { source_path: portable },
      }),
    );
  }

  const allRecords = replayedRuns.flatMap((r) => r.records);
  const combinedScorecard = computeScorecard(allRecords);

  return {
    engine_version: ENGINE_VERSION,
    api_cost_usd: 0,
    offline_only: true,
    determinism_runs: runs,
    pack: {
      pack_id: loadedPack.pack_id,
      layer: loadedPack.layer,
      version: loadedPack.version,
      digest: loadedPack.digest,
      rule_count: loadedPack.pack.rules.length,
      source_path: toPortablePath(packPath),
    },
    sources,
    runs: replayedRuns.map(({ records: _omit, ...summary }) => summary),
    combined_scorecard: combinedScorecard,
    all_records: allRecords,
  };
}

/**
 * Render replay results as aligned CLI plain text.
 */
export function formatReplayReportText(report) {
  const lines = [];
  lines.push('PI MODULATOR v2 — OFFLINE DETERMINISTIC PG17 REPLAY');
  lines.push(
    `Engine: v${report.engine_version} | Pack: ${report.pack.pack_id}@${report.pack.version} (${report.pack.rule_count} rules) | API cost: $0.00`,
  );
  lines.push(`Pack SHA-256: ${report.pack.digest}`);
  lines.push(
    `Sources: ${report.sources.map((s) => `${s.path} (${s.kind}, ${s.total_events} events)`).join('; ')}`,
  );
  lines.push(`Determinism check: ${report.determinism_runs} fresh engine passes per run`);
  lines.push('');

  for (const run of report.runs) {
    lines.push(`========================================================================`);
    lines.push(`RUN: ${run.label}${run.arm ? ` [arm=${run.arm}]` : ''} | model=${run.model}`);
    lines.push(`Session ID: ${run.session_id} | Source: ${run.source_format} | Events: ${run.event_count}`);
    lines.push(
      `Determinism: ${run.determinism.deterministic ? 'PASS' : 'FAIL'} (${run.determinism.runs_completed}x) | Digest: ${run.determinism.digest}`,
    );
    if (run.source_format === 'pg17-ab-report-data') {
      lines.push(
        `Turns: ${run.metadata.completed_turns} completed / ${run.metadata.timeline_turns} timeline (excluded trailing: ${run.metadata.excluded_trailing_turns}) | Exit: ${run.metadata.pi_exit_code} | Wall: ${(run.metadata.wall_ms / 1000).toFixed(2)}s | Historical $: ${run.metadata.cost_usd != null ? `$${run.metadata.cost_usd.toFixed(6)}` : 'n/a'} | Pass: ${run.metadata.pass}`,
      );
    } else {
      lines.push(
        `Raw JSONL events: ${run.metadata.raw_event_count} | Malformed lines: ${run.metadata.malformed_lines} | Truncated outputs: ${run.metadata.truncated_outputs} | Unclosed calls: ${run.metadata.unclosed_tool_calls}`,
      );
    }
    lines.push(
      `Phases: ${run.phases.map((p) => `${p.phase}(${p.role}, turns ${p.min_turn}-${p.max_turn}, ${p.events} ev)`).join(', ')}`,
    );
    lines.push(
      `Trace flags: incomplete=${run.trace.incomplete} [${run.trace.incomplete_reasons.join(', ')}] | redacted=${run.trace.redacted} | replayable=${run.trace.replayable} | unclosed_calls=${run.trace.unclosed_tool_calls.length} | gaps=${run.trace.replay_gaps_total}`,
    );
    if (run.trace.unclosed_tool_calls.length > 0) {
      for (const call of run.trace.unclosed_tool_calls) {
        lines.push(
          `  Unclosed tool_call: turn=${call.turn} seq=${call.seq} tool=${call.tool} call_id=${call.call_id}`,
        );
      }
    }
    if (run.warnings.length > 0) {
      lines.push(`Warnings: ${run.warnings.join(' | ')}`);
    }
    lines.push('');
    lines.push(renderScorecardText(run.scorecard).trimEnd());
    lines.push('');
    const selectedProposedBytes = run.selected_records.reduce((sum, r) => sum + r.proposed_bytes, 0);
    lines.push(
      `Selected actions (${run.selected_records.length}, selected_proposed_bytes=${selectedProposedBytes}, all_opportunities_proposed_bytes=${run.scorecard.overall.injected_bytes.proposed_total}, injected_bytes=${run.scorecard.overall.injected_bytes.total}):`,
    );
    for (const sel of run.selected_records) {
      lines.push(
        `  - turn ${sel.turn} (${sel.phase}/${sel.role}, ${sel.event_type}): ${sel.rule_id} [${sel.action_type}, ${sel.delivery_status}, proposed=${sel.proposed_bytes}B, response=${sel.response_status}]`,
      );
    }
    lines.push(`Zero-opportunity universal rules (${run.zero_opportunity_rules.length}/${report.pack.rule_count}):`);
    for (const zr of run.zero_opportunity_rules) {
      lines.push(`  - ${zr.rule_id}: ${zr.reason}`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Render replay results as Markdown.
 */
export function formatReplayReportMarkdown(report) {
  const lines = [];
  lines.push('# Pi Modulator v2 Offline Replay Summary');
  lines.push('');
  lines.push(`- Engine version: \`${report.engine_version}\``);
  lines.push(`- Pack: \`${report.pack.pack_id}@${report.pack.version}\` (\`${report.pack.digest}\`, ${report.pack.rule_count} rules)`);
  lines.push(`- API cost: \`$0.00\` (strictly offline, ${report.determinism_runs}x determinism verification)`);
  lines.push(`- Sources: ${report.sources.map((s) => `\`${s.path}\` (${s.kind}, ${s.total_events} events)`).join(', ')}`);
  lines.push('');

  for (const run of report.runs) {
    lines.push(`## Run: \`${run.label}\``);
    lines.push('');
    lines.push(`- Session: \`${run.session_id}\` | Model: \`${run.model}\` | Events: **${run.event_count}**`);
    lines.push(`- Determinism (${run.determinism.runs_completed}x): **${run.determinism.deterministic ? 'PASS' : 'FAIL'}** — \`${run.determinism.digest}\``);
    lines.push(
      `- Trace: \`incomplete=${run.trace.incomplete}\` (\`${run.trace.incomplete_reasons.join(', ')}\`), \`redacted=${run.trace.redacted}\`, \`replayable=${run.trace.replayable}\`, unclosed tool calls: **${run.trace.unclosed_tool_calls.length}**`,
    );
    lines.push('');
    lines.push(renderScorecardMarkdown(run.scorecard).trimEnd());
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

export function parseCliArgs(argv) {
  const opts = {
    reportPath: undefined,
    jsonlInputs: [],
    packPath: DEFAULT_UNIVERSAL_PACK_PATH,
    runs: 2,
    format: 'text',
    help: false,
    jsonlMeta: {},
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextVal = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for option "${arg}"`);
      }
      return argv[++i];
    };

    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--report') {
      opts.reportPath = resolve(nextVal());
    } else if (arg === '--jsonl') {
      opts.jsonlInputs.push({ path: resolve(nextVal()) });
    } else if (arg === '--pack') {
      opts.packPath = resolve(nextVal());
    } else if (arg === '--runs') {
      const parsed = Number.parseInt(nextVal(), 10);
      if (!Number.isSafeInteger(parsed) || parsed < 2) {
        throw new Error(`--runs must be an integer >= 2`);
      }
      opts.runs = parsed;
    } else if (arg === '--label') {
      opts.jsonlMeta.label = nextVal();
    } else if (arg === '--session-id') {
      opts.jsonlMeta.sessionId = nextVal();
    } else if (arg === '--task-id') {
      opts.jsonlMeta.taskId = nextVal();
    } else if (arg === '--role') {
      opts.jsonlMeta.role = nextVal();
    } else if (arg === '--exit-code') {
      const code = Number.parseInt(nextVal(), 10);
      if (!Number.isSafeInteger(code)) throw new Error('--exit-code must be an integer');
      opts.jsonlMeta.exitCode = code;
    } else if (arg === '--timed-out') {
      opts.jsonlMeta.timedOut = true;
    } else if (arg === '--json') {
      opts.format = 'json';
    } else if (arg === '--markdown') {
      opts.format = 'markdown';
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (opts.jsonlInputs.length > 0 && Object.keys(opts.jsonlMeta).length > 0) {
    const last = opts.jsonlInputs.at(-1);
    Object.assign(last, opts.jsonlMeta);
  }
  return opts;
}

const USAGE = `Usage: node scripts/pg17-replay.mjs [options]

Replays frozen PG17 report traces and/or full Pi JSONL transcripts through the
REAL v2 engine, REAL detector registry, and REAL universal pack at $0 API cost.

Options:
  --report <path>       PG17 ab-report-data HTML/JSON path (default: docs/pg17-sysver/index.html)
  --jsonl <path>        Full Pi --mode json JSONL transcript to replay (repeatable)
  --label <name>        Optional label for the preceding/last --jsonl input
  --session-id <id>     Optional session ID for the preceding/last --jsonl input
  --task-id <id>        Optional task ID for the preceding/last --jsonl input
  --role <role>         Starting role for --jsonl input: build | review | chat (default: build)
  --exit-code <int>     Optional process exit code metadata for --jsonl input (e.g. 143)
  --timed-out           Mark --jsonl input as timed out
  --pack <path>         Universal rule pack JSON path (default: packs/universal/pack.json)
  --runs <n>            Determinism verification passes >= 2 (default: 2)
  --json                Emit machine-readable JSON output
  --markdown            Emit Markdown report output
  -h, --help            Show this help message
`;

function main(argv) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    process.stdout.write(USAGE);
    return;
  }

  const report = runPg17Replay({
    reportPath: opts.reportPath,
    jsonlInputs: opts.jsonlInputs,
    packPath: opts.packPath,
    runs: opts.runs,
  });

  if (opts.format === 'json') {
    const { all_records: _omit, ...serializable } = report;
    process.stdout.write(`${JSON.stringify(serializable, null, 2)}\n`);
  } else if (opts.format === 'markdown') {
    process.stdout.write(formatReplayReportMarkdown(report));
  } else {
    process.stdout.write(formatReplayReportText(report));
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2));
}
