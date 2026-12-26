# Parcel shipping quote

`evaluate(input)` is a pure function. It takes a JSON value (normally an object) and returns a JSON object.
All money is in whole cents. All weights are in whole grams.

The input fields are `orderId`, `recipient`, `zone`, `shipDate`, `parcels`, `goodsCents` and `member`.
Each entry of `parcels` has the fields `label` and `weightGrams`.
Any other field, at the top level or inside a parcel, is ignored.

Throughout this document, "integer" means a JSON number with no fractional part.
A string that looks like a number is not an integer. No string is trimmed or changed in letter case.
"Object" means a JSON object, which excludes arrays and null.

## 1. General validity

1.1 (`MISSING_FIELD`) The input must be an object that has all seven top-level input fields.
A field that is present with the value null counts as present.

1.2 (`BAD_ORDER_ID`) `orderId` must be a string made of `SQ-` (upper case) followed by exactly six
digits `0` to `9`, and nothing else.

1.3 (`BAD_RECIPIENT`) `recipient` must be a string of 1 to 30 characters, both inclusive.
Each Unicode code point counts as one character, including spaces and hyphens.

1.4 (`BAD_ZONE`) `zone` must be exactly the string `A`, `B` or `C`.

1.5 (`BAD_SHIP_DATE`) `shipDate` must be a string of the form `YYYY-MM-DD` (four, two and two digits `0` to `9`)
that names a real Gregorian calendar date, with a year from 2000 to 2099 inclusive,
and that date must fall on Monday to Friday. Saturdays and Sundays are not allowed.
There are no other excluded days.

1.6 (`BAD_PARCEL_COUNT`) `parcels` must be an array of 1 to 5 entries, both inclusive,
and every entry must be an object.

1.7 (`BAD_PARCEL_LABEL`) Every parcel's `label` must be a string made of upper-case `P` followed by
exactly one digit from `1` to `9`.

1.8 (`BAD_WEIGHT`) Every parcel's `weightGrams` must be an integer from 1 to 30000 inclusive.

1.9 (`DUPLICATE_LABEL`) No two parcels may have the same label.
Only labels that satisfy rule 1.7 are compared.

1.10 (`BAD_GOODS_VALUE`) `goodsCents` must be an integer from 0 to 500000 inclusive.

1.11 (`BAD_MEMBER`) `member` must be the boolean true or false.

### Result when validity fails

1.12 If rule 1.1 fails, the result is exactly `{"ok": false, "errors": ["MISSING_FIELD"]}`
and no other rule is checked.

1.13 Otherwise every rule from 1.2 to 1.11 is checked, except that when rule 1.6 fails,
rules 1.7, 1.8 and 1.9 are not checked. A missing parcel field fails rule 1.7 or 1.8.

1.14 If any rule fails, the result is exactly `{"ok": false, "errors": [...]}`.
The array holds the code of each failed rule once, however many parcels break it,
in ascending rule-number order (1.2, 1.3, ... 1.11). No business rule is applied.

## 2. Weight and zoned base

2.1 The total weight is the sum of `weightGrams` over all parcels.

2.2 The total weight selects one band price:
- up to and including 2000 g: 655
- over 2000 g, up to and including 10000 g: 1145
- over 10000 g, up to and including 25000 g: 1895
- over 25000 g: 3295

2.3 The zoned base is the band price times the zone percentage: zone A 100%, zone B 130%,
zone C 175%. The product is rounded to the nearest cent, with exactly half a cent rounded up.

## 3. Heavy parcels and free shipping

3.1 A parcel is heavy when its own `weightGrams` is strictly more than 15000.
The heavy surcharge is 750 for each heavy parcel.

3.2 The free-shipping threshold is 10000 for a non-member and 8000 for a member.
If the shipment has at least one heavy parcel, 5000 is added to that threshold.
The addition is made once, however many parcels are heavy.

3.3 The shipment has free shipping when `goodsCents` is greater than or equal to the threshold
and the zone is A or B. Zone C never has free shipping.

3.4 With free shipping the charged base is 0. Without it the charged base is the zoned base.
Free shipping never removes the heavy surcharge.

## 4. Discount, cap and total

4.1 A member gets a discount of 10% of the charged base, rounded down to a whole cent.
The heavy surcharge is not discounted. A non-member's discount is 0.

4.2 The subtotal is the charged base, minus the discount, plus the heavy surcharge.

4.3 The subtotal is capped at 4000. The shipment is "capped" only when the subtotal is strictly
more than 4000, and then 4000 is used in place of the subtotal.

4.4 A zone C shipment then pays a remote-area fee of 350. The fee is added after the cap,
so it is not limited by the cap and not discounted. Other zones pay no such fee.

4.5 The total is the subtotal after the cap, plus the remote-area fee if any.

## 5. Successful result

5.1 When all validity rules pass, the result is an object with exactly these fields:
- `ok`: true
- `freeShipping`: boolean, as in rule 3.3
- `baseCents`: the charged base of rule 3.4, before any discount
- `discountCents`: as in rule 4.1
- `surchargeCents`: the total heavy surcharge of rule 3.1
- `capped`: boolean, as in rule 4.3
- `totalCents`: as in rule 4.5
