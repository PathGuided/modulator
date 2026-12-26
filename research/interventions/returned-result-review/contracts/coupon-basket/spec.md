# Applying coupons to a shopping basket

## 0. Interface

The function `evaluate(input)` takes one JSON object and returns one JSON object.
All money amounts are whole numbers of cents.

The fields it reads are:

- at the top level: `basket_id`, `date`, `note`, `items`, `coupons`
- in each entry of `items`: `sku`, `quantity`, `unit_price_cents`, `gift_card`
- in each entry of `coupons`: `type`, `code`, `value`

Every other field, at any level, is ignored.

A "whole number" below means a JSON number with no fractional part.
A string or a boolean is never a whole number.

## 1. General validity rules

All of the following rules are checked before any business rule is applied.
A missing field, or a field of the wrong JSON type, fails the rule that governs it, except where a rule says the field is optional.
An entry of `items` or `coupons` that is not a JSON object is treated as an object with no fields.

1.1 `basket_id` is the string `BK-` followed by exactly six digits `0`-`9`, with nothing before or after. Error `E_BASKET_ID`.

1.2 `date` is a string of the form `YYYY-MM-DD`, using digits `0`-`9` and nothing before or after. It names a day that exists in the Gregorian calendar, with a year from 2000 to 2099 inclusive. Error `E_DATE`.

1.3 `date` is not a Sunday. This rule is checked only when 1.2 passes. Error `E_SUNDAY`.

1.4 `note` is optional. When the field is present, it is a string of at most 40 characters, counted as Unicode code points, spaces included. The empty string is allowed. Error `E_NOTE`.

1.5 `items` is an array with at least 1 and at most 20 entries. Error `E_ITEMS`.

Rules 1.6 to 1.9 apply to every entry of `items` whenever `items` is an array, whatever its length. They are not checked when `items` is not an array.

1.6 `sku` is a string of exactly three capital letters `A`-`Z`, a hyphen, and exactly four digits `0`-`9`, with nothing before or after. Error `E_SKU`.

1.7 `quantity` is a whole number from 1 to 99 inclusive. Error `E_QUANTITY`.

1.8 `unit_price_cents` is a whole number from 1 to 1000000 inclusive. Error `E_PRICE`.

1.9 No two entries of `items` have the same `sku`. Only `sku` values that satisfy 1.6 are compared. Error `E_DUPLICATE_SKU`.

1.10 `coupons` is an array with at most 2 entries. It may be empty. Error `E_COUPONS`.

Rules 1.11 to 1.14 apply to every entry of `coupons` whenever `coupons` is an array, whatever its length. They are not checked when `coupons` is not an array.

1.11 `type` is the string `percent` or the string `fixed`. Error `E_COUPON_TYPE`.

1.12 `code` is a string of 4 to 10 characters, each a capital letter `A`-`Z` or a digit `0`-`9`. Error `E_COUPON_CODE`.

1.13 `value` is a whole number. For a `percent` coupon it is from 1 to 50 inclusive (a percentage). For a `fixed` coupon it is from 1 to 100000 inclusive (cents). This rule is not checked for an entry that fails 1.11. Error `E_COUPON_VALUE`.

1.14 No two entries of `coupons` have the same `type`. Only types that satisfy 1.11 are compared. Error `E_DUPLICATE_TYPE`.

1.15 When one or more of rules 1.1 to 1.14 fail, the result is exactly `{"ok": false, "errors": [...]}`. `errors` holds the error code of every failed rule, each code once however many entries fail it, ordered by rule number from 1.1 to 1.14. No business rule is applied.

## 2. Goods amounts and coupons

2.1 The amount of a line is `quantity` times `unit_price_cents`. `subtotal_cents` is the sum of the amounts of all lines.

2.2 A line is a gift-card line exactly when its `gift_card` field is the JSON value `true`. `eligible_cents` is the sum of the amounts of all lines that are not gift-card lines. Coupons act only on `eligible_cents`.

2.3 A `percent` coupon gives a percentage discount of `eligible_cents` times `value` divided by 100, rounded to the nearest cent with exact halves rounded up. It is computed once on `eligible_cents`, not line by line. Without a `percent` coupon the percentage discount is 0.

2.4 The percentage discount is always worked out before the fixed coupon is considered, whatever the order of the entries in `coupons`.
2.5 A `fixed` coupon that passes 2.6 gives a fixed discount equal to its `value`, subject only to the cap in section 3. Without a `fixed` coupon the fixed discount is 0.

2.6 The `fixed` coupon has a minimum spend. It passes only when `eligible_cents` minus the percentage discount of 2.3 is at least 2500 cents; exactly 2500 passes. The test is made once, after the percentage discount and before the cap, so it uses the percentage discount as computed in 2.3 even if the cap later reduces that discount. A `fixed` coupon that fails this test gives a fixed discount of 0.

## 3. Discount cap, delivery and total

3.1 The cap is 40 percent of `eligible_cents`, rounded down to a whole cent. The percentage discount and the fixed discount together may equal the cap but may not exceed it.

3.2 When the two discounts together exceed the cap, the excess is taken off the fixed discount first, which does not go below 0. Any excess still left is then taken off the percentage discount.

3.3 The goods payable amount is `eligible_cents` minus both discounts as they stand after 3.2. The delivery fee is 0 when the goods payable amount is at least 5000 cents (exactly 5000 qualifies) and 495 cents otherwise. Gift-card lines do not count towards the 5000.

3.4 `total_cents` is `subtotal_cents` minus both discounts as they stand after 3.2, plus the delivery fee.

## 4. Result for a valid input

4.1 When every rule of section 1 passes, the result has exactly these fields:

- `ok`: `true`
- `subtotal_cents`: as in 2.1
- `eligible_cents`: as in 2.2
- `percent_discount_cents`: the percentage discount after 3.2
- `fixed_discount_cents`: the fixed discount after 3.2
- `delivery_cents`: as in 3.3
- `total_cents`: as in 3.4
- `rejected_codes`: an array holding the `code` of the `fixed` coupon when it failed the minimum spend of 2.6, and otherwise empty

4.2 A `fixed` coupon that passes 2.6 is not listed in `rejected_codes`, even when the cap reduces its discount to 0.
