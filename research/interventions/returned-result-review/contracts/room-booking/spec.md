# Meeting-room booking request evaluator

`evaluate(input)` is a pure function. It takes one JSON object, a booking request, and returns one
JSON object. It does not read a clock: the moment of evaluation is the `now` field of the input.

## 0. Input

The fields used are `requestId`, `department`, `title`, `headcount`, `equipment`, `now`, `start`,
`durationMinutes`, `priority` and `extend`. Every field except `priority` and `extend` is required.
Any other field is ignored and never changes the result.

A "date-time" is a string of exactly the form `YYYY-MM-DDTHH:MM`, using digits `0`-`9`, with no
seconds and no time zone. It must name a real Gregorian calendar date with a year from 2000 to 2099,
an hour from 00 to 23 and a minute from 00 to 59. All date-times are in the same local time, and
every day has exactly 1440 minutes.

An "integer" is a JSON number with no fractional part. A numeric string is not an integer.

## 1. Validity rules

A rule is broken when its field is missing (except where the field is optional), has the wrong
type, or does not meet the condition.

- 1.1 `requestId` is a string made of `BR-` followed by exactly six digits `0`-`9`, and nothing
  else. Error `E_ID`.
- 1.2 `department` is a string of exactly three uppercase letters `A`-`Z`. Error `E_DEPT`.
- 1.3 `title` is a string of 3 to 40 characters, both inclusive. Characters are counted as Unicode
  code points, including spaces; nothing is trimmed. Error `E_TITLE`.
- 1.4 `headcount` is an integer from 1 to 60, both inclusive. Error `E_HEADCOUNT`.
- 1.5 `equipment` is an array, possibly empty, whose entries are all non-empty strings.
  Error `E_EQUIPMENT`.
- 1.6 No two entries of `equipment` are identical (exact, case-sensitive comparison). Checked only
  when 1.5 holds. Error `E_DUPLICATE`.
- 1.7 `now` is a date-time. Error `E_NOW`.
- 1.8 `start` is a date-time. Error `E_START`.
- 1.9 The calendar date of `start` is a Monday, Tuesday, Wednesday, Thursday or Friday. Checked only
  when 1.8 holds. Error `E_WEEKEND`.
- 1.10 The minute of `start` is 00, 15, 30 or 45. Checked only when 1.8 holds. Error `E_ALIGN`.
- 1.11 `start` is strictly later than `now`. Checked only when 1.7 and 1.8 hold. Error `E_PAST`.
- 1.12 `durationMinutes` is an integer from 15 to 480, both inclusive, and a multiple of 15.
  Error `E_DURATION`.
- 1.13 `priority` and `extend` are optional. Each, if present, is `true` or `false`. An absent flag
  means `false`. One error `E_FLAG` covers either or both flags.

1.14 All rules that can be checked are checked; a rule that is not checked is not broken. If any is broken, the result is exactly
`{"valid": false, "errors": [...]}`, listing the code of every broken rule once, in ascending rule
number order. No business rule is then applied.

## 2. Room tier and duration

- 2.1 The tier follows from `headcount` (ranges inclusive): `S` for 1 to 4, `M` for 5 to 12,
  `L` for 13 to 30, `XL` for 31 to 60.
- 2.2 The standard maximum duration in minutes is: `S` 120, `M` 180, `L` 240, `XL` 240.
- 2.3 Extension. The maximum is the standard maximum plus 60 minutes when all of these hold:
  `extend` is `true`; the tier is not `XL`; and the notice (3.1) is at least twice the base notice
  (3.2) of the tier. The base notice is used here even for a priority request. Otherwise the
  maximum is the standard maximum. An extension that is not given does not by itself reject the
  request.
- 2.4 For a request that is not rejected, the granted minutes are the smaller of `durationMinutes`
  and the maximum from 2.2 and 2.3.

## 3. Notice and priority

- 3.1 The notice is the number of minutes from `now` to `start`.
- 3.2 The base notice in minutes is: `S` 60, `M` 240, `L` 1440, `XL` 2880.
- 3.3 The required notice is the base notice, except for a priority request (`priority` is `true`)
  in tier `S`, `M` or `L`. For such a request take the larger of half the base notice and 120
  minutes; the required notice is that figure or the base notice, whichever is smaller. Priority
  does not reduce the required notice in tier `XL`.
- 3.4 The request is rejected when the notice is less than the required notice. A notice equal to
  the required notice is enough.
- 3.5 The status is `rejected` if 3.4 rejects the request; otherwise `trimmed` if `durationMinutes`
  is greater than the maximum; otherwise `approved`.

## 4. Charge

- 4.1 The charge is counted in half-hour blocks: the granted minutes (2.4) divided by 30, rounded
  up to a whole number.
- 4.2 The base charge is the number of blocks times the tier's rate per block in credits:
  `S` 3, `M` 7, `L` 15, `XL` 25.
- 4.3 Every priority request pays a surcharge, whether or not priority lowered its required notice:
  the base charge is multiplied by 1.25 and the product is rounded up to a whole credit. This is
  the only rounding of a credit amount.
- 4.4 The charge is never more than 150 credits. This cap is applied after the surcharge of 4.3.
- 4.5 A rejected request has a charge of 0.

## 5. Result for a valid request

The result has exactly these seven fields:

- `valid`: `true`.
- `status`: `approved`, `trimmed` or `rejected` (3.5).
- `tier`: `S`, `M`, `L` or `XL` (2.1).
- `requiredNoticeMinutes`: the required notice (3.3).
- `maxMinutes`: the maximum duration (2.2, 2.3), reported for rejected requests too.
- `grantedMinutes`: the granted minutes (2.4), or 0 for a rejected request.
- `charge`: the charge in credits (section 4).
