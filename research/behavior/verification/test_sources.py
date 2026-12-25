"""Synthetic corpus fixtures for the optional source index."""
from contextlib import closing
from hashlib import sha256
from pathlib import Path
import sqlite3
import tempfile
import unittest

from sources import link_sources


class SourceTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "behavior.sqlite"
        body = "private instruction\n./gradlew test\n./gradlew check"
        self.digest = sha256(body.encode()).hexdigest()
        with closing(sqlite3.connect(self.path)) as corpus:
            corpus.executescript("""
                CREATE TABLE documents(document,repo,sha256,body);
                CREATE TABLE spans(document,category,first_line,last_line,passage);
                CREATE TABLE hits(document,line);
                CREATE TABLE candidates(id,document,line,category);
                INSERT INTO candidates VALUES('go-generate','D0001',1,'T'),('go-generate','D0001',2,'U');
                INSERT INTO hits VALUES('D0001',1);
            """)
            corpus.execute("INSERT INTO documents VALUES ('D0001','private/repo',?,?)", (self.digest, body))
            corpus.executemany("INSERT INTO spans VALUES('D0001','T',?,?,?)", [
                (1, 3, body), (2, 2, './gradlew test')])
            corpus.commit()
        go = dict(pack="go", technology="Go", source="catalog", cue="go-generate", projects="1")
        self.metadata = {
            "go-generate": go, "go-generated-edit": go,
            "gradle-wrapper": dict(pack="gradle", technology="Gradle", source="extension",
                                   cue="Gradle wrapper and common task prefix", projects="1"),
            "mypy-untyped-import": dict(pack="python-mypy", technology="mypy", source="existing",
                                        cue="Existing type-checking pack", projects=""),
        }
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)

    def test_cues_link_to_exact_lines_without_private_content_or_outcomes(self):
        link_sources(self.db, self.path, self.metadata)
        self.assertEqual(self.db.execute("SELECT count(*) FROM topic_sources").fetchone()[0], 2)
        self.assertEqual(self.db.execute("SELECT projects FROM rule_topics WHERE source='existing'").fetchone(), (None,))
        rows = self.db.execute("SELECT rule,document,sha256,line FROM rule_sources ORDER BY rule")
        self.assertEqual(rows.fetchall(), [
            ("go-generate", "D0001", self.digest, 1), ("go-generated-edit", "D0001", self.digest, 1),
            ("gradle-wrapper", "D0001", self.digest, 2)])
        self.assertNotIn("private", "\n".join(self.db.iterdump()))

    def test_mismatched_count_or_changed_body_leaves_no_partial_links(self):
        self.metadata["gradle-wrapper"]["projects"] = "2"
        with self.assertRaisesRegex(ValueError, "count mismatch"):
            link_sources(self.db, self.path, self.metadata)
        self.metadata["gradle-wrapper"]["projects"] = "1"
        with closing(sqlite3.connect(self.path)) as corpus:
            corpus.execute("UPDATE documents SET body='changed'")
            corpus.commit()
        with self.assertRaisesRegex(ValueError, "document hash"):
            link_sources(self.db, self.path, self.metadata)
        self.assertEqual(self.db.execute("SELECT count(*) FROM sqlite_master").fetchone(), (0,))
