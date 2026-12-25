"""Focused offline tests using fabricated inputs only."""
import csv
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import study


class StudyTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.source = self.base / "samples.jsonl"
        self.inbox = self.base / "requests.jsonl"
        self.answers = self.base / "answers.jsonl"
        self.db = self.base / "scan.sqlite"
        self.folder = self.base / "report"
        self.records = [
            dict(document="D0001", repo="a/app", path="AGENT.md",
                 body="\n".join(["=Prefer functional programming"] * 6 + ["Run pytest", "Use client SDK"])),
            dict(document="D0002", repo="b/docs", path="AGENTS.md",
                 body="Introduction\r\n\r\n=Prefer functional programming\r\nRun pytest"),
        ]
        self.write(self.source, self.records)

    def write(self, path, items):
        path.write_text("".join(json.dumps(item) + "\n" for item in items), encoding="utf-8")

    def prepare(self):
        study.scan(self.source, self.db)
        study.requests(self.source, self.inbox)
        packet, = study.lines(self.inbox)
        self.assertIn("3 =Prefer functional programming\n4 Run pytest", packet.pop("input"))
        return packet

    def test_categories_overlap_without_a_per_file_cap(self):
        packet = self.prepare()
        self.write(self.answers, [dict(packet, text="D0001 O1,2,3,4,5,6 U7 T7\nD0002 O3 T4")])
        study.combine(self.db, self.answers, self.folder)
        final = self.folder / "behavior.sqlite"
        study.verify(final)
        with sqlite3.connect(final) as db:
            self.assertEqual(db.execute("SELECT projects,wordings,lines,candidate_projects FROM totals "
                                        "WHERE id='functional-design'").fetchone(), (2, 1, 7, 2))
            self.assertEqual(db.execute("SELECT count(*) FROM hits WHERE id='next-boundary'").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM spans WHERE document='D0001' "
                                        "AND first_line=7").fetchone()[0], 2)
            db.execute("DELETE FROM spans WHERE document='D0001' AND category='T'")
        with self.assertRaisesRegex(ValueError, "overlap"):
            study.verify(final)
        with (self.folder / "candidates.csv").open(encoding="utf-8-sig", newline="") as f:
            excerpts = [row["excerpt"] for row in csv.DictReader(f)]
        self.assertIn("'=Prefer functional programming", excerpts)

    def test_untrusted_responses_cannot_invent_spans_or_replace_an_answer(self):
        lengths = {"D0001": 3, "D0002": 5}
        calls = [
            {"ids": ["D0001"], "text": "D0001 O4\nD0002 T1"},
            {"ids": ["D0001"], "text": "D0001 U1\nD0001"},
            {"ids": ["D0001"], "text": "D0001 U1 -"},
            {"ids": ["D0001", "D0002"], "text": "D0001 U1-3 O1 T-\nD0002 -"},
            {"ids": ["D0001"], "text": "D0001 T2"},
        ]
        accepted, issues = study.responses(calls, lengths)
        self.assertEqual(accepted, {"D0001": [("O", 1, 1), ("U", 1, 3)], "D0002": []})
        self.assertEqual(sum(issues.values()), 4)

    def test_missing_or_stale_annotations_fail_before_publishing(self):
        packet = self.prepare()
        self.write(self.answers, [dict(packet, text="D0002 -")])
        with self.assertRaisesRegex(ValueError, "Retry 1"):
            study.combine(self.db, self.answers, self.folder)
        packet["sha256"]["D0001"] = study.digest("replaced")
        self.write(self.answers, [dict(packet, text="D0001 U1\nD0002 -")])
        with self.assertRaisesRegex(ValueError, "source mismatch"):
            study.combine(self.db, self.answers, self.folder)
        self.assertFalse(self.folder.exists())

    def test_ignore_blank_only_citations_and_detect_missing_probe_results(self):
        packet = self.prepare()
        self.write(self.answers, [dict(packet, text="D0001 -\nD0002 O2")])
        with self.assertRaisesRegex(ValueError, "Retry 1"):
            study.combine(self.db, self.answers, self.folder)
        self.write(self.answers, [dict(packet, text="D0001 -\nD0002 O1-3")])
        study.combine(self.db, self.answers, self.folder)
        final = self.folder / "behavior.sqlite"
        with sqlite3.connect(final) as db:
            db.execute("DELETE FROM hits WHERE document='D0002'")
        with self.assertRaisesRegex(ValueError, "Probe mismatch"):
            study.verify(final)

    def test_reject_empty_study(self):
        self.write(self.source, [])
        with self.assertRaisesRegex(ValueError, "No projects"):
            study.scan(self.source, self.db)

    def test_project_counts_require_distinct_projects(self):
        self.records[1]["repo"] = "A/App"
        self.write(self.source, self.records)
        with self.assertRaisesRegex(ValueError, "repeated project"):
            study.scan(self.source, self.db)


if __name__ == "__main__":
    unittest.main()
