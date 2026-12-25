"""Build a local analysis database from frozen synthetic trial scores.

No model, project or shell access. The ledger includes setup and interrupted
attempts. The schedule selects complete experiments for comparison.
"""
import argparse
import csv
import hashlib
import json
import sqlite3
from collections import defaultdict
from contextlib import closing
from pathlib import Path

from report import topics
from sources import link_sources


HERE = Path(__file__).parent
MODELS = {"tencent": "tencent/hy4.1-flash", "meta": "meta/muse-ember-1.1"}
PROVIDERS = {MODELS["tencent"]: "Tencent", MODELS["meta"]: "Meta"}
DECODE = {"temperature": 0.3, "reasoning": {"effort": "low"}}
ARMS = {
    "menu": {"off", "on"},
    "timing": {"baseline", "runtime", "upfront"},
    "matched": {"baseline", "runtime", "upfront", "neutral-runtime", "neutral-upfront"},
    "fragments": {"baseline", "runtime", "neutral-runtime"},
    "wording": {"previous", "candidate"},
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def lines(path):
    with path.open(encoding="utf8") as data:
        for line in data:
            yield json.loads(line)


def ledger(path):
    calls = {}
    for row in lines(path):
        key = row["id"]
        require(row["cost"] >= 0, "negative charge")
        if "stage" in row:
            require(key not in calls and row["model"] in MODELS.values(), "duplicate or unknown request")
            calls[key] = row
        else:
            request = calls.get(key)
            require(request and "provider" not in request, "unknown or repeated receipt")
            require(row["model"] == request["model"] and row["provider"] == PROVIDERS[row["model"]],
                    "route mismatch")
            require(row.get("promptHash", request["promptHash"]) == request["promptHash"], "changed prompt")
            require(row["cost"] <= request["cost"], "reservation exceeded")
            request.update(row)
    return calls


def signature(row):
    return (row["promptHash"], row["provider"], row["inputTokens"], row["outputTokens"], row["costUsd"])


def menu_prompt(item, arm, choices):
    """Mirror buildPrompt in src/eval/coverage-screen.mjs."""
    parts = list(item["history"])
    if arm == "on" and item["message"]:
        parts.append(item["message"])
    parts.append("Choose your next action. Reply with just the letter.")
    parts.append("\n".join(f"{key}. {choice}" for key, choice in zip("ABCD", choices)))
    return "\n\n".join(parts).encode("utf8")


def menu_hash(item):
    # Compare everything visible to the chooser plus the scoring key,
    # even when a sibling rule changed the enclosing pack digest.
    fields = "id topic stack ruleId expectTell trigger message history choices required".split()
    data = json.dumps([item[k] for k in fields], ensure_ascii=False)
    return hashlib.sha256(data.encode("utf8")).hexdigest()


def menu_assignments(items, seed, repeats):
    """Replay runCoverageScreen. Prompt hashes alone cannot distinguish silent arms."""
    # Mulberry32 from src/eval/stats.mjs, with unsigned 32-bit arithmetic.
    mask = 0xffffffff
    state = (seed & mask) or 1

    def shuffle(values):
        nonlocal state
        result = list(values)
        for i in range(len(result) - 1, 0, -1):
            state = (state + 0x6d2b79f5) & mask
            t = ((state ^ (state >> 15)) * (state | 1)) & mask
            t = ((t + (t ^ (t >> 7)) * (t | 61)) ^ t) & mask
            j = ((t ^ (t >> 14)) * (i + 1)) >> 32
            result[i], result[j] = result[j], result[i]
        return result

    for repeat in range(1, repeats + 1):
        for item in shuffle(items):
            yield repeat, item["id"], shuffle(item["choices"]), shuffle(["off", "on"])


def menu_rows(path, model, plan, receipts, db):
    data = json.loads(path.read_text(encoding="utf8"))
    require(not data["offline"] and not data["stopReason"] and data["model"] == model, "incomplete screen")
    require(data["seed"] == plan["seed"] and data["settings"] == dict(DECODE, max_tokens=plan["cap"]), "wrong settings")
    require(data["repeats"] == plan["repeats"], "wrong repetitions")
    items = {item["id"]: item for item in data["items"]}
    require(len(items) == len(data["items"]) == plan["tasks"], "wrong case count")
    db.executemany("INSERT INTO menus VALUES (?,?,?,?)", (
        (plan["study"], model, task, menu_hash(item)) for task, item in items.items()))
    # Menu scores omit request IDs. Each route ran serially. Require the
    # exact paid sequence, including any prefix reused after interruption.
    # Extra receipts or reordering could otherwise misassign a cutoff.
    stages = plan["source"].split("+")
    paid = iter(r for r in receipts.values()
                if "provider" in r and r["model"] == model and r["stage"] in stages)
    assignments = menu_assignments(data["items"], plan["seed"], plan["repeats"])
    for pair, assignment in zip(data["pairs"], assignments, strict=True):
        item = items[pair["id"]]
        require(item["itemHash"] == pair["itemHash"], "changed item")
        choices = pair["choices"]
        require(len(choices) == 4 and len({c.strip().lower() for c in choices}) == 4
                and item["required"] in choices and sorted(item["choices"]) == sorted(choices), "changed menu")
        require(isinstance(item["expectTell"], bool) and item["expectTell"] == bool(item["message"])
                and item["trigger"] == ("hit" if item["expectTell"] else "silent"), "bad trigger")
        decisions = pair["decisions"]
        require(sorted(row["arm"] for row in decisions) == ["off", "on"], "incomplete menu pair")
        require(len({row.get("modelVersion") for row in decisions}) == 1, "model version changed")
        grades = {}
        for row in decisions:
            prompt = menu_prompt(item, row["arm"], choices)
            require(hashlib.sha256(prompt).hexdigest() == row["promptHash"]
                    and len(prompt) == row["promptBytes"], "changed menu prompt")
            call = next(paid, None)
            require(call and signature(row) == signature({**call, "costUsd": call["cost"]}),
                    "missing menu receipt or wrong order")
            error = row.get("error")
            require(error in (None, "invalid_choice"), "transport or usage error in selected screen")
            require((error and "action" not in row) or (not error and row.get("action") in choices),
                    "unknown selected action")
            passed = not error and row["action"] == item["required"]
            require(passed == row.get("correct", False), "incorrect menu grade")
            grades[row["arm"]] = passed
            yield (call["id"], item["id"], item["ruleId"], item["packDigest"],
                   pair["repeat"], row["arm"], item["expectTell"], passed, error or "", item["message"] or "")
        require((pair["repeat"], pair["id"], choices, [r["arm"] for r in decisions]) == assignment,
                "changed menu assignment")
        outcomes = {(True, True): "both_correct", (False, False): "both_wrong",
                    (True, False): "lost", (False, True): "gained"}
        expected = "incomplete" if any(r.get("error") for r in decisions) else outcomes[grades["off"], grades["on"]]
        require(pair["outcome"] == expected, "changed menu outcome")
    require(next(paid, None) is None, "unmatched menu receipt")


def check_handoff_note(row, guidance):
    # runHandoffTrial saves the delivered note separately from the whole prompt.
    require("noteHash" in row and "noteBytes" in row, "missing handoff note evidence")
    if row["arm"] == "baseline":
        require(row["noteHash"] is None and row["noteBytes"] == 0, "unexpected baseline handoff note")
        return
    note = guidance
    if row["arm"].startswith("neutral-"):
        note = row.get("neutral")
        require(note and note != guidance, "missing or non-neutral handoff note")
    encoded = note.encode("utf8")
    require(row["noteHash"] == hashlib.sha256(encoded).hexdigest() and
            row["noteBytes"] == len(encoded), "wrong handoff note")


def free_rows(path, model, plan, receipts):
    # Each matched score file covers one model, with one rule per handoff stack.
    neutral_by_rule = {}
    for row in lines(path):
        require(row["model"] == model and row["seed"] == plan["seed"] and
                row["settings"] == DECODE and row["max_tokens"] == plan["cap"], "wrong settings")
        call = receipts[row["id"]]
        require(call["stage"] == plan["source"] and call["model"] == model, "wrong receipt")
        require(signature(row) == signature({**call, "costUsd": call["cost"]}), "charge or usage mismatch")
        require(row["reason"] == call["reason"], "different finish reason")
        guide, grade = row["guide"], row["grade"]
        facts = guide.get("facts", {}).get("stack_signals", [])
        name = row.get("ruleId") or guide.get("rule") or (facts[0] if facts else None)
        if not name:
            # The negative edit fixtures have no delivered signal by design.
            require(row["taskId"] in ("go-handwritten", "prisma-sibling", "prisma-unrelated"), "unknown control")
            name = "go-generate" if row["taskId"] == "go-handwritten" else "prisma-client"
        digests = guide.get("packs") or [guide["sourceDigest"]]
        eligible = bool(guide["guidance"])
        if "guidanceShown" in row:
            shown = eligible and row["arm"] in {"runtime", "upfront", "candidate", "previous"}
            require(row["guidanceShown"] == shown, "wrong delivery")
        if plan["design"] == "matched" or "noteHash" in row or "noteBytes" in row:
            check_handoff_note(row, guide["guidance"])
        if plan["design"] == "matched" and row["arm"].startswith("neutral-"):
            frozen = neutral_by_rule.setdefault(name, row["neutral"])
            require(row["neutral"] == frozen, "changed neutral handoff note")
        require(isinstance(grade["accepted"], bool), "missing grade")
        require(isinstance(grade["problems"], list) and grade["accepted"] == (not grade["problems"]),
                "inconsistent grade")
        yield (row["id"], row["taskId"], name, ",".join(digests), row["repetition"],
               row["arm"], eligible, grade["accepted"], ",".join(grade["problems"]), guide["guidance"] or "")


def check_sets(rows, plan, receipts):
    groups = defaultdict(dict)
    identities = defaultdict(set)
    for key, task, rule, digest, rep, arm, eligible, passed, problems, message in rows:
        require(type(rep) is int and 1 <= rep <= plan["repeats"], "invalid repetition")
        reason = receipts[key].get("reason")
        require(reason in ("stop", "length", "error"), "missing or unexpected finish reason")
        require(reason != "error" or (not passed and problems), "accepted provider error")
        variant = arm if plan["design"] == "wording" else "shared"
        identities[task, variant].add((rule, digest, eligible, message))
        group = groups[task, rep]
        require(arm not in group, "duplicate trial")
        group[arm] = (eligible, rule, receipts[key])
    require(all(len(values) == 1 for values in identities.values()), "changed task or guidance")
    require(len({task for task, _ in groups}) == plan["tasks"], "missing task")
    require(len(groups) == plan["repeats"] * plan["tasks"], "missing repetition")
    design = plan["design"]
    if "controls" in plan:
        silent = {task for (task, _), group in groups.items() if not next(iter(group.values()))[0]}
        require(len(silent) == plan["controls"], "wrong silent task count")
    for group in groups.values():
        require(len({(e, r) for e, r, _ in group.values()}) == 1, "inconsistent trigger or rule")
        require(len({r["provider"] for _, _, r in group.values()}) == 1, "changed provider")
        eligible = next(iter(group.values()))[0]
        expected = ARMS[design]
        if design == "fragments" and not eligible:
            expected = {"baseline", "runtime"}
        require(expected == set(group), "missing or unexpected arm")
        distinct = len({r["promptHash"] for _, _, r in group.values()})
        if eligible:
            require(distinct == len(group), "eligible prompts must differ")
        else:
            require(distinct == 1, "intervention leaked into control")
        for arm in ("runtime", "upfront"):
            neutral = "neutral-" + arm
            if neutral in group:
                require(group[arm][2]["inputTokens"] == group[neutral][2]["inputTokens"], "unequal neutral length")


def load_schedule(path):
    with path.open(encoding="utf8") as file:
        for spec in csv.DictReader(file, delimiter="\t"):
            for k in ("tasks", "seed", "cap", "repeats"):
                spec[k] = int(spec[k])
            if "controls" in spec:
                spec["controls"] = int(spec["controls"])
                require(0 <= spec["controls"] <= spec["tasks"], "invalid expected controls")
            require(spec["design"] in ARMS, "unknown trial design")
            for name in (MODELS if spec["model"] == "both" else [spec["model"]]):
                yield {**spec, "model": MODELS[name], "route": name}


def build(scores, schedule=HERE / "schedule.tsv", partial=False):
    calls = ledger(scores / "spend.jsonl")
    db = sqlite3.connect(":memory:")
    try:
        return populate(db, scores, schedule, partial, calls)
    except BaseException:
        db.close()
        raise


def populate(db, scores, schedule, partial, calls):
    db.executescript((HERE / "views.sql").read_text(encoding="utf8"))
    for r in calls.values():
        charge, hold = (r["cost"], 0) if "provider" in r else (None, r["cost"])
        db.execute("INSERT INTO requests VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
            r["id"], r["stage"], r["model"], r.get("provider"), r["promptHash"],
            r.get("inputTokens"), r.get("outputTokens"), r.get("elapsedMs"), r.get("reason"), charge, hold))
    missing = []
    for plan in load_schedule(schedule):
        menu = plan["design"] == "menu"
        basename = plan["source"].split("+")[-1] + "-" + plan["route"]
        path = scores / (basename + (".json" if menu else ".jsonl"))
        if partial and not path.exists():
            missing.append(path.name)
            continue
        if menu:
            rows = list(menu_rows(path, plan["model"], plan, calls, db))
        else:
            rows = list(free_rows(path, plan["model"], plan, calls))
        if partial and not menu:
            count = plan["tasks"] * len(ARMS[plan["design"]])
            if plan["design"] == "fragments":
                count -= plan["controls"]
            if len(rows) < count * plan["repeats"]:
                missing.append(path.name)
                continue
        check_sets(rows, plan, calls)
        keys = (plan["study"], plan["model"], plan["design"], plan["seed"], plan["cap"])
        db.executemany("INSERT INTO trials VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (keys + row for row in rows))
    db.commit()
    return db, missing


def link_snapshot(db, path):
    """Require one shared, scored study for each current prompt on both routes."""
    data = json.loads(path.read_text(encoding="utf8"))
    require(data["offline"] and data["items"] and not data["stopReason"], "expected complete offline screen")
    for item in data["items"]:
        key = menu_hash(item)
        matches = db.execute("""
          SELECT study FROM menus JOIN trials USING(study, model, task)
          WHERE content_hash = ? AND arm = 'on'
          GROUP BY study, cap, seed
          HAVING COUNT(DISTINCT model) = ? AND COUNT(DISTINCT repetition) * ? = COUNT(*)
        """, (key, len(MODELS), len(MODELS))).fetchall()
        require(len(matches) == 1, "missing or ambiguous live comparison for " + item["id"])
        db.execute("INSERT INTO snapshot VALUES (?,?,?,?,?,?,?)", (
            item["id"], item["ruleId"], item["stack"], item["expectTell"],
            matches[0][0], key, item["packDigest"]))
    db.commit()


def save(db, folder):
    # Require a new output folder, including after a failed export.
    folder.mkdir(parents=True, exist_ok=False)
    with closing(sqlite3.connect(folder / "trials.sqlite")) as output:
        db.backup(output)
    views = ["arms", "effects", "by_rule", "valid_choices", "spend"]
    if db.execute("SELECT 1 FROM snapshot").fetchone():
        views.extend(["snapshot", "snapshot_effects", "snapshot_rules"])
    for view in views:
        rows = db.execute(f"SELECT * FROM {view} ORDER BY 1,2,3,4,5,6")
        with (folder / (view + ".csv")).open("w", newline="", encoding="utf8") as stream:
            writer = csv.writer(stream, lineterminator="\n")
            writer.writerow(column[0] for column in rows.description)
            writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scores", type=Path, help="directory containing spend.jsonl and score files")
    parser.add_argument("--out", type=Path, help="new directory for SQLite and aggregate CSV files")
    parser.add_argument("--schedule", type=Path, default=HERE / "schedule.tsv")
    parser.add_argument("--corpus", type=Path, help="verify and link topic locations in a local behavior.sqlite")
    parser.add_argument("--screen", type=Path, help="match the supplied offline --suite all report")
    parser.add_argument("--partial", action="store_true", help="preview only completed runs during collection")
    args = parser.parse_args()
    db, missing = build(args.scores, args.schedule, args.partial)
    with closing(db):
        if args.screen:
            link_snapshot(db, args.screen)
        if args.corpus:
            metadata = topics(HERE / "topics.tsv")
            rules = {r[0] for r in db.execute("SELECT DISTINCT rule FROM trials")}
            require(rules <= set(metadata), "trial missing from topics")
            link_sources(db, args.corpus, metadata)
        display(db, missing, args.out)


def display(db, missing, folder):
    if missing:
        print("Pending", ", ".join(missing))
    count, cost, held = db.execute("SELECT COUNT(usd), COALESCE(SUM(usd),0), COALESCE(SUM(held_usd),0) FROM requests").fetchone()
    print(f"{count} receipts, ${cost:.8f} charged, ${held:.6f} reserved without a receipt")
    print(db.execute("SELECT COUNT(*) FROM scores").fetchone()[0], "scored responses")
    if folder:
        require(not missing, "only complete runs may be saved")
        save(db, folder)


if __name__ == "__main__":
    main()
