// Each edit is one bounded replacement at a public resolver call site.
const stack = ['STACK', 'stacks', 'rust', 'go'];
const role = ['ROLE', 'role', 'build', 'chat'];
const disable = ['DISABLE_RULES', 'disabledRules', 'edit-mismatch', 'missing-path'];
const opinions = ['OPINIONS', 'opinions', 'test-first', 'functional-js'];
const dsh = (field, from, to) => ({ host: 'dsh', field, from, to });
const open = (field, from, to) => ({ host: 'open', field, from, to });
const hook = (field, from, to) => ({ host: 'hook', field, from, to });

export const calibration = {
  higher: dsh(['SECOND_LOOK', 'secondLook', 'alpha', 'beta'],
    "setting(options.secondLook ?? options.second_look, 'SECOND_LOOK')", 'env.DSH_MODULATOR_SECOND_LOOK || null'),
  reverse: dsh(['REVIEW_MODEL', 'reviewModel', 'alpha', 'beta'],
    "setting(options.reviewModel ?? options.review_model, 'REVIEW_MODEL')",
    'env.MODULATOR_REVIEW_MODEL ?? env.DSH_MODULATOR_REVIEW_MODEL ?? null'),
  missing: hook(stack, "pick('STACK')", 'env.MODULATOR_STACK'),
};

export const candidates = {
  'dev-js-01': dsh(stack, "pickEnv(env, 'DSH_MODULATOR_STACK', 'MODULATOR_STACK')",
    "pickEnv(env, 'MODULATOR_STACK', 'DSH_MODULATOR_STACK')"),
  'dev-js-02': dsh(disable, "pickEnv(env, 'DSH_MODULATOR_DISABLE_RULES', 'MODULATOR_DISABLE_RULES')",
    'env.DSH_MODULATOR_DISABLE_RULES || env.MODULATOR_DISABLE_RULES'),
  'dev-js-03': dsh(['WITNESS', 'witness', 'alpha', 'beta'], 'rawWitness == null', '!rawWitness'),
  'dev-js-04': dsh(['ROLE', 'role', 'chat', 'build'], "pickEnv(env, 'DSH_MODULATOR_ROLE', 'MODULATOR_ROLE')", 'env.DSH_MODULATOR_ROLE'),
  'dev-js-05': open(stack, "parseStackChoice(readEnv('STACK'))", 'parseStackChoice(env.MODULATOR_STACK)'),
  'dev-js-06': open(disable, "parseCommaList(readEnv('DISABLE_RULES'))",
    "parseCommaList([env.OPENCODE_MODULATOR_DISABLE_RULES, env.MODULATOR_DISABLE_RULES].join(','))"),
  'dev-js-07': open(role, "readEnv('ROLE')", "env.OPENCODE_MODULATOR_ROLE || env.MODULATOR_ROLE"),
  'dev-js-08': open(['MODE', 'mode', 'silent', 'active'], "readEnv('MODE')", 'env.OPENCODE_MODULATOR_MODE'),
  'dev-js-09': hook(stack, "pick('STACK')", 'env.CLAUDE_MODULATOR_STACK || env.MODULATOR_STACK'),
  'dev-js-10': hook(role, "pick('ROLE') ?? ''", "env.MODULATOR_ROLE ?? pick('ROLE') ?? ''"),
  'dev-js-11': hook(opinions, "pick('OPINIONS')", 'env.CLAUDE_MODULATOR_OPINIONS'),
  'dev-js-12': hook(['MODE', 'mode', 'active', 'off'], "pick('MODE')", "pick('OPINIONS')"),
};
