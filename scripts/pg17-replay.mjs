#!/usr/bin/env node
// Replay the PG17 HTML previews or full Pi transcripts offline with the v2 engine.

import { basename, isAbsolute, resolve, relative, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BUDGETS,
  DEFAULT_CAPABILITIES,
  DEFAULT_CONFLICT_RESOLUTION,
  ROLE_SET,
  SCHEMA_VERSIONS,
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
  if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return basename(abs);
  return rel.split(sep).join(posix.sep);
}

/**
 * Build the schema-valid offline replay adapter capability manifest.
 */
export function createReplayCapabilities() {
  return {
    schema_version: SCHEMA_VERSIONS.ADAPTER_CAPABILITIES,
    adapter_id: 'offline-replay',
    adapter_version: ENGINE_VERSION,
    display_name: 'Modulator Offline Replay Harness',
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

function classifyZeroOpportunityRule(rule, run, missingObsSet) {
  if (rule.enabled === false) return 'Off by default in this pack';
  const { events } = run;
  const w = rule.when;
  const roles = w.role ? (Array.isArray(w.role) ? w.role : [w.role]) : ['chat', 'build', 'review'];
  const matchingEvents = events.filter((e) => e.type === w.event && roles.includes(e.role));

  if (w.event === 'finish' && !matchingEvents.some((e) => e.finish_status === 'attempt')) {
    return `No finish attempt with role ${roles.join('/')} in imported trace`;
  }
  if (!matchingEvents.length) {
    return `No "${w.event}" event with role ${roles.join('/')} in imported trace`;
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
    const hasStructuredFindings = matchingEvents.some((e) => Array.isArray(e.review_result?.findings));
    if (!hasStructuredFindings) {
      return 'Requires structured finish.review_result.findings (not present in preview/trace)';
    }
  }
  if (run.metadata?.source_format === 'pg17-ab-report-data' && ['output_over', 'long_shell_output'].includes(w.detector)) {
    const tools = Array.isArray(w.tool) ? w.tool : [w.tool];
    if (matchingEvents.some((e) => e.truncated && (!w.tool || tools.includes(e.tool)))) {
      return 'Some matching tool results have truncated previews. Their full output sizes are unknown.';
    }
  }
  return 'Condition did not match any event in trace';
}

/**
 * Compare fresh engine passes over one imported run and score the validated records.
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
      reason: classifyZeroOpportunityRule(rule, run, missingObsSet),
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
  const sessionIds = new Set();

  function addRun(run, sourcePath) {
    // Scorecards deduplicate snapshots by session and record ID. Check IDs after normalization.
    if (sessionIds.has(run.session_id)) {
      throw new Error(`Duplicate session ID "${run.session_id}" after import. Give each run a distinct session ID.`);
    }
    sessionIds.add(run.session_id);
    replayedRuns.push(replayImportedRun({
      run,
      pack: loadedPack.pack,
      registry,
      capabilities,
      runs,
      config: { source_path: sourcePath },
    }));
  }

  if (reportPath) {
    const importedReport = importPg17ReportFile(reportPath);
    const portable = toPortablePath(reportPath);
    sources.push({
      kind: 'pg17-ab-report-data',
      path: portable,
      runs_count: importedReport.runs.length,
      total_events: importedReport.total_events,
    });
    for (const run of importedReport.runs) addRun(run, portable);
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
    if (imported.metadata.activity_messages === 0) {
      throw new Error(`No Pi assistant or tool result messages found in "${portable}"`);
    }
    const run = {
      ...imported,
      arm: item.label ?? 'jsonl',
      label: item.label ?? imported.session_id,
      task_id: item.taskId ?? null,
    };
    sources.push({
      kind: 'pi-events-jsonl',
      path: portable,
      session_id: imported.session_id,
      runs_count: 1,
      total_events: imported.events.length,
    });
    addRun(run, portable);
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
  lines.push('MODULATOR — OFFLINE DETERMINISTIC PG17 REPLAY');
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
  lines.push('# Modulator Offline Replay Summary');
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
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextVal = () => {
      if (!argv[i + 1] || argv[i + 1].startsWith('--') || argv[i + 1] === '-h') {
        throw new Error(`Missing value for option "${arg}"`);
      }
      return argv[++i];
    };
    const transcript = () => {
      const input = opts.jsonlInputs.at(-1);
      if (!input) throw new Error(`${arg} requires a preceding --jsonl input`);
      return input;
    };
    const integer = () => {
      const value = nextVal();
      if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error(`${arg} must be an integer`);
      }
      return Number(value);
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
      const parsed = integer();
      if (parsed < 2) {
        throw new Error(`--runs must be an integer >= 2`);
      }
      opts.runs = parsed;
    } else if (arg === '--label') {
      transcript().label = nextVal();
    } else if (arg === '--session-id') {
      transcript().sessionId = nextVal();
    } else if (arg === '--task-id') {
      transcript().taskId = nextVal();
    } else if (arg === '--role') {
      const role = nextVal();
      if (!ROLE_SET.has(role)) throw new Error('--role must be build, review or chat');
      transcript().role = role;
    } else if (arg === '--exit-code') {
      transcript().exitCode = integer();
    } else if (arg === '--timed-out') {
      transcript().timedOut = true;
    } else if (arg === '--json') {
      opts.format = 'json';
    } else if (arg === '--markdown') {
      opts.format = 'markdown';
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

const USAGE = `Usage: node scripts/pg17-replay.mjs [options]

Replay PG17 report traces or Pi JSONL transcripts offline with the v2 engine.
Use --report with --jsonl to include both sources.

Options:
  --report <path>       PG17 ab-report-data HTML/JSON path (default: docs/pg17-sysver/index.html)
  --jsonl <path>        Full Pi --mode json transcript (repeatable, metadata follows each path)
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
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exitCode = 1;
  }
}
