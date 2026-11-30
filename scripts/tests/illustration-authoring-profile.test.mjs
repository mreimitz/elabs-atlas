import test, { after } from "node:test";
import assert from "node:assert/strict";
import { basename } from "node:path";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { buildIllustration } from "../../src/illustration/authoring/index.mjs";
import {
  BRAND_PROFILE,
  BRAND_LIGHT,
  PROFILE_RADIUS,
} from "../../src/illustration/authoring/profiles-v1.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../../src/illustration/authoring/samples.mjs";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import {
  drawingPalette,
  drawingPalettes,
} from "../../src/themes/drawing-palette.mjs";
import { checkSvgText } from "../../server/managed/svg-contract.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const win = installEditorDom();
after(() => win.close());
const { module: M } = await runnerImport(
  `${root}scripts/tests/helpers/illustration-inline-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const branded = (name) => ({
  ...sampleInput(name),
  themeProfile: BRAND_PROFILE,
});

test("opt-in brand builds keep seven tokens, native audit and deterministic output", async () => {
  for (const name of SAMPLE_NAMES) {
    const input = branded(name),
      result = buildIllustration(input);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.deepEqual(buildIllustration(input), result);
    assert.match(result.svg, /data-illustration-profile="atlas-brand\/1"/);
    // DG-358: a build given no palette writes the brand profile's neutral defaults.
    assert.ok(result.svg.includes(`var(--accent, ${BRAND_LIGHT.accent})`));
    assert.doesNotMatch(result.svg, /var\(--chart-/);
    assert.deepEqual(
      (await audit(result.svg, { meta: result.sidecar })).findings,
      [],
    );
    assert.equal(result.sidecar.authoring.themeProfile, BRAND_PROFILE);
  }
  assert.ok(
    buildIllustration(branded("dashboard")).svg.includes(
      `var(--accent-2, ${BRAND_LIGHT["accent-2"]})`,
    ),
  );
});

test("profile transformation never edits authored text, and unknown/nonroot markers are rejected", () => {
  const input = branded("dashboard");
  input.title = "var(--accent, #123456)";
  const result = buildIllustration(input);
  assert.equal(result.ok, true);
  assert.match(result.svg, /<title>var\(--accent, #123456\)<\/title>/);
  for (const svg of [
    result.svg.replace("atlas-brand/1", "atlas-brand/2"),
    result.svg.replace("<g ", '<g data-illustration-profile="atlas-brand/1" '),
  ])
    assert.equal(checkSvgText(svg, { figure: true }).ok, false);
  assert.equal(
    M.sanitiseIllustration(
      result.svg.replace("atlas-brand/1", "atlas-brand/2"),
      { figure: true },
    ),
    null,
  );
  assert.equal(
    M.sanitiseIllustration(
      result.svg.replace("atlas-brand/1", "atlas-brand/2"),
    ),
    null,
  );
  const tree = M.sanitiseIllustration(result.svg, { figure: true });
  assert.equal(tree.attrs["data-illustration-profile"], BRAND_PROFILE);
});

test("inline, viewer-compatible and print token selection is explicitly opt-in", () => {
  const legacy = buildIllustration(sampleInput("dashboard")),
    brand = buildIllustration(branded("dashboard"));
  // DG-357: the screen accent follows the active pack's content theme (a bare variable keeps the
  // standard's colour behind it); the literal pack palette is pinned in
  // the pack's illustration-screen-palette check.
  // DG-462: the backup behind that variable is the active pack's drawing palette (the toolkit's
  // own under the neutral pack, which pack/neutral/checks/drawing-palette.test.mjs proves). The
  // brand profile's inline tokens keep the toolkit's backups; only its print palette is the
  // pack's (`brandLight`).
  const screenAccent = (scheme) => {
    const role = CORPORATE_THEME.illustration.accent[scheme];
    const variable = role.match(/^var\((--[a-z0-9-]+)\)$/)?.[1];
    return variable
      ? `var(${variable}, ${drawingPalettes()[scheme].accent})`
      : role;
  };
  const brandLight = drawingPalette({ profile: BRAND_PROFILE });
  assert.equal(
    M.resolveIllustrationTokens(false).accent,
    screenAccent("light"),
  );
  assert.equal(M.resolveIllustrationTokens(true).accent, screenAccent("dark"));
  for (const dark of [false, true]) {
    const tokens = M.resolveIllustrationTokens(dark, BRAND_PROFILE);
    assert.match(tokens.ink, /var\(--border-strong,/);
    assert.match(tokens.accent, /var\(--chart-1,/);
    assert.match(tokens["accent-2"], /var\(--chart-2,/);
  }
  assert.deepEqual(
    M.resolvePrintTokens("whitepaper", BRAND_PROFILE),
    brandLight,
  );
  for (const [result, expected] of [
    [legacy, `--accent:${screenAccent("light")}`],
    [brand, `--accent:var(--chart-1, ${BRAND_LIGHT.accent})`],
  ]) {
    const html = renderToStaticMarkup(
      createElement(M.InlineIllustration, { svg: result.svg, figure: true }),
    );
    assert.ok(html.includes(expected), html.slice(0, 800));
  }
  const printed = renderToStaticMarkup(
    createElement(M.InlineIllustration, {
      svg: brand.svg,
      figure: true,
      design: "whitepaper",
    }),
  );
  assert.ok(printed.includes(`--accent:${brandLight.accent}`));
  assert.ok(!printed.includes("var(--chart-1"));
});

test("brand print preserves authored accent overrides across print designs", () => {
  const brandLight = drawingPalette({ profile: BRAND_PROFILE });
  const brand = buildIllustration(branded("dashboard"));
  for (const design of ["plain", "whitepaper"]) {
    const printed = renderToStaticMarkup(
      createElement(M.InlineIllustration, {
        svg: brand.svg,
        figure: true,
        design,
        slots: { accent: "teal" },
      }),
    );
    assert.ok(printed.includes(`--accent:${brandLight["accent-2"]}`));
    assert.ok(!printed.includes(`--accent:${brandLight.accent};`));
    assert.ok(printed.includes(`--paper:${brandLight.paper}`));
  }
});

test("profile rounding is derived from the actual light and dark theme radius", () => {
  // The active pack's light and dark theme stylesheets (`theme.css`).
  const sheets = Object.entries(loadOrganizationPack({ log: null }).files)
    .filter(([field]) => field.startsWith("theme.css."))
    .map(([, file]) => file);
  for (const mode of ["light", "dark"]) {
    const sheet = sheets.find((file) => basename(file, ".css").endsWith(mode));
    assert.ok(sheet, mode);
    const css = readFileSync(sheet, "utf8");
    const rem = /--radius-base:\s*([\d.]+)rem/.exec(css);
    assert.ok(rem);
    assert.equal(PROFILE_RADIUS[BRAND_PROFILE], Number(rem[1]) * 16);
    assert.match(css, /--chart-1:/);
    assert.match(css, /--chart-2:/);
  }
  const result = buildIllustration(branded("analytical-engine"));
  assert.ok(result.normalizedInput.parts.every((part) => part.radius === 4));
});
