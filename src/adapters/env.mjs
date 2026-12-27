// Environment variable rules shared by the Pi, DSH and OpenCode adapters and the `modulator` CLI.

/** Name the variable that applies. A harness variable replaces the shared one, even when it is empty. */
function pickEnvName(env, primary, shared) {
  return env && Object.hasOwn(env, primary) ? primary : shared;
}

export function pickEnv(env, primary, shared) {
  return env?.[pickEnvName(env, primary, shared)];
}

export function parseCommaList(raw) {
  if (typeof raw !== 'string') return [];
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

/** Read a stack flag or variable. `none` loads no stack; an empty value makes no choice, so detection applies. */
export function parseStackChoice(raw) {
  const names = parseCommaList(raw);
  if (names.length === 0) return null;
  return names.length === 1 && names[0].toLowerCase() === 'none' ? [] : names;
}

/**
 * Refuse variables that point Git at another repository. A Git hook can export absolute paths into the
 * caller's repository, and they override the working directory of every Git command, also in isolated copies.
 */
export function checkGitEnvironment(env = process.env) {
  const override = Object.keys(env).find(key =>
    /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|SHALLOW_FILE)$/i.test(key));
  if (override) throw new Error(`Unset ${override} first, so that Git uses the intended checkout.`);
}
