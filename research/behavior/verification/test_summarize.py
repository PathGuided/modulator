"""Run with python3 -B -m unittest discover -s research/behavior/verification."""
import hashlib
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path


from summarize import DECODE, MODELS, build, check_sets, ledger, link_snapshot, menu_hash, menu_prompt, save


class ScoreFixture(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.plan = self.root / "schedule.tsv"
        self.plan.write_text("study\tsource\tmodel\tdesign\ttasks\trepeats\tseed\tcap\n"
                             "test\ttest\ttencent\tmatched\t1\t1\t12\t8000\n", encoding="utf8")
        self.model = MODELS["tencent"]
        self.log, self.rows = [], []
        for arm in ["baseline", "runtime", "neutral-runtime", "upfront", "neutral-upfront"]:
            trial = dict(id=arm, model=self.model, promptHash=arm)
            self.log.append(dict(**trial, stage="test", cost=.01))
            record = dict(**trial, inputTokens=100, outputTokens=5, provider="Tencent", costUsd=.001)
            self.log.append(dict(**record, elapsedMs=50, cost=.001, reason="stop"))
            passed = arm in ("runtime", "neutral-upfront")
            note = b"" if arm == "baseline" else b"Monday." if arm.startswith("neutral-") else b"Review."
            self.rows.append(dict(**record, taskId="cart", arm=arm, repetition=1, seed=12, max_tokens=8000, settings=DECODE, reason="stop",
                                  neutral="Monday.", noteBytes=len(note),
                                  noteHash=hashlib.sha256(note).hexdigest() if note else None,
                                  grade=dict(accepted=passed, problems=[] if passed else ["wrong-scope"]),
                                  guide=dict(rule="cart-review", sourceDigest="test", guidance="Review.")))

    def write(self, file, records):
        path = self.root / file
        path.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf8")
        return path

    def run_scores(self, partial=False):
        self.write("spend.jsonl", self.log)
        self.write("test-tencent.jsonl", self.rows)
        db, missing = build(self.root, self.plan, partial)
        self.addCleanup(db.close)
        return db, missing


class VerificationTest(ScoreFixture):
    # python3 -B -m unittest discover -s research/behavior/verification -k handoff
    def test_handoff_rejects_swapped_neutral_and_runtime_notes(self):
        self.run_scores()
        self.rows[1]["arm"], self.rows[2]["arm"] = "neutral-runtime", "runtime"
        with self.assertRaisesRegex(ValueError, "handoff note"):
            self.run_scores()

    def test_neutral_handoff_requires_its_recorded_note_and_size(self):
        self.rows[2]["neutral"] = "Sunday."
        with self.assertRaisesRegex(ValueError, "wrong handoff note"):
            self.run_scores()
        self.rows[2]["neutral"] = "Monday."
        self.rows[2].pop("noteBytes")
        self.rows[2].pop("noteHash")
        with self.assertRaisesRegex(ValueError, "missing handoff note"):
            self.run_scores()

    # python3 -B -m unittest discover -s research/behavior/verification -k handoff_rejects_changed
    def test_handoff_rejects_changed_neutral_even_with_matching_hash_and_size(self):
        self.rows[2].update(neutral="Sunday.", noteHash=hashlib.sha256(b"Sunday.").hexdigest())
        with self.assertRaisesRegex(ValueError, "changed neutral handoff note"):
            self.run_scores()

    def test_handoff_rejects_passing_grade_with_problems(self):
        self.rows[1]["grade"]["problems"] = ["premature-finish"]
        with self.assertRaisesRegex(ValueError, "inconsistent grade"):
            self.run_scores()

    def test_timing_pairs_use_the_corresponding_neutral_and_keep_all_costs(self):
        self.log.append(dict(id="retry", model=self.model, stage="test", cost=.01, promptHash="first"))
        db, missing = self.run_scores()
        self.assertEqual(missing, [])
        self.assertEqual(db.execute("SELECT receipts, usd, held_usd FROM spend").fetchone(), (5, .005, .01))
        rows = db.execute("SELECT treatment, gains, losses FROM effects WHERE reference LIKE 'neutral-%'")
        self.assertEqual(set(rows), {("runtime", 1, 0), ("upfront", 0, 1)})
        self.assertIsNone(db.execute("SELECT usd_per_pass FROM arms WHERE arm = 'baseline'").fetchone()[0])
        save(db, self.root / "exports")
        with closing(sqlite3.connect(self.root / "exports/trials.sqlite")) as stored:
            self.assertEqual(stored.execute("SELECT COUNT(*) FROM scores").fetchone()[0], 5)
        with self.assertRaises(FileExistsError):
            save(db, self.root / "exports")

    def test_different_lengths_or_changed_receipts_cannot_be_compared(self):
        self.rows[2]["inputTokens"] = 101
        with self.assertRaisesRegex(ValueError, "charge or usage mismatch"):
            self.run_scores()
        self.log[5]["inputTokens"] = 101
        with self.assertRaisesRegex(ValueError, "unequal neutral length"):
            self.run_scores()

    def test_only_complete_distinct_treatments_are_accepted(self):
        self.log[1]["reason"] = self.rows[0]["reason"] = "error"
        db, _ = self.run_scores()
        self.assertEqual(db.execute("SELECT SUM(provider_errors) FROM arms").fetchone()[0], 1)
        self.log[1]["reason"] = self.rows[0]["reason"] = ""
        with self.assertRaisesRegex(ValueError, "finish reason"):
            self.run_scores()
        self.log[1]["reason"] = self.rows[0]["reason"] = "stop"
        self.rows[1]["promptHash"] = self.log[2]["promptHash"] = self.log[3]["promptHash"] = "baseline"
        with self.assertRaisesRegex(ValueError, "eligible prompts"):
            self.run_scores()
        self.rows[1]["repetition"] = 1.5
        with self.assertRaisesRegex(ValueError, "invalid repetition"):
            self.run_scores()

    def test_missing_duplicate_and_reused_receipts(self):
        self.rows.pop()
        with self.assertRaisesRegex(ValueError, "missing or unexpected arm"):
            self.run_scores()
        db, missing = self.run_scores(partial=True)
        self.assertEqual(missing, ["test-tencent.jsonl"])
        self.assertEqual(db.execute("SELECT COUNT(*) FROM trials").fetchone()[0], 0)
        self.rows.append(self.rows[-1])
        with self.assertRaisesRegex(ValueError, "duplicate trial"):
            self.run_scores()
        with self.assertRaisesRegex(ValueError, "repeated receipt"):
            ledger(self.write("repeat.jsonl", self.log + [self.log[-1]]))

    def test_changed_wording_or_accidental_delivery_invalidates_the_pair(self):
        self.rows[0]["guide"]["guidance"] = "Different."
        with self.assertRaisesRegex(ValueError, "changed task or guidance"):
            self.run_scores()
        self.rows[0]["guidanceShown"] = True
        with self.assertRaisesRegex(ValueError, "wrong delivery"):
            self.run_scores()

    def test_snapshot_requires_the_same_decisions_on_both_routes(self):
        item = dict(id="price", topic="check", stack="shop", ruleId="discount", expectTell=True,
                    trigger="hit", message="Check.", history=["Apply the discount."],
                    choices=list("abcd"), required="a", packDigest="latest")
        snapshot = self.root / "offline.json"
        report = dict(offline=True, items=[item], stopReason=None)
        snapshot.write_text(json.dumps(report), encoding="utf8")
        db, _ = self.run_scores()
        for i, model in enumerate(MODELS.values()):
            db.execute("INSERT INTO menus VALUES (?,?,?,?)", ("offer", model, "price", menu_hash(item)))
            db.execute("INSERT INTO requests (id,stage,model,prompt_hash,held_usd) VALUES (?,?,?,?,0)",
                       (str(i), "offer", model, "test"))
            db.execute("""INSERT INTO trials VALUES
                ('offer',?,'menu',8,100,?,'price','discount','older',1,'on',1,1,'','Check.')""", (model, str(i)))
            if i == 0:
                with self.assertRaisesRegex(ValueError, "missing or ambiguous"):
                    link_snapshot(db, snapshot)
        item["message"] = "A different instruction."
        snapshot.write_text(json.dumps(report), encoding="utf8")
        with self.assertRaisesRegex(ValueError, "missing or ambiguous"):
            link_snapshot(db, snapshot)
        item["message"] = "Check."
        snapshot.write_text(json.dumps(report), encoding="utf8")
        link_snapshot(db, snapshot)
        self.assertEqual(db.execute("SELECT task,study,pack_digest FROM snapshot").fetchall(),
                         [("price", "offer", "latest")])

    def test_silent_control_must_have_identical_prompt_hashes(self):
        rows = [(name, "cart", "cart-review", "digest", 1, name, False, True, "", "")
                for name in ("off", "on")]
        calls = {name: dict(provider="demo", promptHash=name, reason="stop") for name in ("off", "on")}
        plan = dict(design="menu", repeats=1, tasks=1)
        with self.assertRaisesRegex(ValueError, "leaked"):
            check_sets(rows, plan, calls)
        calls["on"]["promptHash"] = "off"
        check_sets(rows, plan, calls)

    def menu_report(self, silent=False):
        self.plan.write_text("study\tsource\tmodel\tdesign\ttasks\trepeats\tseed\tcap\n"
                             "test\ttest+second\ttencent\tmenu\t1\t1\t12\t8000\n", encoding="utf8")
        self.log = self.log[:4]
        self.log[1]["reason"] = "length"
        self.log[2]["stage"] = "second"
        # runCoverageScreen with seed 12 shuffles a single case into this order.
        menu = ["third", "fourth", "first", "second"]
        item = dict(id="cart", stack="shop", topic="cart", choices=["first", "second", "third", "fourth"],
                    required="first", ruleId="cart-review", itemHash="hash", packDigest="pack",
                    trigger="silent" if silent else "hit", expectTell=not silent,
                    history=["Pick an action."], message=None if silent else "Check.")
        for i, arm in enumerate(["off", "on"]):
            prompt = menu_prompt(item, arm, menu)
            for call in self.log[2*i:2*i+2]:
                call.update(promptHash=hashlib.sha256(prompt).hexdigest(), promptBytes=len(prompt))
        decisions = [dict(self.log[1], arm="off", error="invalid_choice"),
                     dict(self.log[3], arm="on", action="first", correct=True)]
        report = dict(offline=False, stopReason=None, seed=12, settings=dict(DECODE, max_tokens=8000), model=self.model,
                      repeats=1, items=[item], pairs=[dict(id="cart", repeat=1, choices=menu,
                                                         itemHash="hash", decisions=decisions, outcome="incomplete")])
        path = self.root / "second-tencent.json"
        path.write_text(json.dumps(report), encoding="utf8")
        return path, report, decisions

    # python3 -B -m unittest discover -s research/behavior/verification -k silent_menu
    def test_silent_menu_rejects_reversed_arms_with_identical_prompts(self):
        path, report, decisions = self.menu_report(silent=True)
        db, _ = self.run_scores()
        self.assertEqual(db.execute("SELECT gains, losses FROM effects").fetchone(), (1, 0))
        decisions[0]["arm"], decisions[1]["arm"] = "on", "off"
        path.write_text(json.dumps(report), encoding="utf8")
        with self.assertRaisesRegex(ValueError, "menu assignment"):
            self.run_scores()

    def test_rule_summary_distinguishes_invalid_pairs_and_repeated_misses(self):
        self.menu_report()
        db, _ = self.run_scores()
        db.execute("INSERT INTO snapshot VALUES ('cart','cart-review','shop',1,'test','hash','pack')")
        # The first pair has an invalid choice. Add two valid gains, one
        # common error and a regression on repeated draws of the same task.
        for rep, (before, after) in enumerate([(0, 1), (0, 1), (0, 0), (1, 0)], 2):
            for arm, passed in (("off", before), ("on", after)):
                key = arm + str(rep)
                db.execute("""INSERT INTO requests (id,stage,model,prompt_hash,reason,held_usd)
                    VALUES (?,'test',?,'hash','stop',0)""", (key, self.model))
                db.execute("""INSERT INTO trials VALUES
                    ('test',?,'menu',12,8000,?,'cart','cart-review','pack',?,?,1,?,'','Check.')""",
                           (self.model, key, rep, arm, passed))
        row = db.execute("""SELECT tasks, attempts, invalid_menu_pairs, valid_pairs, tasks_with_unguided_miss,
                          unguided_misses, guided_misses, gains, losses, both_missed FROM snapshot_rules""")
        self.assertEqual(row.fetchall(), [(1, 5, 1, 4, 1, 3, 2, 2, 1, 1)])
        db.execute("UPDATE trials SET eligible=0")
        db.execute("UPDATE snapshot SET eligible=0")
        self.assertEqual(db.execute("SELECT COUNT(*) FROM snapshot_rules").fetchone()[0], 0)

    def test_interrupted_screen_reuses_only_verified_receipts_and_counts_cutoffs(self):
        path, report, decisions = self.menu_report()
        db, _ = self.run_scores()
        self.assertEqual(db.execute("SELECT gains, pairs_with_cutoffs, invalid_menu_pairs FROM effects").fetchone(),
                         (1, 1, 1))
        self.assertEqual(db.execute("SELECT COUNT(*) FROM valid_choices").fetchone()[0], 0)
        decisions[0]["arm"], decisions[1]["arm"] = "on", "off"
        path.write_text(json.dumps(report), encoding="utf8")
        with self.assertRaisesRegex(ValueError, "changed menu prompt"):
            self.run_scores()
        decisions[0]["arm"], decisions[1]["arm"] = "off", "on"
        path.write_text(json.dumps(report), encoding="utf8")
        self.log.extend(dict(r, id="another") for r in self.log[:2])
        with self.assertRaisesRegex(ValueError, "unmatched menu receipt"):
            self.run_scores()
        del self.log[-2:]
        self.log[0]["promptHash"] = "another-request"
        with self.assertRaisesRegex(ValueError, "changed prompt"):
            self.run_scores()
        self.log[1].pop("promptHash")
        with self.assertRaisesRegex(ValueError, "missing menu receipt"):
            self.run_scores()
