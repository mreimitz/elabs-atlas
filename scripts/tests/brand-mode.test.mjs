import assert from "node:assert/strict";
import test from "node:test";
import {
  BRAND_AUDIT,
  DEFAULT_BRAND_SETTINGS,
  FOLDER_SYSTEM_PUBLIC_RULE,
  OFF_BRAND_PUBLIC_RULE,
  RULE_SETTING,
  brandOf,
  brandSwitch,
  colourValuesIn,
} from "../../server/managed/brand-mode.mjs";
import {
  brandSettingsEtag,
  effectiveBrandSettings,
} from "../../server/managed/brand-settings-services.mjs";
import { REFUSAL_RULES } from "../../server/managed/store-errors.mjs";

/**
 * DG-610 (slice A): an asset's brand mode, the switch audit it implies, the conservative colour
 * check that decides whether a redraw is possible, and the brand settings' pure parts.
 * Fails without the change: the modules do not exist before it (import error), and each case
 * pins one rule of docs/managed-platform-contract.md, "Brand mode and Public".
 */
const TENANT = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";

test("brand mode: front matter brand: off is off brand, anything else on brand", () => {
  assert.equal(brandOf("doc", "---\ntitle: A\nbrand: off\n---\n# A\n"), "off");
  assert.equal(brandOf("doc", "---\ntitle: A\n---\n# A\n"), "on");
  assert.equal(brandOf("doc", "# No front matter\n"), "on");
  assert.equal(brandOf("doc", "---\nbrand: on\n---\n"), "on");
  // A value other than the string off (YAML false included) is on brand.
  assert.equal(brandOf("doc", "---\nbrand: false\n---\n"), "on");
  assert.equal(brandOf("diagram", "brand: off\nnodes: []\n"), "off");
  assert.equal(brandOf("diagram", "nodes: []\n"), "on");
  assert.equal(brandOf("story", "---\nbrand: off\n---\n\n# One\n"), "off");
  // Kinds without a brand mode answer null.
  assert.equal(brandOf("theme", "brand: off\n"), null);
  assert.equal(brandOf("whiteboard", "brand: off\n"), null);
});

test("brand switch: a revision that changes the mode names its audit action", () => {
  const on = "---\ntitle: A\n---\n",
    off = "---\ntitle: A\nbrand: off\n---\n";
  assert.equal(brandSwitch("doc", on, off), BRAND_AUDIT.off);
  assert.equal(brandSwitch("doc", off, on), BRAND_AUDIT.on);
  assert.equal(brandSwitch("doc", on, on), null);
  assert.equal(brandSwitch("doc", off, off), null);
  // A new document written off brand counts as a switch from on brand.
  assert.equal(brandSwitch("doc", null, off), BRAND_AUDIT.off);
  assert.equal(brandSwitch("doc", null, on), null);
  assert.equal(brandSwitch("theme", on, off), null);
  assert.deepEqual(BRAND_AUDIT, {
    off: "document.brand-off",
    on: "document.brand-on",
  });
});

test("redraw: any literal colour value in the asset makes it impossible", () => {
  assert.equal(colourValuesIn("doc", "---\ntitle: A\n---\n# A\n"), null);
  assert.equal(
    colourValuesIn("doc", "---\naccent: '#ff0000'\n---\n# A\n"),
    "#ff0000",
  );
  assert.equal(
    colourValuesIn(
      "doc",
      '---\ntitle: A\n---\n<span style="color: rgb(1,2,3)">x</span>\n',
    ),
    "rgb(",
  );
  assert.equal(
    colourValuesIn("diagram", "nodes:\n  - id: a\n    fill: '#abc'\n"),
    "#abc",
  );
  assert.equal(colourValuesIn("diagram", "nodes:\n  - id: a\n"), null);
  // An issue reference is no colour.
  assert.equal(colourValuesIn("doc", "---\ntitle: Fix #12\n---\n"), null);
});

test("rules: both Public rules are 400 refusals and name their setting", () => {
  assert.equal(REFUSAL_RULES[OFF_BRAND_PUBLIC_RULE], 400);
  assert.equal(REFUSAL_RULES[FOLDER_SYSTEM_PUBLIC_RULE], 400);
  assert.deepEqual(RULE_SETTING, {
    "off-brand-public": "offBrandPublic",
    "folder-design-system-public": "folderSystemsPublic",
  });
});

test("settings: none saved reads as both off; the ETag follows the version", () => {
  assert.deepEqual(DEFAULT_BRAND_SETTINGS, {
    offBrandPublic: false,
    folderSystemsPublic: false,
  });
  assert.deepEqual(effectiveBrandSettings(null), DEFAULT_BRAND_SETTINGS);
  assert.deepEqual(
    effectiveBrandSettings({ offBrandPublic: true, folderSystemsPublic: 1 }),
    { offBrandPublic: true, folderSystemsPublic: false },
  );
  const none = brandSettingsEtag({ tenantId: TENANT, version: "0" }),
    first = brandSettingsEtag({ tenantId: TENANT, version: "1" });
  assert.match(none, /^"[A-Za-z0-9_-]{43}"$/);
  assert.notEqual(none, first);
  assert.equal(brandSettingsEtag({ tenantId: TENANT, version: "1" }), first);
  assert.throws(() => brandSettingsEtag({ tenantId: TENANT, version: "01" }));
});
