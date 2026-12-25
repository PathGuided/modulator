"""Link rules to topic-level source locations without joining or copying trial outcomes."""
from collections import defaultdict
from contextlib import closing
from hashlib import sha256
from pathlib import Path
import re
import runpy
import sqlite3


def locations(corpus, expected):
    # Replay exactly the narrow screen, including its one-project-per-document check.
    screen = Path(__file__).resolve().parents[1] / "expansion" / "screen.py"
    _, narrow, _ = runpy.run_path(str(screen))["measure"](corpus)
    leads = defaultdict(set)
    for cue, document, line in corpus.execute("SELECT id,document,line FROM candidates WHERE category='T'"):
        if ("catalog", cue) in expected:
            leads["catalog", cue].add((document, line))
    for cue, results in narrow.items():
        if ("extension", cue) in expected:
            leads["extension", cue] = results.lines

    documents = {}
    for document, digest, body in corpus.execute("SELECT document,sha256,body FROM documents"):
        if not re.fullmatch(r"D[0-9]{4,8}", document) or sha256(body.encode()).hexdigest() != digest:
            raise ValueError("Invalid source identifier or document hash")
        documents[document] = digest, len(body.splitlines())
    for (source, cue), count in expected.items():
        lines = leads[source, cue]
        if not lines or len({doc for doc, _ in lines}) != count:
            raise ValueError(f"Project count mismatch for {source} cue {cue}")
        for document, line in sorted(lines):
            digest, size = documents[document]
            if type(line) is not int or not 1 <= line <= size:
                raise ValueError("Invalid source line")
            yield source, cue, document, digest, line


def link_sources(db, corpus_path, metadata):
    """Add traceability to a results database. Never attach or write the private corpus."""
    expected, rules = {}, []
    for rule, row in metadata.items():
        source, cue = row["source"], row["cue"]
        if source == "existing" and row["pack"] == "python-mypy" and not row["projects"]:
            count = None
        elif source in ("catalog", "extension"):
            count = int(row["projects"])
            if expected.setdefault((source, cue), count) != count:
                raise ValueError(f"Conflicting counts for {cue}")
        else:
            raise ValueError(f"Unknown source for {rule}")
        rules.append((rule, row["pack"], row["technology"], source, cue, count))

    path = corpus_path.resolve(strict=True)
    if any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal")):
        raise ValueError("Use a closed corpus snapshot without sidecar journals")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as corpus:
        corpus.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")
        rows = list(locations(corpus, expected))

    # Store each location once, even when several rules share its topic.
    db.execute("SAVEPOINT source_links")
    try:
        db.execute("""CREATE TABLE rule_topics (
            rule TEXT PRIMARY KEY, pack TEXT NOT NULL, technology TEXT NOT NULL,
            source TEXT NOT NULL, cue TEXT NOT NULL, projects INTEGER)""")
        db.execute("""CREATE TABLE topic_sources (
            source TEXT, cue TEXT, document TEXT, sha256 TEXT NOT NULL, line INTEGER,
            PRIMARY KEY(source, cue, document, line)) WITHOUT ROWID""")
        db.executemany("INSERT INTO rule_topics VALUES (?,?,?,?,?,?)", rules)
        db.executemany("INSERT INTO topic_sources VALUES (?,?,?,?,?)", rows)
        db.execute("""CREATE VIEW rule_sources AS
            SELECT rule, pack, technology, source, cue, projects, document, sha256, line
            FROM rule_topics JOIN topic_sources USING(source, cue)""")
    except Exception:
        db.execute("ROLLBACK TO source_links")
        raise
    finally:
        db.execute("RELEASE source_links")
