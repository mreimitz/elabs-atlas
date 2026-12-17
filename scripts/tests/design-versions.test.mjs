// DG-321 D1 (RS-27 concept §3.5): the version rules of story designs, themes and document designs
// on effective manifests (server/managed/design-versions.mjs over src/spec/theme-resolution.mjs).
// Moving the corporate tokens out of the template into a theme is a patch; removing an extension
// role is a major. The story-template rules of story-template.mjs are reused unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import {
  SHIPPED_BASE,
  TEMPLATE_FONT_WEIGHTS,
  createBaseTheme,
  createDesignIndex,
  effectiveManifest,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";
import {
  checkDesignPublication,
  requiredDesignBump,
} from "../../server/managed/design-versions.mjs";
// DG-547: the package rules through the namespace, so a tree without them fails on assertions.
import * as designVersions from "../../server/managed/design-versions.mjs";
import {
  checkPublication,
  parseTemplate,
  requiredBump,
} from "../../server/managed/story-template.mjs";
import { parseTheme } from "../../server/managed/theme.mjs";
import { parseDocumentDesign } from "../../server/managed/document-design.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
// The corporate story design as 1.1.0 shipped it, without the theme link (DG-323 shipped 1.1.1
// naming theme corporate; these cases move its values into a theme themselves). Read from the
// frozen 1.1.2 corporate fixture, so every organization pack sees the same stored design.
const { theme: _shippedTheme, ...shipped111 } =
  parseTemplate(CORPORATE_1_1_2).manifest;
const corporateTemplate = { ...shipped111, version: "1.1.0" };
const corporateTheme = parse(
  read("tests/fixtures/design/corporate.theme.yaml"),
);
const whitepaper = parse(
  read("tests/fixtures/design/whitepaper.document-design.yaml"),
);
const record = (manifest, id) => ({
  publicationId: id,
  createdAt: id,
  manifest,
});

/** The effective manifest of `manifest` (`kind`) over the themes given, against `base`. */
function effective(
  kind,
  manifest,
  themes = [],
  { base = SHIPPED_BASE, defaultTheme = null } = {},
) {
  const index = createDesignIndex({
    themes: themes.map((theme, i) => record(theme, `t${i}`)),
  });
  const resolved = resolveTheme({ kind, data: manifest }, index, {
    base,
    defaultTheme,
  });
  assert.deepEqual(
    resolved.problems,
    [],
    "the fixture resolves without problems",
  );
  return effectiveManifest(kind, manifest, resolved.effective);
}

/** The template's token values as a theme's brand overrides: the corporate tokens, moved. */
const movedTokensTheme = () => ({
  theme: "corporate",
  version: "1.0.0",
  extends: "base",
  label: "Corporate",
  brand: { ...corporateTemplate.tokens },
});

/** The template naming `theme` and carrying no tokens of its own. */
const withoutTokens = (version, theme) => {
  const { tokens: _tokens, ...rest } = structuredClone(corporateTemplate);
  return { ...rest, version, theme };
};

test("the moved-token theme and the token-less template are valid", () => {
  assert.deepEqual(
    parseTheme(JSON.stringify(movedTokensTheme())).diagnostics,
    [],
  );
  const next = withoutTokens("1.1.1", "corporate");
  // DG-320's interim rule still asks a themed template for its own tokens until resolution is
  // wired into the compile paths; the schema itself accepts it.
  const { diagnostics } = parseTemplate(JSON.stringify(next));
  assert.deepEqual(
    diagnostics.map((d) => d.path),
    ["/tokens"],
  );
});

test("moving the corporate tokens from the template into a theme computes a patch", () => {
  const previous = effective("story-template", corporateTemplate);
  const next = effective(
    "story-template",
    withoutTokens("1.1.1", "corporate"),
    [movedTokensTheme()],
  );
  assert.deepEqual(
    next.tokens,
    corporateTemplate.tokens,
    "the effective tokens are the template's",
  );
  const result = requiredDesignBump("story-template", previous, next);
  assert.equal(result.bump, "patch");
  assert.equal(result.suggested, "patch");
  assert.deepEqual(
    result.reasons.filter((r) => r.path === "/theme").map((r) => r.bump),
    ["patch"],
  );
  assert.equal(
    result.reasons.some((r) => r.path.startsWith("/tokens")),
    false,
  );
  const check = checkDesignPublication("story-template", previous, next);
  assert.deepEqual(
    [check.ok, check.declared, check.required],
    [true, "patch", "patch"],
  );
});

test("moving them into the full corporate theme (with artwork and logos) still needs only a patch", () => {
  const theme = {
    ...structuredClone(corporateTheme),
    brand: { ...corporateTheme.brand, ...corporateTemplate.tokens },
  };
  assert.deepEqual(parseTheme(JSON.stringify(theme)).diagnostics, []);
  const previous = effective("story-template", corporateTemplate);
  const next = effective(
    "story-template",
    withoutTokens("1.1.1", "corporate"),
    [theme],
  );
  const result = requiredDesignBump("story-template", previous, next);
  assert.equal(result.bump, "patch");
  assert.equal(
    result.reasons.some((r) => r.bump === "major"),
    false,
  );
  assert.equal(
    checkDesignPublication("story-template", previous, next).ok,
    true,
  );
});

test("the same move with a token value changed on the way is still a patch, and names the token", () => {
  const theme = movedTokensTheme();
  theme.brand.accent = "#00A651";
  const previous = effective("story-template", corporateTemplate);
  const next = effective(
    "story-template",
    withoutTokens("1.1.1", "corporate"),
    [theme],
  );
  const result = requiredDesignBump("story-template", previous, next);
  assert.equal(result.bump, "patch");
  assert.ok(
    result.reasons.some(
      (r) => r.path === "/tokens/accent" && r.bump === "patch",
    ),
  );
});

/** The shipped base without one extension role: a base release that drops it. */
const baseWithout = (group, role) => {
  const defaults = structuredClone(SHIPPED_BASE.defaults);
  delete defaults[group][role];
  for (const roles of Object.values(defaults))
    for (const [key, value] of Object.entries(roles))
      if (value === `${group}.${role}`) roles[key] = "--primary";
  return createBaseTheme({ ...SHIPPED_BASE, version: "2.0.0", defaults });
};

test("removing an extension role computes a major (theme)", () => {
  const previous = effective("theme", corporateTheme);
  const next = effective("theme", { ...corporateTheme, version: "1.0.1" }, [], {
    base: baseWithout("diagram", "zone-targets"),
  });
  const result = requiredDesignBump("theme", previous, next);
  assert.equal(result.bump, "major");
  assert.deepEqual(
    result.reasons.filter((r) => r.bump === "major").map((r) => r.path),
    [
      "/effective/light/roles/diagram.zone-targets",
      "/effective/dark/roles/diagram.zone-targets",
    ],
  );
  const refused = checkDesignPublication("theme", previous, next);
  assert.equal(refused.ok, false);
  assert.equal(refused.problems[0].code, "version-bump-too-small");
  assert.match(
    refused.problems[0].message,
    /diagram\.zone-targets was removed/,
  );
  assert.equal(
    checkDesignPublication("theme", previous, { ...next, version: "2.0.0" }).ok,
    true,
  );
});

test("removing an extension role computes a major (story design and document design)", () => {
  const story = requiredDesignBump(
    "story-template",
    effective("story-template", corporateTemplate),
    effective(
      "story-template",
      { ...corporateTemplate, version: "1.1.1" },
      [],
      {
        base: baseWithout("slide", "highlight"),
      },
    ),
  );
  assert.equal(story.bump, "major");
  assert.ok(
    story.reasons.some(
      (r) => r.path === "/tokens/highlight" && r.bump === "major",
    ),
  );
  const document = requiredDesignBump(
    "document-design",
    effective("document-design", whitepaper, [corporateTheme]),
    effective(
      "document-design",
      { ...whitepaper, version: "1.0.1" },
      [corporateTheme],
      {
        base: baseWithout("document", "bullet"),
      },
    ),
  );
  assert.equal(document.bump, "major");
  assert.ok(
    document.reasons.some(
      (r) => r.path === "/effective/light/roles/document.bullet",
    ),
  );
});

test("a story design's theme changing a role outside its slide tokens is a reason of the design", () => {
  const nextTheme = structuredClone(corporateTheme);
  nextTheme.version = "1.0.1";
  nextTheme.diagram.ground = "#102A4C";
  const design = withoutTokens("1.1.1", "corporate");
  const result = requiredDesignBump(
    "story-template",
    effective("story-template", design, [corporateTheme]),
    effective("story-template", design, [nextTheme]),
  );
  assert.deepEqual(
    result.reasons.map((r) => [r.bump, r.path]),
    [
      ["patch", "/effective/light/roles/diagram.ground"],
      ["patch", "/effective/dark/roles/diagram.ground"],
    ],
  );
});

test("theme rules: a value change is a patch, a removed override that changes a value a minor, a removed slug a minor, a rename a major", () => {
  const previous = effective("theme", corporateTheme);
  const changedValue = structuredClone(corporateTheme);
  changedValue.version = "1.0.1";
  changedValue.brand.ink = "#555555";
  const patch = requiredDesignBump(
    "theme",
    previous,
    effective("theme", changedValue),
  );
  assert.deepEqual([patch.bump, patch.suggested], ["patch", "patch"]);
  assert.ok(
    patch.reasons.some((r) => r.path === "/effective/light/roles/brand.ink"),
  );

  const dropped = structuredClone(corporateTheme);
  delete dropped.brand.accent;
  const minor = requiredDesignBump(
    "theme",
    previous,
    effective("theme", dropped),
  );
  assert.deepEqual([minor.bump, minor.suggested], ["patch", "minor"]);
  assert.match(
    minor.reasons.find((r) => r.path === "/effective/light/roles/brand.accent")
      .message,
    /no longer overridden/,
  );

  const lessArt = structuredClone(corporateTheme);
  delete lessArt.artwork["streak-light"];
  const art = requiredDesignBump(
    "theme",
    previous,
    effective("theme", lessArt),
  );
  assert.deepEqual(
    art.reasons.map((r) => [r.bump, r.path]),
    [["minor", "/effective/artwork/streak-light"]],
  );

  const renamed = { ...structuredClone(corporateTheme), theme: "company" };
  assert.equal(
    requiredDesignBump("theme", previous, effective("theme", renamed)).bump,
    "major",
  );

  const relabelled = { ...structuredClone(corporateTheme), label: "Company" };
  assert.deepEqual(
    requiredDesignBump(
      "theme",
      previous,
      effective("theme", relabelled),
    ).reasons.map((r) => r.path),
    ["/label"],
  );
  const dark = structuredClone(corporateTheme);
  dark.illustration.wash = { light: "#EEF2F1", dark: "#202020" };
  assert.deepEqual(
    requiredDesignBump("theme", previous, effective("theme", dark)).reasons.map(
      (r) => r.path,
    ),
    ["/effective/dark/roles/illustration.wash"],
    "a dark-only change leaves light unchanged",
  );
});

test("a minor of the parent theme reaches a child's effective manifest as value reasons", () => {
  const event = parse(read("tests/fixtures/design/event.theme.yaml"));
  const nextCorporate = structuredClone(corporateTheme);
  nextCorporate.version = "1.1.0";
  nextCorporate.brand.ink = "#333333";
  const previous = effective("theme", event, [corporateTheme]);
  const next = effective("theme", { ...event, version: "1.0.1" }, [
    nextCorporate,
  ]);
  const result = requiredDesignBump("theme", previous, next);
  assert.equal(result.bump, "patch");
  assert.ok(
    result.reasons.some((r) => r.path === "/effective/light/roles/brand.ink"),
  );
});

test("document design rules: family and removed zones are major, added zones and the contents page minor", () => {
  assert.deepEqual(
    parseDocumentDesign(
      read("tests/fixtures/design/whitepaper.document-design.yaml"),
    ).diagnostics,
    [],
  );
  const previous = effective("document-design", whitepaper, [corporateTheme]);
  const next = (change) => {
    const manifest = structuredClone(whitepaper);
    manifest.version = "1.0.1";
    change(manifest);
    return requiredDesignBump(
      "document-design",
      previous,
      effective("document-design", manifest, [corporateTheme]),
    );
  };
  assert.equal(next((m) => (m.family = "plain")).bump, "major");
  assert.deepEqual(
    next((m) => (m.design = "report"))
      .reasons.filter((r) => r.bump === "major")
      .map((r) => r.path),
    ["/design"],
    "a renamed document design is major, like a renamed theme or story design",
  );
  assert.equal(next((m) => delete m.zones["page-number"]).bump, "major");
  const added = next(
    (m) =>
      (m.zones.footer = {
        content: { text: "page-number" },
        on: "every",
        anchor: "bottom-left",
      }),
  );
  assert.deepEqual([added.bump, added.suggested], ["patch", "minor"]);
  assert.deepEqual(next((m) => (m.contents = false)).suggested, "minor");
  const band = next((m) => (m.overrides.document.band = "#000000"));
  assert.deepEqual([band.bump, band.suggested], ["patch", "patch"]);
  assert.ok(
    band.reasons.some((r) => r.path === "/effective/light/roles/document.band"),
  );
  // Only the version changed: no rule names it, so the fallback patch reason of `requiredBump`.
  assert.deepEqual(
    next(() => {}).reasons.map((r) => [r.bump, r.path]),
    [["patch", ""]],
  );
});

test("story designs without a theme keep their story-template reasons unchanged", () => {
  const removeQuote = structuredClone(corporateTemplate);
  removeQuote.version = "1.2.0";
  const layout = Object.keys(removeQuote.layouts).find(
    (id) =>
      id !==
        removeQuote.kinds[Object.keys(removeQuote.kinds)[0]].defaultLayout &&
      !Object.values(removeQuote.kinds).some((k) => k.defaultLayout === id),
  );
  delete removeQuote.layouts[layout];
  const plainResult = requiredBump(corporateTemplate, removeQuote);
  const designResult = requiredDesignBump(
    "story-template",
    effective("story-template", corporateTemplate),
    effective("story-template", removeQuote),
  );
  assert.deepEqual(designResult.reasons, plainResult.reasons);
  assert.equal(designResult.bump, plainResult.bump);
  const plainCheck = checkPublication(corporateTemplate, removeQuote);
  const designCheck = checkDesignPublication(
    "story-template",
    effective("story-template", corporateTemplate),
    effective("story-template", removeQuote),
  );
  assert.deepEqual(designCheck, plainCheck);
  assert.equal(designCheck.ok, false);
});

test("a story design without fonts takes the theme's display family and the shipped design's four weights", () => {
  assert.deepEqual(
    { ...TEMPLATE_FONT_WEIGHTS },
    corporateTemplate.fonts.weights,
    "the weights are the shipped corporate story design's",
  );
  const { fonts: _fonts, ...rest } = structuredClone(corporateTemplate);
  const themed = effective("story-template", { ...rest, theme: "corporate" }, [
    corporateTheme,
  ]);
  assert.deepEqual(themed.fonts, {
    family: corporateTheme.fonts.display,
    weights: { light: 300, regular: 400, medium: 500, bold: 600 },
  });
  // Dropping its own fonts while the theme names the same family changes nothing a story sees.
  const own = { ...structuredClone(corporateTemplate), theme: "corporate" };
  own.fonts.family = corporateTheme.fonts.display;
  const result = requiredDesignBump(
    "story-template",
    effective("story-template", own, [corporateTheme]),
    effective(
      "story-template",
      { ...rest, theme: "corporate", version: "1.1.1" },
      [corporateTheme],
    ),
  );
  assert.equal(
    result.reasons.some((r) => r.path.startsWith("/fonts")),
    false,
  );
});

test("a first publication is accepted; an unknown kind is refused", () => {
  assert.deepEqual(
    checkDesignPublication("theme", null, effective("theme", corporateTheme)),
    {
      ok: true,
      declared: null,
      required: null,
      reasons: [],
      problems: [],
    },
  );
  assert.throws(() => requiredDesignBump("diagram", {}, {}), TypeError);
});

// ---------------------------------------------------------------------------------------------
// DG-547 (RS-41 build plan 2026-12-06 §3): the version rules of a theme package.

/** Package "corporate": theme A, two story designs and two document designs. */
const pkg = (version, change = (p) => p) =>
  change({
    package: "corporate",
    label: "Corporate",
    version,
    theme: "corporate",
    "theme-version": "1.0.0",
    "story-designs": { "deck-a": "1.0.0", "deck-b": "1.0.0" },
    "document-designs": { whitepaper: "1.0.0", brief: "1.0.0" },
  });

/** The story design deck-a at 1.0.0, and at 1.1.0 with one layout removed (mis-versioned). */
const deckA = { ...withoutTokens("1.0.0", "corporate"), template: "deck-a" };
const deckWithoutLayout = (() => {
  const next = structuredClone(deckA);
  next.version = "1.1.0";
  const layout = Object.keys(next.layouts).find(
    (id) => !Object.values(next.kinds).some((k) => k.defaultLayout === id),
  );
  delete next.layouts[layout];
  return next;
})();
const manifests = {
  "story-template\u0000deck-a\u00001.0.0": deckA,
  "story-template\u0000deck-a\u00001.1.0": deckWithoutLayout,
};
const manifest = (kind, name, version) => {
  const found = manifests[`${kind}\u0000${name}\u0000${version}`];
  return found
    ? effective(kind, found, [movedTokensTheme()], {
        defaultTheme: "corporate",
      })
    : null;
};

test("P3: removing a layout from one story design needs a major package release", () => {
  const previous = pkg("1.0.0");
  const next = pkg("1.1.0", (p) => ({
    ...p,
    "story-designs": { ...p["story-designs"], "deck-a": "1.1.0" },
  }));
  const required = designVersions.requiredPackageBump(previous, next, {
    manifest,
  });
  assert.equal(required.bump, "major");
  assert.ok(
    required.reasons.some(
      (r) =>
        r.bump === "major" &&
        r.path.startsWith("/story-designs/deck-a/layouts/") &&
        r.message.startsWith("The story design deck-a 1.0.0 to 1.1.0:"),
    ),
    "the reason names the member and the removed layout",
  );
  const minor = designVersions.checkPackagePublication(previous, next, {
    manifest,
  });
  assert.equal(minor.ok, false);
  assert.deepEqual(
    minor.problems.map((p) => p.code),
    ["version-bump-too-small"],
  );
  assert.equal(
    designVersions.checkPackagePublication(
      previous,
      { ...next, version: "2.0.0" },
      { manifest },
    ).ok,
    true,
  );
});

test("P3: removing a whole member is major, adding one minor", () => {
  const previous = pkg("1.0.0");
  const removed = pkg("1.1.0", (p) => ({
    ...p,
    "document-designs": { whitepaper: "1.0.0" },
  }));
  const result = designVersions.requiredPackageBump(previous, removed);
  assert.equal(result.bump, "major");
  assert.deepEqual(
    result.reasons.map((r) => [r.bump, r.path]),
    [["major", "/document-designs/brief"]],
  );
  assert.equal(
    designVersions.checkPackagePublication(previous, removed).ok,
    false,
  );
  const added = pkg("1.1.0", (p) => ({
    ...p,
    "story-designs": { ...p["story-designs"], "deck-c": "1.0.0" },
  }));
  const grown = designVersions.requiredPackageBump(previous, added);
  assert.deepEqual([grown.bump, grown.suggested], ["patch", "minor"]);
  assert.equal(
    designVersions.checkPackagePublication(previous, added).ok,
    true,
  );
});

test("P2: one changed document design needs a new package version stepping by its own rules", () => {
  const previous = pkg("1.0.0");
  const next = pkg("1.0.1", (p) => ({
    ...p,
    "document-designs": { ...p["document-designs"], whitepaper: "1.0.1" },
  }));
  const result = designVersions.requiredPackageBump(previous, next);
  assert.deepEqual(
    result.reasons.map((r) => [r.bump, r.path]),
    [["patch", "/document-designs/whitepaper"]],
  );
  assert.equal(designVersions.checkPackagePublication(previous, next).ok, true);
  // The same change under the same package version is refused.
  assert.deepEqual(
    designVersions
      .checkPackagePublication(previous, {
        ...next,
        version: "1.0.0",
      })
      .problems.map((p) => p.code),
    ["version-not-greater"],
  );
  // A member major without manifests steps the package by a major; an older member is major.
  const major = pkg("1.1.0", (p) => ({ ...p, "theme-version": "2.0.0" }));
  assert.equal(
    designVersions.requiredPackageBump(previous, major).bump,
    "major",
  );
  const older = pkg("1.0.1", (p) => ({
    ...p,
    "story-designs": { ...p["story-designs"], "deck-b": "0.9.0" },
  }));
  assert.equal(
    designVersions.requiredPackageBump(previous, older).bump,
    "major",
  );
});

test("a label-only change is a patch; a rename is major; nothing changed is refused", () => {
  const previous = pkg("1.0.0");
  const label = pkg("1.0.1", (p) => ({ ...p, label: "Corporate 2" }));
  assert.deepEqual(
    designVersions
      .requiredPackageBump(previous, label)
      .reasons.map((r) => [r.bump, r.path]),
    [["patch", "/label"]],
  );
  assert.equal(
    designVersions.checkPackagePublication(previous, label).ok,
    true,
  );
  const renamed = pkg("2.0.0", (p) => ({ ...p, package: "corporate-2" }));
  assert.equal(
    designVersions.requiredPackageBump(previous, renamed).bump,
    "major",
  );
  const same = designVersions.checkPackagePublication(previous, pkg("1.0.1"));
  assert.equal(same.ok, false);
  assert.deepEqual(
    same.problems.map((p) => p.code),
    ["package-unchanged"],
  );
});

test("pre-release: refused for a new version, allowed for historic versions and the release after them", () => {
  assert.deepEqual(
    designVersions
      .checkPackagePublication(null, pkg("1.0.0-pinned.1"))
      .problems.map((p) => p.code),
    ["version-pre-release"],
  );
  assert.equal(
    designVersions.checkPackagePublication(null, pkg("1.0.0-pinned.1"), {
      historic: true,
    }).ok,
    true,
  );
  assert.equal(
    designVersions.checkPackagePublication(null, pkg("1.0.0")).ok,
    true,
  );
  // pinned.1 -> pinned.2 (historic) and pinned.2 -> 1.0.0 are held to order only, even across a
  // member major.
  const h1 = pkg("1.0.0-pinned.1", (p) => ({ ...p, "theme-version": "1.0.0" }));
  const h2 = pkg("1.0.0-pinned.2", (p) => ({
    ...p,
    "document-designs": { whitepaper: "1.0.0" },
  }));
  assert.equal(
    designVersions.checkPackagePublication(h1, h2, { historic: true }).ok,
    true,
  );
  const release = pkg("1.0.0", (p) => ({ ...p, "theme-version": "2.0.0" }));
  assert.equal(designVersions.checkPackagePublication(h2, release).ok, true);
  assert.deepEqual(
    designVersions
      .checkPackagePublication(release, h2, { historic: true })
      .problems.map((p) => p.code),
    ["version-not-greater"],
  );
});
