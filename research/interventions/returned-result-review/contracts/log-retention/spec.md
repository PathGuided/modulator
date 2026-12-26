# Log retention planner

## 0. Purpose and data

0.1 `evaluate(input)` is a pure function. It takes one JSON object and returns one JSON object. It decides for each log file whether to keep it, compress it or delete it.

0.2 The input has these fields:
- `runDate`: a string, the day the plan is made for.
- `policy`: an object with `budget` (number, in KB), `compressPercent` (number) and `thresholds` (object). `thresholds` has the objects `debug`, `access` and `audit`, each with the numbers `compressAfter` and `deleteAfter` (in days).
- `files`: an array, which may be empty. Each element is an object with `id` (string), `name` (string), `class` (string), `size` (number, in KB), `age` (number, in days) and, optionally, `hold` (boolean, the legal-hold flag).

0.3 Fields not listed in 0.2 are ignored at every level, including extra entries in `thresholds`. They never cause an error and never appear in the result.

0.4 `runDate` is used only by the validity rules. Ages are taken from the `age` fields and are never computed from `runDate`.

## 1. Validity

1.1 `E_SHAPE`: the input, `policy`, `thresholds`, its three class entries and every element of `files` must be objects (not arrays, not null), `files` must be an array, and every field in 0.2 except `hold` must be present with the stated JSON type. If the key `hold` is present, its value must be `true` or `false`. If this rule fails, the result is `{"ok": false, "errors": ["E_SHAPE"]}` and no other rule is checked.

1.2 `E_RUN_DATE`: `runDate` must be written as `YYYY-MM-DD` (four digits, hyphen, two digits, hyphen, two digits, nothing else), must be a real date of the Gregorian calendar, and its year must be 2000 to 2099 inclusive.

1.3 `E_WEEKEND`: `runDate` must not be a Saturday or a Sunday. This rule is checked only when 1.2 passes.

1.4 `E_ID`: every file `id` must be `L-` followed by exactly three digits `0`-`9`.

1.5 `E_DUPLICATE_ID`: no two files may have the same `id` (exact, case-sensitive comparison).

1.6 `E_NAME`: every file `name` must start with a letter `a`-`z`, continue with zero or more characters from `a`-`z`, `0`-`9` and `-`, and end with `.log`, with nothing else.

1.7 `E_NAME_LENGTH`: every file `name` must be at most 24 characters long, counting the `.log` ending. Characters are Unicode code points.

1.8 `E_DUPLICATE_NAME`: no two files may have the same `name` (exact, case-sensitive comparison).

1.9 `E_CLASS`: every file `class` must be exactly `debug`, `access` or `audit` (lower case).

1.10 `E_SIZE`: every file `size` must be a whole number from 1 to 1000000 inclusive.

1.11 `E_AGE`: every file `age` must be a whole number from 0 to 3650 inclusive.

1.12 `E_POLICY_RANGE`: `budget` must be a whole number from 0 to 100000000, `compressPercent` a whole number from 10 to 90, and each of the six `compressAfter` and `deleteAfter` values a whole number from 1 to 3650. All limits are inclusive.

1.13 `E_THRESHOLD_ORDER`: in each of the three class entries, `compressAfter` must be less than `deleteAfter`. This comparison is made whether or not 1.12 passes.

1.14 When 1.1 passes, every rule from 1.2 to 1.13 is checked, whether or not others fail; the only exception is the condition on 1.3. If any of them fail, the result is `{"ok": false, "errors": [...]}` with no other keys. `errors` holds the code of each failed rule once, however many files break it, in rule-number order. Sections 2 to 4 are then not applied.

## 2. Age and compression

In sections 2 to 4, "its class" means the entry of `policy.thresholds` named by the file's `class`.

2.1 A file is expired when its `age` is greater than the `deleteAfter` of its class. A file whose `age` equals `deleteAfter` is not expired. An expired file is deleted, unless 3.2 applies.

2.2 A file that is not expired is due for compression when its `age` is greater than or equal to the `compressAfter` of its class. A file that is neither expired nor due is kept.

2.3 A file due for compression is compressed only if its `size` is 100 KB or more. A smaller one is kept instead.

2.4 The counted size of a kept file is its `size`. The counted size of a compressed file is `size × compressPercent ÷ 100`, rounded up to a whole KB, for each file separately. A deleted file counts 0.

## 3. Legal hold

3.1 A file is held when its `hold` is `true`. A file without the `hold` key is not held.

3.2 Hold takes precedence over expiry: an expired held file is not deleted. It is treated as due for compression instead, so 2.3 decides whether it is compressed or kept.

3.3 A held file that is not expired follows 2.2 and 2.3 as any other file does.

3.4 A held file is never deleted by the budget (section 4). Its counted size is still part of the total in 4.1.

## 4. Size budget

4.1 First, sections 2 and 3 fix the action of every file. Then the total is the sum of all counted sizes (2.4). If the total is less than or equal to `budget`, nothing more is deleted.

4.2 If the total is greater than `budget`, the candidates for forced deletion are the files that are not already deleted, are not held and are not of class `audit`. The budget never deletes an `audit` file, although expiry (2.1) can.

4.3 Candidates are ordered as follows: every `debug` candidate comes before every `access` candidate; within a class, greater `age` comes first; at equal age, greater counted size comes first; at equal counted size, the `id` that sorts first as text comes first.

4.4 Candidates are deleted one at a time in that order. Each deletion lowers the total by that file's counted size. Deletion stops as soon as the total is less than or equal to `budget`. No candidate is passed over in favour of a later one, and a deletion once made is not undone.

4.5 The budget step only deletes. It never changes a kept file into a compressed one.

4.6 If the candidates run out while the total is still greater than `budget`, the deletions made stand.

## 5. Result for valid input

5.1 The result is `{"ok": true, "keep": [...], "compress": [...], "delete": [...], "retainedSize": n, "overBudget": b}`.

5.2 `keep`, `compress` and `delete` hold file `id` strings. Every file appears in exactly one of them, according to its final action. Within each list the ids follow the order of `files` in the input, not the order of deletion.

5.3 `retainedSize` is the total of counted sizes after all deletions.

5.4 `overBudget` is `true` when `retainedSize` is greater than `budget`, and `false` otherwise.
