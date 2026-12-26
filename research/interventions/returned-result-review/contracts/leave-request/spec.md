# Staff leave request evaluator

`evaluate(input)` is a pure function. It takes one JSON object and returns one JSON object.
It reads no clock: the current date is the field `today`.

## 1. Input

1.1 The fields are:
  - `request_id`: string
  - `reason`: string
  - `today`: string (a date)
  - `start_date`: string (a date), the first day of the requested range
  - `end_date`: string (a date), the last day of the requested range
  - `annual_balance`: number, the annual leave days available
  - `carry_balance`: number, the leave days carried over from the year before
  - `holidays`: array of strings (dates); may be empty
  - `blackouts`: array of objects, each with a string `start` and a string `end` (dates); may be empty

1.2 Any other field, at the top level or inside a `blackouts` object, is ignored.

## 2. Validity rules

2.1 `E_FIELD`: the input is not an object, or a field listed in 1.1 is missing or does not have the stated JSON type. This includes every element of `holidays`, every element of `blackouts`, and the `start` and `end` of each of those elements. `null` is not an object, array, string or number, and an array is not an object. If 2.1 fails, no other validity rule is checked.

2.2 `E_REQUEST_ID`: `request_id` must be exactly the text `LR-` followed by exactly six digits `0` to `9`, with nothing before or after.

2.3 `E_REASON`: `reason` must be 1 to 60 characters long, both inclusive. Each Unicode code point counts as one character, spaces included. Nothing is trimmed.

2.4 `E_DATE`: every date (`today`, `start_date`, `end_date`, each holiday, each blackout `start` and `end`) must have the form `YYYY-MM-DD`, with four, two and two digits `0` to `9`, must be a real date of the Gregorian calendar, and must have a year from 2000 to 2099 inclusive. A date that meets this rule is called well formed below.

2.5 `E_ORDER`: `end_date` must not be earlier than `start_date`, and the `end` of each blackout must not be earlier than its `start`. Each pair is checked only when both of its dates are well formed.

2.6 `E_NOT_FUTURE`: `start_date` must be later than `today`. It may not be the same day. This is checked only when both dates are well formed.

2.7 `E_SPAN`: the range from `start_date` to `end_date`, counting both ends and every calendar day, must be at most 60 days. This is checked only when both dates are well formed and `end_date` is not earlier than `start_date`.

2.8 `E_WORKDAY`: `start_date` and `end_date` must each fall on Monday to Friday and must not be equal to any element of `holidays`. Each of the two dates is checked only when it is well formed. 1 January 2024 was a Monday.

2.9 `E_BALANCE`: `annual_balance` must be a whole number from 0 to 40 inclusive, and `carry_balance` must be a whole number from 0 to 10 inclusive.

2.10 `E_DUPLICATE_HOLIDAY`: no two elements of `holidays` may be the same string.

2.11 If any validity rule fails, the result is `{"status": "invalid", "errors": [...]}` with no other field. `errors` holds the code of every failed rule, each code once, in the order of the rule numbers above. The sections below are then not applied.

## 3. Counting working days

3.1 The requested range is every calendar date from `start_date` to `end_date`, both included.

3.2 Saturdays and Sundays in the range are not counted.

3.3 A date in the range that is listed in `holidays` is not counted. A holiday that falls on a Saturday or Sunday, or outside the range, changes nothing.

3.4 The counted days are the dates of the range that remain. `working_days` is how many there are.

## 4. Balances

4.1 A counted day is carry-eligible when its date is on or before 31 March of the calendar year of `start_date`. A counted day in a later year is therefore never carry-eligible.

4.2 `carry_used` is the smallest of these three: `carry_balance`, the number of carry-eligible days, and 5.

4.3 `annual_used` is `working_days` minus `carry_used`.

4.4 The advance limit is 2 days when the input field `carry_balance` is 0, and 0 days otherwise.

4.5 The request is rejected when `annual_used` is greater than `annual_balance` plus the advance limit. A rejected request has `decision` `"rejected"`, `carry_used` 0, `annual_used` 0 and `approver` `null`; `working_days` is still the count of 3.4.

4.6 A request that is not rejected has `decision` `"pending"`, with `carry_used` and `annual_used` as computed in 4.2 and 4.3.

## 5. Approver of a pending request

The approver levels, from lowest to highest, are `team_lead`, `manager`, `director`. The level is set by 5.1, then changed by 5.2, then changed by 5.3, in exactly that order. Each step works on the level left by the step before it.

5.1 Length: `working_days` of 1 to 3 gives `team_lead`; 4 to 10 gives `manager`; 11 or more gives `director`. Days paid from carried leave count towards the length.

5.2 Blackout: a request touches a blackout when at least one counted day lies between the `start` and the `end` of some element of `blackouts`, both ends included. A date that is not counted does not touch a blackout. If the request touches a blackout and the level is `team_lead`, it becomes `manager`. Otherwise the level does not change. Touching several blackouts has the same effect as touching one.

5.3 Short notice: the notice is the number of calendar days from `today` to `start_date` (a start on the day after `today` is a notice of 1). If the notice is less than 14, the level goes up by one step: `team_lead` becomes `manager`, `manager` becomes `director`, and `director` stays `director`. A notice of 14 or more changes nothing.

## 6. Result for a valid input

6.1 The result is an object with exactly these fields: `status` (the string `"ok"`), `working_days`, `carry_used`, `annual_used`, `decision` and `approver`.
