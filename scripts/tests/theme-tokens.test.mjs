// DG-320: the shipped base theme's token table (pack/<id>/theme/tokens.generated.json) and the
// extension defaults that name it. The table is generated from the code theme's CSS; this test
// fails when the CSS and the committed table disagree (re-run `pnpm theme:tokens`).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { THEME_TOKEN_NAMES } from "@elabs-ai/components-tokens";
import {
  BASE_THEME_SOURCES,
  TOKEN_TABLE_PATH,
  baseThemeVersion,
  buildTokenTable,
  parseThemeCss,
  tokenTableText,
} from "../build-theme-tokens.mjs";
import {
  COLOUR_GROUPS,
  EXTENSION_DEFAULTS,
  EXTENSION_GROUPS,
  extensionRoles,
} from "../../src/themes/extension-defaults.mjs";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";

const root = new URL("../../", import.meta.url);
const committed = JSON.parse(
  readFileSync(new URL(TOKEN_TABLE_PATH, root), "utf8"),
);
const css = (scheme) =>
  readFileSync(new URL(BASE_THEME_SOURCES[scheme], root), "utf8");

test("the table has 241 contract tokens for the pack's light and dark schemes", () => {
  assert.equal(THEME_TOKEN_NAMES.length, 241);
  assert.equal(committed.tokenCount, 241);
  assert.deepEqual(Object.keys(committed.schemes), [
    baseSchemes.light,
    baseSchemes.dark,
  ]);
  for (const scheme of [baseSchemes.light, baseSchemes.dark]) {
    assert.deepEqual(
      Object.keys(committed.schemes[scheme].tokens),
      [...THEME_TOKEN_NAMES],
      scheme,
    );
    for (const [name, value] of Object.entries(
      committed.schemes[scheme].tokens,
    ))
      assert.ok(value.length > 0, `${scheme} ${name} is empty`);
  }
});

test("the committed table equals the table built from the CSS", () => {
  const built = buildTokenTable(root);
  assert.deepEqual(committed, built);
  assert.equal(
    readFileSync(new URL(TOKEN_TABLE_PATH, root), "utf8").trim(),
    tokenTableText(built).trim(),
  );
});

test("the table records the base theme version and the contract package", () => {
  assert.equal(baseThemeVersion(root), "1.0.0");
  assert.equal(committed.version, "1.0.0");
  assert.equal(committed.theme, "base");
  const pkg = JSON.parse(
    readFileSync(
      new URL("node_modules/@elabs-ai/components-tokens/package.json", root),
      "utf8",
    ),
  );
  assert.equal(committed.contract, `${pkg.name}@${pkg.version}`);
  assert.equal(committed.contract, "@elabs-ai/components-tokens@6.0.0");
});

test("a CSS change the table does not carry is caught", () => {
  const light = css(baseSchemes.light);
  const name = THEME_TOKEN_NAMES[0];
  const value = committed.schemes[baseSchemes.light].tokens[name];
  const changed = light.replace(
    new RegExp(`(${name}\\s*:)\\s*[^;]+;`),
    "$1 #123456;",
  );
  assert.notEqual(changed, light, "the fixture edit applied");
  const parsed = parseThemeCss(changed, baseSchemes.light);
  assert.equal(parsed.tokens[name], "#123456");
  assert.notDeepEqual(
    parsed.tokens,
    committed.schemes[baseSchemes.light].tokens,
  );
  assert.notEqual(value, "#123456");
});

test("a block missing or repeating a contract token is refused", () => {
  const light = css(baseSchemes.light);
  const name = THEME_TOKEN_NAMES[5];
  const without = light.replace(new RegExp(`${name}\\s*:[^;]+;`), "");
  assert.throws(
    () => parseThemeCss(without, baseSchemes.light),
    new RegExp(`${name} is missing`),
  );
  const twice = light.replace(new RegExp(`(${name}\\s*:[^;]+;)`), "$1\n  $1");
  assert.throws(
    () => parseThemeCss(twice, baseSchemes.light),
    /is declared twice/,
  );
  assert.throws(
    () => parseThemeCss(light, "no-such-scheme"),
    /No \[data-theme/,
  );
});

// The extension defaults: every default names a base property of the table or another role,
// and following the chain always ends at a base property (no cycles, no dangling roles).
const baseProperties = (scheme) =>
  new Set([
    ...Object.keys(committed.schemes[scheme].tokens),
    ...Object.keys(committed.schemes[scheme].atlas),
  ]);

test("every extension default resolves to a base property without a cycle", () => {
  const groups = Object.keys(EXTENSION_DEFAULTS);
  assert.deepEqual(
    groups,
    EXTENSION_GROUPS.filter((group) => group !== "artwork"),
  );
  for (const group of COLOUR_GROUPS) assert.ok(groups.includes(group));
  for (const scheme of [baseSchemes.light, baseSchemes.dark]) {
    const base = baseProperties(scheme);
    for (const group of groups)
      for (const role of extensionRoles(group)) {
        const seen = new Set();
        let at = `${group}.${role}`;
        let target = EXTENSION_DEFAULTS[group][role];
        while (!target.startsWith("--")) {
          assert.ok(!seen.has(at), `${group}.${role}: cycle at ${at}`);
          seen.add(at);
          const [g, r] = target.split(".");
          assert.ok(
            Object.hasOwn(EXTENSION_DEFAULTS, g) &&
              Object.hasOwn(EXTENSION_DEFAULTS[g], r),
            `${at} names unknown role ${target}`,
          );
          at = target;
          target = EXTENSION_DEFAULTS[g][r];
        }
        assert.ok(
          base.has(target),
          `${group}.${role} ends at ${target}, not in ${scheme}`,
        );
      }
  }
});

test("the role sets match the concept's consumers", () => {
  assert.equal(extensionRoles("brand").length, 17);
  assert.equal(extensionRoles("slide").length, 14);
  // DG-471: the three line tones of a line figure join the seven.
  assert.deepEqual(extensionRoles("illustration").sort(), [
    "accent",
    "accent-2",
    "ink",
    "ink-edge",
    "ink-faint",
    "ink-mark",
    "ink-mid",
    "paper",
    "shade",
    "wash",
  ]);
  assert.deepEqual(extensionRoles("fonts"), ["display", "body"]);
  assert.deepEqual(extensionRoles("logos"), ["primary", "inverse"]);
  assert.deepEqual(extensionRoles("artwork"), []);
  assert.ok(Object.isFrozen(EXTENSION_DEFAULTS.brand));
});
