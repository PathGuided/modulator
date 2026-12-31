#!/usr/bin/env bash
# End-to-end Pi CLI smoke test for @pathguided/modulator in an isolated
# temporary PI_CODING_AGENT_DIR (never reads or modifies your real ~/.pi/agent).
#
#   npm run smoke
#   scripts/smoke-test.sh [--keep]

set -euo pipefail

KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --keep) KEEP=1; shift ;;
    -h|--help)
      echo "Usage: scripts/smoke-test.sh [--keep]"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/pi-modulator-smoke.XXXXXX")"
cleanup() {
  if [ "$KEEP" = 1 ]; then
    echo "Kept smoke-test workspace: $WORK"
  else
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
pass() { printf '   ok: %s\n' "$*"; }
fail() { printf '   FAILED: %s\n' "$*" >&2; exit 1; }

step "Prerequisites"
for tool in git node pi; do
  command -v "$tool" >/dev/null || fail "$tool is not on PATH"
done
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=19)?0:1)' \
  || fail "Node $(node -v) is too old; Pi requires >= 22.19.0"
pass "node $(node -v), pi $(pi --version 2>/dev/null | tail -1), $(uname -sm)"

export PI_CODING_AGENT_DIR="$WORK/agent"
mkdir -p "$PI_CODING_AGENT_DIR"
PROJECT_DIR="$WORK/project"
mkdir -p "$PROJECT_DIR"

check_flags() {
  local help_out="$1"
  for flag in --modulator-mode --modulator-stack --modulator-engine --modulator-no-review --modulator-profile --modulator-sha256 --modulator-role --modulator-spec; do
    printf '%s\n' "$help_out" | grep -q -- "$flag" || fail "missing expected CLI flag $flag"
  done
}

step "1. pi -e ./extensions/modulator.ts --help registers all v2 and v1-compat modulator flags"
HELP_E="$(cd "$REPO_DIR" && pi --offline --no-extensions -e ./extensions/modulator.ts --help 2>&1)"
check_flags "$HELP_E"
pass "all 8 flags registered (--modulator-mode, --modulator-stack, --modulator-engine, --modulator-no-review, --modulator-profile, --modulator-sha256, --modulator-role, --modulator-spec)"

step "2. pi install <abs-path-to-repo> installs cleanly and appears in pi list"
pi install "$REPO_DIR" > "$WORK/install.log" 2>&1 || { cat "$WORK/install.log"; fail "pi install $REPO_DIR"; }
LIST_OUT="$(pi list 2>&1)"
printf '%s\n' "$LIST_OUT" | grep -q "$REPO_DIR" || { printf '%s\n' "$LIST_OUT"; fail "pi list did not show $REPO_DIR"; }
HELP_INSTALLED="$(cd "$PROJECT_DIR" && pi --offline --help 2>&1)"
check_flags "$HELP_INSTALLED"
pass "installed cleanly, listed by pi list, and registered CLI flags globally in isolated agentDir"

step "3. Non-interactive load check for the extension and all 4 bundled skills"
(cd "$REPO_DIR" && node --input-type=module -e '
import { readdirSync, realpathSync } from "node:fs";
import { loadHostPi } from "./demo/run-demo.mjs";

const cwd = process.argv[1];
const agentDir = process.argv[2];
const { piAgent } = await loadHostPi();

const loader = new piAgent.DefaultResourceLoader({ cwd, agentDir });
await loader.reload();

const extResult = loader.getExtensions();
if (extResult.errors.length > 0) {
  console.error("Extension load errors:", extResult.errors);
  process.exit(1);
}
const expectedExtension = realpathSync("./extensions/modulator.ts");
const hasModulatorExt = extResult.extensions.some(e => realpathSync(e.path) === expectedExtension);
if (!hasModulatorExt) {
  console.error("extensions/modulator.ts was not loaded from installed package. Loaded:", extResult.extensions.map(e => e.path));
  process.exit(1);
}

const skillResult = loader.getSkills();
const skillErrors = (skillResult.diagnostics ?? []).filter(d => d.severity === "error" || d.type === "error");
if (skillErrors.length > 0) {
  console.error("Skill load errors:", skillErrors);
  process.exit(1);
}
const expectedSkills = ["modulator-spec", "modulator-build", "modulator-review", "modulator-rule"];
const bundledDirs = readdirSync("./pi-skills", { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => d.name)
  .sort();
const sortedExpected = [...expectedSkills].sort();
if (JSON.stringify(bundledDirs) !== JSON.stringify(sortedExpected)) {
  console.error("Bundled skills directory mismatch. Found:", bundledDirs, "Expected:", sortedExpected);
  process.exit(1);
}
const loadedByName = new Map(skillResult.skills.map(s => [s.name, s]));
for (const name of expectedSkills) {
  const skill = loadedByName.get(name);
  if (!skill) {
    console.error(`Missing expected skill ${name}. Loaded:`, [...loadedByName.keys()]);
    process.exit(1);
  }
  if (realpathSync(skill.filePath) !== realpathSync(`./pi-skills/${name}/SKILL.md`)) {
    console.error(`Unexpected filePath for skill ${name}: ${skill.filePath}`);
    process.exit(1);
  }
  if (skill.disableModelInvocation !== true) {
    console.error(`Expected disableModelInvocation=true for skill ${name}`);
    process.exit(1);
  }
}

const ext = extResult.extensions.find(e => e.path.endsWith("extensions/modulator.ts"));
const expectedTools = ["modulator_artifact", "modulator_complete_build", "modulator_complete_review"];
for (const tool of expectedTools) {
  if (!ext.tools.has(tool)) {
    console.error(`Missing expected tool ${tool}. Registered:`, [...ext.tools.keys()]);
    process.exit(1);
  }
}
if (!ext.commands.has("modulator")) {
  console.error("Missing /modulator command");
  process.exit(1);
}
console.log(`Loaded extension (${ext.tools.size} tools, ${ext.flags.size} flags, /modulator) + ${expectedSkills.length} bundled skills: ${expectedSkills.join(", ")}`);
' "$PROJECT_DIR" "$PI_CODING_AGENT_DIR")
pass "extension, tools, flags, /modulator command, and all 4 bundled skills loaded with 0 errors"

step "4. CLI (modulator + pi-modulator alias) discovery, authoring, explain & records data-flow run cleanly in isolated stateDir"
CLI_STATE="$WORK/state"
ln -s "$REPO_DIR/src/cli/modulator.mjs" "$WORK/modulator"
ln -s "$REPO_DIR/src/cli/modulator.mjs" "$WORK/pi-modulator"
EXPLAIN_OUT="$("$WORK/modulator" explain --repo "$PROJECT_DIR" --state-dir "$CLI_STATE" 2>&1)"
printf '%s\n' "$EXPLAIN_OUT" | grep -q "pathguided-universal" || { printf '%s\n' "$EXPLAIN_OUT"; fail "CLI explain missing universal pack"; }
ALIAS_OUT="$("$WORK/pi-modulator" explain --repo "$PROJECT_DIR" --state-dir "$CLI_STATE" 2>&1)"
printf '%s\n' "$ALIAS_OUT" | grep -q "pathguided-universal" || { printf '%s\n' "$ALIAS_OUT"; fail "CLI pi-modulator alias explain failed"; }
DETECTORS_OUT="$("$WORK/modulator" detectors --json 2>&1)"
printf '%s\n' "$DETECTORS_OUT" | grep -q '"rollback_verified"' || { printf '%s\n' "$DETECTORS_OUT"; fail "CLI detectors missing rollback_verified"; }
TRANSFORMS_OUT="$("$WORK/modulator" transforms --json 2>&1)"
printf '%s\n' "$TRANSFORMS_OUT" | grep -q '"compact_output"' || { printf '%s\n' "$TRANSFORMS_OUT"; fail "CLI transforms missing compact_output"; }
FACTS_OUT="$("$WORK/modulator" facts --json 2>&1)"
printf '%s\n' "$FACTS_OUT" | grep -q '"{current}"' || { printf '%s\n' "$FACTS_OUT"; fail "CLI facts missing {current}"; }
"$WORK/modulator" rule init --repo "$PROJECT_DIR" --id smoke-team > "$WORK/rule-init.log" 2>&1 || { cat "$WORK/rule-init.log"; fail "CLI rule init"; }
DIGEST_OUT="$("$WORK/modulator" rule digest "$PROJECT_DIR/.modulator/pack.json" 2>&1)"
printf '%s\n' "$DIGEST_OUT" | grep -q "sha256:" || { printf '%s\n' "$DIGEST_OUT"; fail "CLI rule digest failed"; }
VALIDATE_OUT="$("$WORK/modulator" rule validate "$PROJECT_DIR/.modulator/pack.json" --repo "$PROJECT_DIR" 2>&1)"
printf '%s\n' "$VALIDATE_OUT" | grep -q "VALID:" || { printf '%s\n' "$VALIDATE_OUT"; fail "CLI rule validate failed"; }
DATAFLOW_OUT="$("$WORK/modulator" records data-flow --repo "$PROJECT_DIR" --state-dir "$CLI_STATE" 2>&1)"
printf '%s\n' "$DATAFLOW_OUT" | grep -q "Model Provider Inference" || { printf '%s\n' "$DATAFLOW_OUT"; fail "CLI records data-flow missing inference boundary"; }
pass "CLI (modulator + pi-modulator alias) explain, detectors, transforms, facts, rule init/digest/validate, and records data-flow succeeded"

step "5. pi remove cleans up cleanly"
pi remove "$REPO_DIR" > "$WORK/remove.log" 2>&1 || { cat "$WORK/remove.log"; fail "pi remove $REPO_DIR"; }
if (cd "$PROJECT_DIR" && pi --offline --help 2>&1 | grep -q -- '--modulator-profile'); then
  fail "extension flags still present after pi remove"
fi
pass "removed cleanly"

step "Smoke test passed"
