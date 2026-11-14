/**
 * DG-327: the theme editor's colour field accepts every colour a theme stores
 * (schema/theme.v1.json `$defs/colour`) and writes it in one canonical form.
 *
 * Bug fixed here: the field's check (`isHex`) refused `#RGBA`, `#RRGGBBAA` and `oklch(…)`, so a
 * stored oklch value (the corporate theme's second accent) read as an error the moment the field
 * took focus; and its normaliser (`normalizeHex`) upper-cased everything, so `var(--accent)`
 * became `VAR(--ACCENT)`, which no theme may store.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isColour, normalizeColour } from "../../src/design/theme-colour.mjs";

const schema = JSON.parse(
  readFileSync(new URL("../../schema/theme.v1.json", import.meta.url), "utf8"),
);
const stored = new RegExp(schema.$defs.colour.pattern);

test("every colour form a theme stores is a colour", () => {
  for (const value of [
    "#abc",
    "#ABCD",
    "#19416c",
    "#19416C80",
    "oklch(0.471 0.089 224.4)",
    "oklab(0.5 0.1 -0.1)",
    "rgb(25 65 108)",
    "rgba(25, 65, 108, 0.5)",
    "hsl(210 62% 26%)",
    "hsla(210, 62%, 26%, 0.5)",
    "var(--accent)",
    "  #19416C  ",
  ])
    assert.equal(isColour(value), true, value);
});

test("what no theme may store is no colour", () => {
  for (const value of [
    "",
    "#12",
    "#12345",
    "#1234567",
    "#GGGGGG",
    "red",
    "19416C",
    "var(--Accent)",
    "url(x)",
    "oklch()",
  ])
    assert.equal(isColour(value), false, value);
});

test("the canonical form: hex upper case and long, a function's name lower case, a variable kept", () => {
  assert.equal(normalizeColour("#abc"), "#AABBCC");
  assert.equal(normalizeColour("#abcd"), "#AABBCCDD");
  assert.equal(normalizeColour(" #19416c80 "), "#19416C80");
  assert.equal(
    normalizeColour("OKLCH(0.471 0.089 224.4)"),
    "oklch(0.471 0.089 224.4)",
  );
  assert.equal(normalizeColour("var(--accent)"), "var(--accent)");
  assert.equal(normalizeColour("var(--accent-2)"), "var(--accent-2)");
});

test("a normalised colour is one the schema accepts", () => {
  for (const value of [
    "#abc",
    "#abcd",
    "Oklch(0.5 0.1 200)",
    "RGB(1 2 3)",
    "var(--chart-5)",
  ]) {
    assert.equal(isColour(value), true, value);
    assert.match(normalizeColour(value), stored, value);
  }
});
