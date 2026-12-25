"""Aggregate, offline follow-up on the behavior study. Never print individual records."""
import argparse
from collections import defaultdict
from pathlib import Path
import re
import sqlite3


# These are search cues, including contrary evidence. Keep them separate from
# the original catalog. Each expression runs on one normalized source line.
WRAPPER = r"\b(?:gradlew(?:\.bat)?|gradle wrapper)\b"
ABSENT = r"\b(?:missing|unavailable|not (?:available|checked in|provided|included|present|committed))\b"
TAILWIND = r"\btailwind(?:css| css)?[\s\[\]`/(:@-]*v?"
API = r"\b(?:openapi|swagger)\b"
SPEC = API + r"(?:\.(?:json|yaml|yml)| (?:specification|spec|schema|document|documentation|docs))?"
CLIENT = r"\b(?:client|sdk|type)s?\b"
GENERATE = r"\b(?:re)?generat(?:e|ed|ing)\b"


def near(left, right, distance):
    gap = f".{{0,{distance}}}"
    return f"{left}{gap}{right}|{right}{gap}{left}"


SEARCHES = {
    "Gradle wrapper and common task prefix": (
        r"\bgradlew(?:\.bat)? (?::?[\w.-]+:)*:?(?:assemble|build|bundle|check|clean|compile|"
        r"detekt|install|jacoco|ktlint|lint|run|spotless|test|verify)[\w-]*\b"
    ),
    "Wrapper and use or run cue": r"\b(?:use|run|via|always|prefer|using)\b.{0,48}" + WRAPPER,
    "Wrapper and absence cue": near(WRAPPER, ABSENT, 40),
    "Ruff lint with fixes": r"\bruff check (?:\. )?--fix\b",
    "Ruff preview or explicit no-fix": r"\bruff (?:format (?:\. )?--(?:check|diff)|check (?:\. )?--no-fix)\b",
    "Tailwind 4": TAILWIND + r"4\b",
    "Tailwind 3": TAILWIND + r"3\b",
    "Tailwind 4 and CSS configuration": near(TAILWIND + r"4\b", r"(?:@theme\b|css[- ](?:first|based)\b)", 90),
    "Tailwind config and negative cue": r"\b(?:no|without|never (?:edit|use|add)|do not (?:edit|use|add|create)) (?:a )?`?tailwind\.config\b",
    "OpenAPI and generation": near(API, r"\b(?:auto[- ]?|re)?generat(?:e|es|ed|ing|ion|or)\b", 80),
    "OpenAPI and source of truth": near(API, r"\bsource of truth\b", 50),
    "OpenAPI before a generated cue": SPEC + r"`? (?:(?:is|are) )?(?:automatically )?(?:auto[- ]?)?generated\b",
    "OpenAPI client or type generation": near(API, GENERATE + r".{0,40}" + CLIENT, 50),
}
PAIRS = {
    "Ruff fixes and preview or no-fix": ("Ruff lint with fixes", "Ruff preview or explicit no-fix"),
    "Both Tailwind versions": ("Tailwind 4", "Tailwind 3"),
    "OpenAPI authority and generated cues": ("OpenAPI and source of truth", "OpenAPI before a generated cue"),
}
PATTERNS = {name: re.compile(pattern) for name, pattern in SEARCHES.items()}
ANCHOR = re.compile(r"gradle|ruff|tailwind|openapi|swagger")


class Counts:
    def __init__(self):
        self.projects = set()
        self.lines = set()
        self.wordings = set()

    def add(self, document, number, wording):
        self.projects.add(document)
        self.lines.add((document, number))
        self.wordings.add(wording)

    def values(self):
        return len(self.projects), len(self.lines), len(self.wordings)


def measure(db):
    # A document counts as a project only because this study enforces 1:1.
    docs, projects, hashes = set(), set(), set()
    for key, repo, digest in db.execute("SELECT document,repo,sha256 FROM documents"):
        project = repo.strip().casefold()
        if not project or key in docs or project in projects or digest in hashes:
            raise ValueError("Expected distinct documents, projects and body hashes")
        docs.add(key)
        projects.add(project)
        hashes.add(digest)
    if not docs:
        raise ValueError("Empty study")
    hits = defaultdict(set)
    for document, line in db.execute("SELECT document,line FROM hits"):
        hits[document].add(line)

    narrow = {name: Counts() for name in PATTERNS}
    wide = {name: Counts() for name in PATTERNS}
    eligible = 0
    selected, cited = set(), set()
    sql = "SELECT document,category,first_line,last_line,passage FROM spans"
    for document, category, start, end, passage in db.execute(sql):
        if document not in docs or start < 1 or end < start:
            raise ValueError("Invalid citation")
        cited.add(document)
        keep = (category == "T" and end - start < 8 and
                hits[document].isdisjoint(range(start, end + 1)))
        if keep:
            eligible += 1
            selected.add(document)
        lines = passage.split("\n")
        if len(lines) != end - start + 1:
            raise ValueError("Citation length mismatch")
        for number, line in enumerate(lines, start):
            text = line.casefold()
            if not ANCHOR.search(text):
                continue
            wording = " ".join(text.split())
            for name, pattern in PATTERNS.items():
                if pattern.search(wording):
                    wide[name].add(document, number, wording)
                    if keep:
                        narrow[name].add(document, number, wording)
    return (len(docs), eligible, len(selected), len(cited)), narrow, wide


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, help="Completed, verified behavior.sqlite snapshot")
    path = parser.parse_args().snapshot.resolve()
    if any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal")):
        parser.error("Use a closed snapshot without sidecar journals")
    db = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA temp_store=MEMORY")
        (total, spans, selected, cited), narrow, wide = measure(db)
    finally:
        db.close()
    print(f"{total:,} projects. {spans:,} eligible passages in {selected:,} projects. "
          f"{cited:,} projects with citations overall.\n")
    print("| Same-line cue | Projects | Lines | Wordings | Projects across all citations |")
    print("| --- | ---: | ---: | ---: | ---: |")
    for name, counter in narrow.items():
        n, lines, wordings = counter.values()
        print(f"| {name} | {n} | {lines} | {wordings} | {len(wide[name].projects)} |")

    print("\n| Same project, possibly different lines | Eligible projects | All cited projects |")
    print("| --- | ---: | ---: |")
    for name, (a, b) in PAIRS.items():
        selected_pair = narrow[a].projects & narrow[b].projects
        cited_pair = wide[a].projects & wide[b].projects
        print(f"| {name} | {len(selected_pair)} | {len(cited_pair)} |")


if __name__ == "__main__":
    main()
