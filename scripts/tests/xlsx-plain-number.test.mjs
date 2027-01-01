/**
 * DG-592: a number is written in digits exactly as before, without making a formatter for every
 * cell. Revert that must fail this: `plainNumber` in src/spec/xlsx/formats.mjs answering
 * `String(value)` alone (exponents, minus zero, a 16th digit).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { plainNumber, showNumber } from "../../src/spec/xlsx/formats.mjs";

/** The function as it was. */
const before = (value) =>
  value.toLocaleString("en-US", {
    useGrouping: false,
    maximumSignificantDigits: 15,
  });

/** The same numbers on every run. */
function numbers(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// Reverts: the exception for minus zero in `plainNumber`.
test("the awkward numbers read as before", () => {
  for (const value of [
    0,
    -0,
    0.1 + 0.2,
    1e15,
    1e16,
    123456789012345,
    1234567890123456,
    0.1234567890123455,
    1e21,
    1e-7,
    1.5e-10,
    -1e-7,
    5e-324,
    Number.MAX_VALUE,
    Number.MAX_SAFE_INTEGER,
    99999999999999.95,
    999999999999999.9,
    NaN,
    Infinity,
    -Infinity,
  ])
    assert.equal(plainNumber(value), before(value), String(value));
});

// Reverts: the 15-character bound of the short way in `plainNumber`.
test("generated numbers read as before", () => {
  const next = numbers(592);
  const bits = new DataView(new ArrayBuffer(8));
  for (let at = 0; at < 6000; at += 1) {
    bits.setUint32(0, next() * 2 ** 32);
    bits.setUint32(4, next() * 2 ** 32);
    const size = 10 ** Math.floor(next() * 24 - 8);
    for (const value of [
      bits.getFloat64(0),
      (next() - 0.5) * size,
      Math.round(next() * size),
      Number(((next() - 0.5) * 1e6).toFixed(2)),
      Number((next() * size).toPrecision(16)),
    ])
      assert.equal(plainNumber(value), before(value), String(value));
  }
});

// Reverts: the largest number of digits as a part of the formatter's key.
test("a number format keeps its digits when many formats are met", () => {
  const show = (value, code) =>
    showNumber(value, { kind: "number", code, decimals: 0, grouping: false });
  for (let round = 0; round < 2; round += 1)
    for (let whole = 1; whole < 21; whole += 1)
      for (let most = 1; most < 20; most += 1)
        assert.equal(
          show(1234.123456, `${"0".repeat(whole)}.${"#".repeat(most)}`),
          (1234.123456).toLocaleString("en-US", {
            useGrouping: false,
            minimumIntegerDigits: whole,
            maximumFractionDigits: most,
          }),
        );
  assert.equal(show(-1234567.891, "#,##0.00"), "-1,234,567.89");
  assert.equal(show(7, "000"), "007");
});
