"""Offline discovery and audit. Data never becomes a rule, a path or a command."""
import argparse
import bisect
import collections
import csv
import gzip
import hashlib
import json
import re
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent
CATEGORIES = "UTOP"
CUE = re.compile(
    r"\b(?:avoid|do not|don't|never|always|must|should|prefer|required|forbidden|only|"
    r"before|after|instead|use|keep|cannot|first|verify|ensure|run|check|read|"
    r"write|inspect|add|skip|without|no|stop|ask|need to|prefer\w*)\b"
    r"|不要|不得|避免|优先|禁止|必须|请|务必|必ず|禁止|нельзя|необходимо",
    re.I,
)
NEGATIVE = re.compile(
    r"\b(?:do not|don['’]t|never|must not|avoid|forbidden|cannot|no)\b|禁止|不得|不要|нельзя", re.I
)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def lines(path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as f:
        for line in f:
            yield json.loads(line)


def documents(path):
    for item in lines(path):
        key, body = item["document"], item["body"]
        if not re.fullmatch(r"D[0-9]{4,8}", key) or not body.strip():
            raise ValueError(f"Bad document {key!r}")
        if "sha256" in item and item["sha256"] != digest(body):
            raise ValueError(f"Digest mismatch for {key}")
        yield item


def render(key, body):
    content = "\n".join(f"{i} {s}" for i, s in enumerate(body.splitlines(), 1) if s.strip())
    return f"FILE {key}\n{content}\nEND {key}\n"


def requests(source, output):
    docs, hashes = {}, {}
    for item in documents(source):
        key = item["document"]
        if key in docs:
            raise ValueError(f"Duplicate ID {key}")
        docs[key] = item["body"]
        hashes[key] = digest(item["body"])
    with output.open("x", encoding="utf-8") as f:
        group, size = {}, 0

        def emit():
            packet = {"ids": list(group), "sha256": {k: hashes[k] for k in group},
                      "input": "".join(group.values())}
            f.write(json.dumps(packet) + "\n")

        for key in sorted(docs, key=digest):
            part = render(key, docs[key])
            length = len(part.encode())
            if group and (size + length > 105000 or len(group) >= 28):
                emit()
                group, size = {}, 0
            group[key] = part
            size += length
        if group:
            emit()


def catalog():
    with (HERE / "catalog.tsv").open(encoding="utf-8") as f:
        return list(csv.DictReader(f, delimiter="\t"))


def reads(path):
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


def create(path):
    path.touch(exist_ok=False)
    return sqlite3.connect(path)


def matches(parts, probes, patterns):
    # Preserve Python line numbering even with CRLF and Unicode separators.
    text = "\n".join(parts)
    breaks = [i for i, char in enumerate(text) if char == "\n"]
    for category in CATEGORIES:
        for probe in probes:
            if probe["class"] != category:
                continue
            code = probe["id"]
            seen = set()
            for match in patterns[code].finditer(text):
                index = bisect.bisect_left(breaks, match.start())
                if index in seen:
                    continue
                seen.add(index)
                yield code, index


def scan(source, output):
    db = create(output)
    db.executescript("""
    CREATE TABLE documents(document TEXT PRIMARY KEY, repo TEXT, path TEXT, url TEXT,
        sha256 TEXT UNIQUE, body TEXT);
    CREATE TABLE catalog(id TEXT PRIMARY KEY, category TEXT, technology TEXT,
        hypothesis TEXT, event TEXT, action TEXT, proposed_check TEXT, terms TEXT);
    CREATE TABLE hits(id TEXT, document TEXT, line INTEGER, wording TEXT,
        cue INTEGER, negative INTEGER, PRIMARY KEY (id, document, line));
    """)
    probes = catalog()
    patterns = {p["id"]: re.compile(p["terms"], re.I) for p in probes}
    db.executemany("INSERT INTO catalog VALUES(?,?,?,?,?,?,?,?)", (tuple(p.values()) for p in probes))
    projects = set()
    for doc in documents(source):
        project = doc["repo"].strip().casefold()
        if not project or project in projects:
            raise ValueError(f"Empty or repeated project {project!r}")
        projects.add(project)
        key, body = doc["document"], doc["body"]
        db.execute("INSERT INTO documents VALUES(?,?,?,?,?,?)",
                   (key, doc["repo"], doc["path"], doc.get("url"), digest(body), body))
        readings = {}
        parts = body.splitlines()
        for code, index in matches(parts, probes, patterns):
            if index not in readings:
                q = " ".join(parts[index].casefold().split())
                readings[index] = (digest(q), int(bool(CUE.search(q))), int(bool(NEGATIVE.search(q))))
            db.execute("INSERT INTO hits VALUES(?,?,?,?,?,?)",
                       (code, key, index + 1, *readings[index]))
    if not projects:
        raise ValueError("No projects")
    db.execute("CREATE INDEX by_document ON hits(document, line)")
    db.commit()
    db.close()


def parse(raw, length):
    """Allow empty category markers but never guess a line number or repair an ID."""
    groups = raw.split()
    if groups == ["-"]:
        return []
    if "-" in groups:
        raise ValueError("contradictory no-match")
    spans = set()
    for part in groups:
        if re.fullmatch(r"[UTOP]-?", part):
            continue
        if not re.fullmatch(r"[UTOP][0-9,-]+", part):
            raise ValueError("format")
        for span in part[1:].split(","):
            m = re.fullmatch(r"([0-9]{1,8})(?:-([0-9]{1,8}))?", span)
            if not m:
                raise ValueError("range")
            start, end = int(m[1]), int(m[2] or m[1])
            if not 1 <= start <= end <= length:
                raise ValueError("bounds")
            spans.add((part[0], start, end))
    if not spans:
        raise ValueError("empty")
    return sorted(spans)


def responses(records, lengths, blanks=None):
    """Take the first well-formed complete response for each requested file."""
    accepted, issues = {}, collections.Counter()
    for call in records:
        ids = set(call["ids"])
        if not ids.issubset(lengths):
            raise ValueError("Unknown requested identifier")
        answers = collections.defaultdict(list)
        for line in call["text"].splitlines():
            fields = line.split(maxsplit=1)
            if fields and fields[0] in ids:
                answers[fields[0]].append(fields[1] if len(fields) == 2 else "")
            elif fields:
                issues["unrequested or malformed"] += 1
        for key in sorted(ids):
            if key in accepted:
                continue
            if len(answers[key]) != 1:
                issues["duplicate" if answers[key] else "missing"] += 1
                continue
            try:
                spans = parse(answers[key][0], lengths[key])
                if blanks and any(all(i in blanks[key] for i in range(a, b + 1)) for _, a, b in spans):
                    raise ValueError("blank citation")
                accepted[key] = spans
            except ValueError as error:
                issues[str(error)] += 1
    return accepted, issues


def csv_value(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")):
        return "'" + value
    return value


def export(db, folder, table):
    cursor = db.execute(f"SELECT * FROM {table} ORDER BY 1,2")
    with (folder / (table + ".csv")).open("x", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow([column[0] for column in cursor.description])
        for row in cursor:
            writer.writerow(map(csv_value, row))


def bound_records(path, hashes):
    for call in lines(path):
        ids = call["ids"]
        if not isinstance(ids, list) or not ids or len(ids) != len(set(ids)):
            raise ValueError("Invalid batch identifiers")
        if any(key not in hashes for key in ids) or call.get("sha256") != {k: hashes[k] for k in ids}:
            raise ValueError("Annotation source mismatch")
        yield call


def line_metadata(rows):
    lengths, blanks = {}, {}
    for key, body in rows:
        parts = body.splitlines()
        lengths[key] = len(parts)
        blanks[key] = {i for i, text in enumerate(parts, 1) if not text.strip()}
    return lengths, blanks


def combine(scan_db, annotations, folder):
    """A cited range is a location to inspect, never an instruction to execute."""
    with reads(scan_db) as original:
        lengths, blanks = line_metadata(original.execute("SELECT document,body FROM documents"))
        hashes = dict(original.execute("SELECT document,sha256 FROM documents"))
        accepted, issues = responses(bound_records(annotations, hashes), lengths, blanks)
        missing = sorted(lengths.keys() - accepted.keys())
        if missing:
            raise ValueError(f"Retry {len(missing)} documents, starting with {missing[:10]}")
        folder.mkdir(exist_ok=False)
        db = create(folder / "behavior.sqlite")
        original.backup(db)
    db.executescript("""
    CREATE TABLE spans(document TEXT, category TEXT, first_line INTEGER,
        last_line INTEGER, passage TEXT, PRIMARY KEY(document,category,first_line,last_line));
    CREATE TABLE locations(id TEXT, document TEXT, line INTEGER, shortest_span INTEGER,
        excerpt TEXT, PRIMARY KEY(id,document,line));
    """)
    for key, spans in accepted.items():
        body = db.execute("SELECT body FROM documents WHERE document=?", (key,)).fetchone()[0]
        parts = body.splitlines()
        db.executemany("INSERT INTO spans VALUES(?,?,?,?,?)",
                       ((key, group, a, b, "\n".join(parts[a - 1:b])) for group, a, b in spans))
        for code, number, category in db.execute(
                "SELECT h.id,h.line,c.category FROM hits h JOIN catalog c USING(id) WHERE document=?", (key,)):
            size = min((b - a + 1 for label, a, b in spans if a <= number <= b and category == label),
                       default=None)
            db.execute("INSERT INTO locations VALUES(?,?,?,?,?)",
                       (code, key, number, size, parts[number - 1]))
    db.executescript("""
    CREATE VIEW evidence AS
        SELECT h.id, h.document, h.line, c.category, c.technology, h.cue, h.negative,
               h.wording, l.shortest_span, l.excerpt, d.repo, d.path, d.url
        FROM hits h JOIN catalog c USING(id) JOIN locations l USING(id,document,line)
        JOIN documents d USING(document);
    CREATE VIEW candidates AS SELECT * FROM evidence WHERE shortest_span <= 8;
    CREATE VIEW totals AS
        SELECT c.id, c.category, c.technology, c.hypothesis, c.event, c.action, c.proposed_check,
               count(e.line) AS lines, count(DISTINCT e.document) AS projects,
               count(DISTINCT e.wording) AS wordings,
               count(DISTINCT CASE WHEN shortest_span IS NOT NULL THEN e.document END) AS overlapping_projects,
               count(DISTINCT CASE WHEN shortest_span <= 8 THEN e.document END) AS candidate_projects,
               count(DISTINCT CASE WHEN shortest_span <= 8 THEN e.wording END) AS candidate_wordings
        FROM catalog c LEFT JOIN evidence e ON c.id=e.id GROUP BY c.id;
    CREATE VIEW coverage AS
        SELECT d.document, d.repo, d.path, d.sha256, d.url,
               (SELECT count(*) FROM spans s WHERE s.document=d.document) AS citations,
               (SELECT count(*) FROM hits h WHERE h.document=d.document) AS lexical_hits
        FROM documents d;
    """)
    db.commit()
    for table in ("totals", "candidates", "coverage"):
        export(db, folder, table)
    db.close()
    print(f"{len(accepted)} files. Response issues across attempts: {dict(issues)}")


def verify(path):
    with reads(path) as db:
        if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise ValueError("Database integrity check failed")
        probes = catalog()
        expected_catalog = sorted(tuple(p.values()) for p in probes)
        if db.execute("SELECT * FROM catalog ORDER BY id").fetchall() != expected_catalog:
            raise ValueError("Catalog mismatch")
        patterns = {p["id"]: re.compile(p["terms"], re.I) for p in probes}
        total = spans = hits = 0
        projects = set()
        for k, body, expected, repo in db.execute("SELECT document,body,sha256,repo FROM documents"):
            project = repo.strip().casefold()
            if not project or project in projects:
                raise ValueError(f"Invalid project for {k}")
            projects.add(project)
            total += 1
            if digest(body) != expected:
                raise ValueError(f"Bad body digest for {k}")
            parts = body.splitlines()
            expected_hits = {(code, i + 1) for code, i in matches(parts, probes, patterns)}
            actual = db.execute("SELECT id, line FROM hits WHERE document=?", (k,))
            if set(actual) != expected_hits:
                raise ValueError(f"Probe mismatch for {k}")
            ranges = collections.defaultdict(list)
            for group, a, b, passage in db.execute(
                    "SELECT category,first_line,last_line,passage FROM spans WHERE document=?", (k,)):
                ranges[group].append((a, b))
                if not passage.strip() or group not in set(CATEGORIES) or not 1 <= a <= b <= len(parts) or "\n".join(parts[a - 1:b]) != passage:
                    raise ValueError(f"Invalid citation for {k}")
                spans += 1
            for index, excerpt, wording, category, shortest in db.execute(
                    "SELECT line,excerpt,wording,category,shortest_span FROM evidence WHERE document=?", (k,)):
                sizes = [b - a + 1 for a, b in ranges[category] if a <= index <= b]
                if shortest != min(sizes, default=None):
                    raise ValueError(f"Incorrect annotation overlap for {k}")
                if not 1 <= index <= len(parts) or parts[index - 1] != excerpt:
                    raise ValueError(f"Invalid source line for {k}")
                if digest(" ".join(excerpt.casefold().split())) != wording:
                    raise ValueError(f"Bad wording hash for {k}")
                hits += 1
        if not total:
            raise ValueError("No projects")
        if (spans, hits) != db.execute("SELECT (SELECT count(*) FROM spans), count(*) FROM hits").fetchone():
            raise ValueError("Missing evidence")
    print(f"Verified {total} bodies, {spans} citations and {hits} exact line matches")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    operations = cli.add_subparsers(dest="operation", required=True)
    for fn, arguments in ((requests, ["source", "output"]), (scan, ["source", "output"]),
                          (combine, ["scan_db", "annotations", "folder"]), (verify, ["path"])):
        parser = operations.add_parser(fn.__name__)
        for arg in arguments:
            parser.add_argument(arg, type=Path)
        parser.set_defaults(function=fn)
    args = vars(cli.parse_args())
    args.pop("operation")
    run = args.pop("function")
    run(**args)


if __name__ == "__main__":
    main()
