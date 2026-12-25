"""Render a portable, offline reader from the exported comparison database."""
import argparse
import csv
import json
import sqlite3
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).parent
CURRENT_RULES = '<a href="snapshot_rules.csv" download>Current rules CSV</a>'


def topics(path):
    result = {}
    with path.open(encoding="utf8") as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            for rule in row.pop("rules").split():
                if rule in result:
                    raise ValueError(f"ambiguous topic for {rule}")
                result[rule] = row
    return result


def payload(db, metadata):
    measures = db.execute("""
      SELECT COUNT(usd), ROUND(COALESCE(SUM(usd),0), 8), ROUND(COALESCE(SUM(held_usd),0), 6),
             (SELECT COUNT(*) FROM trials) FROM requests
    """).fetchone()
    rows = db.execute("""
      SELECT rule, study, model, reference, treatment, eligible, cap, design, task,
             reference_text, treatment_text, COUNT(*), SUM(before), SUM(after),
             SUM(gain), SUM(loss), SUM(cutoff), SUM(invalid_menu),
             SUM(extra_input_tokens), ROUND(SUM(extra_usd), 10),
             GROUP_CONCAT(NULLIF(before_problems, ''), ','),
             GROUP_CONCAT(NULLIF(after_problems, ''), ','),
             SUM(NOT (cutoff OR invalid_menu OR provider_error)),
             SUM(before AND NOT (cutoff OR invalid_menu OR provider_error)),
             SUM(after AND NOT (cutoff OR invalid_menu OR provider_error)), SUM(provider_error)
      FROM pairs
      GROUP BY rule, study, model, reference, treatment, eligible, cap, design, task,
               reference_text, treatment_text
      ORDER BY rule, study, model, reference, treatment, eligible DESC, task
    """)
    fields = [c[0] for c in rows.description[:8]]
    current = set(db.execute("SELECT study, task FROM snapshot"))
    groups = {}
    for row in rows:
        key = row[:8] + ((row[1], row[8]) in current,)
        if key[0] not in metadata:
            raise ValueError(f"no context for {key[0]}")
        if key not in groups:
            groups[key] = dict(zip(fields, key[:8]), current=key[-1], tasks=[])
        (task, prev, text, n, before, after, gains, losses, clipped, invalid,
         tokens, usd, left, right, kept, kept_before, kept_after, errors) = row[8:]
        groups[key]["tasks"].append(dict(
            task=task, previous=prev if prev != text else "", message=text,
            n=n, before=before, after=after, gains=gains, losses=losses,
            errors=errors, kept=kept, keptBefore=kept_before, keptAfter=kept_after,
            cutoffs=clipped, invalid=invalid, tokens=tokens, usd=usd, left=left, right=right))
    return dict(context=metadata, snapshot=len(current), receipts=measures[0], charged=measures[1],
                reserved=measures[2], scored=measures[3], groups=list(groups.values()))


def render(db, metadata, template=HERE / "report.html.in"):
    source = template.read_text(encoding="utf8")
    if source.count("<!--scores-->") != 1 or source.count("<!--current-rules-->") != 1:
        raise ValueError("expected one slot each for the data and the current rules link")
    content = payload(db, metadata)
    # summarize.py writes snapshot_rules.csv only for a matched snapshot.
    source = source.replace("<!--current-rules-->", CURRENT_RULES if content["snapshot"] else "")
    data = json.dumps(content, separators=(",", ":"), allow_nan=False)
    # Keep even literal markup in historical guidance inside the JSON block.
    return source.replace("<!--scores-->", data.replace("<", r"\u003c"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="output directory from summarize.py")
    args = parser.parse_args()
    uri = (args.folder / "trials.sqlite").resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        html = render(db, topics(HERE / "topics.tsv"))
    with (args.folder / "report.html").open("x", encoding="utf8") as out:
        out.write(html)
