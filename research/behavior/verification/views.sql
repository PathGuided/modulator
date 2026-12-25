PRAGMA foreign_keys = ON;
CREATE TABLE requests (
  id TEXT PRIMARY KEY, stage TEXT NOT NULL, model TEXT NOT NULL, provider TEXT,
  prompt_hash TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER,
  elapsed_ms INTEGER, reason TEXT, usd REAL, held_usd REAL NOT NULL
);
CREATE TABLE trials (
  study TEXT NOT NULL, model TEXT NOT NULL, design TEXT NOT NULL, seed INTEGER, cap INTEGER,
  id TEXT UNIQUE NOT NULL REFERENCES requests(id), task TEXT NOT NULL, rule TEXT NOT NULL,
  digests TEXT, repetition INTEGER NOT NULL, arm TEXT NOT NULL,
  eligible INTEGER NOT NULL, passed INTEGER NOT NULL, problems TEXT NOT NULL, guidance TEXT NOT NULL,
  PRIMARY KEY (study, model, task, repetition, arm)
);
CREATE VIEW scores AS
  SELECT t.*, r.provider, r.input_tokens, r.output_tokens, r.elapsed_ms, r.usd,
    r.reason, r.prompt_hash
  FROM trials AS t JOIN requests AS r USING (id, model);
CREATE VIEW arms AS
  SELECT study, model, eligible, arm, COUNT(*) AS attempts, SUM(passed) AS passes,
    SUM(reason = 'length') AS cutoffs, SUM(reason = 'error') AS provider_errors,
    SUM(input_tokens) AS input_tokens,
    SUM(output_tokens) AS output_tokens, SUM(elapsed_ms) AS elapsed_ms,
    ROUND(SUM(usd), 10) AS usd, ROUND(SUM(usd) / NULLIF(SUM(passed), 0), 10) AS usd_per_pass
  FROM scores GROUP BY study, model, eligible, arm;
CREATE VIEW pairs AS
  SELECT a.study, a.model, a.task, a.rule, a.repetition, a.eligible,
    a.guidance AS reference_text, b.guidance AS treatment_text, a.cap, a.design,
    a.problems AS before_problems, b.problems AS after_problems,
    a.reason AS before_finish, b.reason AS after_finish,
    a.arm AS reference, b.arm AS treatment, a.passed AS before, b.passed AS after,
    a.passed = 0 AND b.passed = 1 AS gain, a.passed = 1 AND b.passed = 0 AS loss,
    a.reason = 'length' OR b.reason = 'length' AS cutoff,
    a.reason = 'error' OR b.reason = 'error' AS provider_error,
    a.problems LIKE '%invalid_choice%' OR b.problems LIKE '%invalid_choice%' AS invalid_menu,
    b.input_tokens - a.input_tokens AS extra_input_tokens, b.usd - a.usd AS extra_usd
  FROM scores AS a JOIN scores AS b USING(study, model, task, repetition)
  WHERE (a.arm = 'off' AND b.arm = 'on')
    OR (a.arm = 'baseline' AND b.arm <> 'baseline')
    OR (a.arm = 'previous' AND b.arm = 'candidate')
    OR (a.arm = 'neutral-runtime' AND b.arm = 'runtime')
    OR (a.arm = 'neutral-upfront' AND b.arm = 'upfront');
CREATE VIEW effects AS
  SELECT study, model, eligible, reference, treatment, COUNT(*) AS comparisons,
    SUM(before) AS baseline_passes, SUM(after) AS treatment_passes,
    SUM(gain) AS gains, SUM(loss) AS losses, SUM(cutoff) AS pairs_with_cutoffs,
    SUM(provider_error) AS pairs_with_provider_errors, SUM(invalid_menu) AS invalid_menu_pairs, SUM(extra_input_tokens) AS extra_input_tokens,
    ROUND(SUM(extra_usd), 10) AS extra_usd
  FROM pairs GROUP BY study, model, eligible, reference, treatment;
CREATE VIEW by_rule AS
  SELECT study, model, rule, eligible, reference, treatment, COUNT(DISTINCT task) AS tasks,
    COUNT(*) AS comparisons, SUM(before) AS baseline_passes, SUM(after) AS treatment_passes,
    SUM(gain) AS gains, SUM(loss) AS losses, SUM(cutoff) AS pairs_with_cutoffs,
    SUM(provider_error) AS pairs_with_provider_errors, SUM(invalid_menu) AS invalid_menu_pairs
  FROM pairs GROUP BY study, model, rule, eligible, reference, treatment;
CREATE VIEW spend AS
  SELECT stage, model, COUNT(*) AS attempts, COUNT(usd) AS receipts,
    ROUND(SUM(COALESCE(usd, 0)), 10) AS usd, ROUND(SUM(held_usd), 10) AS held_usd
  FROM requests GROUP BY stage, model;
-- Preserve the menu screen’s complete-pair denominator alongside all attempts.
CREATE VIEW valid_choices AS
  SELECT study, model, eligible, reference, treatment, COUNT(*) AS comparisons,
    SUM(before) AS baseline_passes, SUM(after) AS treatment_passes,
    SUM(gain) AS gains, SUM(loss) AS losses, SUM(cutoff) AS pairs_with_cutoffs
  FROM pairs WHERE design = 'menu' AND NOT invalid_menu
  GROUP BY study, model, eligible, reference, treatment;

-- The same task ID can have an older message in an earlier study.
CREATE TABLE menus (
  study TEXT, model TEXT, task TEXT, content_hash TEXT NOT NULL,
  PRIMARY KEY(study, model, task)
);
CREATE TABLE snapshot (
  task TEXT PRIMARY KEY, rule TEXT NOT NULL, stack TEXT NOT NULL, eligible INTEGER NOT NULL,
  study TEXT NOT NULL, content_hash TEXT NOT NULL, pack_digest TEXT NOT NULL
);
CREATE VIEW snapshot_pairs AS
  SELECT p.* FROM pairs p JOIN snapshot s USING(study, task, rule, eligible)
  WHERE p.design = 'menu';
CREATE VIEW snapshot_effects AS
  SELECT model, eligible, COUNT(DISTINCT task) AS tasks, COUNT(DISTINCT rule) AS rules,
    COUNT(*) AS comparisons, SUM(before) AS baseline_passes, SUM(after) AS treatment_passes,
    SUM(gain) AS gains, SUM(loss) AS losses, SUM(cutoff) AS pairs_with_cutoffs,
    SUM(provider_error) AS pairs_with_provider_errors, SUM(invalid_menu) AS invalid_menu_pairs,
    SUM(NOT invalid_menu) AS valid_pairs,
    SUM(before AND NOT invalid_menu) AS valid_baseline_passes,
    SUM(after AND NOT invalid_menu) AS valid_treatment_passes,
    SUM(extra_input_tokens) AS extra_input_tokens, ROUND(SUM(extra_usd), 10) AS extra_usd
  FROM snapshot_pairs GROUP BY model, eligible;

-- One row per eligible rule and model across the studies selected by the
-- snapshot. An invalid reply is a failed attempt, never a valid wrong choice.
CREATE VIEW snapshot_rules AS
  SELECT s.stack, p.rule, p.model, COUNT(DISTINCT p.task) AS tasks, COUNT(*) AS attempts,
    SUM(p.cutoff) AS pairs_with_cutoffs, SUM(p.invalid_menu) AS invalid_menu_pairs,
    SUM(NOT p.invalid_menu) AS valid_pairs,
    COUNT(DISTINCT CASE WHEN NOT p.invalid_menu AND NOT p.before THEN p.task END)
      AS tasks_with_unguided_miss,
    SUM(NOT p.invalid_menu AND NOT p.before) AS unguided_misses,
    SUM(NOT p.invalid_menu AND NOT p.after) AS guided_misses,
    SUM(NOT p.invalid_menu AND p.gain) AS gains,
    SUM(NOT p.invalid_menu AND p.loss) AS losses,
    SUM(NOT p.invalid_menu AND NOT p.before AND NOT p.after) AS both_missed,
    SUM(p.extra_input_tokens) AS extra_input_tokens, ROUND(SUM(p.extra_usd), 10) AS extra_usd
  FROM snapshot_pairs p JOIN snapshot s USING (task)
  WHERE p.eligible
  GROUP BY s.stack, p.rule, p.model;
