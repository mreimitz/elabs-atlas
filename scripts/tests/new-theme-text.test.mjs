// DG-327 round 3: the text a new theme's draft starts with, and the name a stored theme's text
// declares (what the duplicate-name refusal reads).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  declaredThemeName,
  newThemeText,
  parseTheme,
} from "../../server/managed/theme.mjs";

test("a new theme's text names it, starts at 1.0.0 from base, carries its label and nothing else", () => {
  assert.equal(
    newThemeText({ name: "acme", label: "Acme" }),
    "theme: acme\nversion: 1.0.0\nextends: base\nlabel: Acme\n",
  );
  const lookup = () => null;
  for (const label of [
    "Acme",
    "Acme: brand",
    "  leading space",
    "123",
    "#hash",
    'it\'s "quoted"',
    "yes",
    "null",
    "- dash",
    "a".repeat(80),
  ]) {
    const text = newThemeText({ name: "acme", label });
    const { manifest, diagnostics } = parseTheme(text, { lookup });
    assert.deepEqual(diagnostics, [], `${label}: ${text}`);
    assert.deepEqual(
      manifest,
      { theme: "acme", version: "1.0.0", extends: "base", label },
      text,
    );
    assert.equal(declaredThemeName(text), "acme");
  }
});

test("the declared name is read from any theme text, valid or not, and never invented", () => {
  assert.equal(declaredThemeName("theme: corporate\n"), "corporate");
  assert.equal(declaredThemeName('theme: "acme" # brand\nbad: [\n'), null);
  assert.equal(declaredThemeName("# only a comment\n"), null);
  assert.equal(declaredThemeName("- a list\n"), null);
  assert.equal(declaredThemeName("theme: 12\n"), null);
  assert.equal(declaredThemeName("theme: 'acme'\nversion: x\n"), "acme");
});
