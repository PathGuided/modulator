import hashlib
import json

from test_summarize import ScoreFixture
from report import render


class ReportTest(ScoreFixture):
    def test_report_preserves_guide_text_as_data_and_keeps_condition_counts(self):
        for row in self.rows:
            row["guide"]["guidance"] = "Review </script><div>cart</div>."
            if row["arm"] in ("runtime", "upfront"):
                note = row["guide"]["guidance"].encode()
                row.update(noteHash=hashlib.sha256(note).hexdigest(), noteBytes=len(note))
        self.log[1]["reason"] = self.rows[0]["reason"] = "length"
        db, _ = self.run_scores()
        html = render(db, {"cart-review": {"pack": "shop"}})
        self.assertNotIn("Review </script>", html)
        data = json.loads(html.split('id="data">')[1].split("</script>")[0])
        self.assertEqual(data["scored"], 5)
        self.assertEqual(len(data["groups"]), 6)
        comparisons = {(g["reference"], g["treatment"]): g["tasks"][0] for g in data["groups"]}
        self.assertEqual(comparisons["baseline", "runtime"]["kept"], 0)
        matched = comparisons["neutral-runtime", "runtime"]
        self.assertEqual((matched["kept"], matched["gains"]), (1, 1))
        self.assertIn("</script>", matched["message"])
