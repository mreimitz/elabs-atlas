import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import {
  buildIllustration,
  auditIllustration,
} from "../../src/illustration/authoring/index.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../../src/illustration/authoring/samples.mjs";
import { audit } from "../../.claude/skills/atlas-illustration/kit/audit.mjs";
import { checkSvgText as authoritativeCheck } from "../../server/managed/svg-contract.mjs";
import { checkSvgText } from "../../src/illustration/authoring/svg-contract-v1.mjs";
import { iso } from "../../src/illustration/kit/camera.mjs";
import { render } from "../../src/illustration/kit/scene.mjs";
import { THEMES } from "../../src/illustration/kit/tokens.mjs";
import * as originalRecipes from "../../.claude/skills/atlas-illustration/kit/technical-parts.mjs";
import * as recipes from "../../src/illustration/authoring/recipes-v1.mjs";
const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const compact = (s) => s.replace(/\s+/g, "");

test("versioned SVG policy is exact authoritative source, not an alternate validator", () => {
  const snapshot = read("src/illustration/authoring/svg-contract-v1.mjs")
    .split("\n")
    .slice(2)
    .join("\n");
  assert.equal(
    snapshot,
    read("server/managed/svg-contract.mjs"),
    "Source policy changed: review and version the distribution snapshot.",
  );
});

test("pure audit extraction differs only in I/O/validator adapter", () => {
  let source = read(".claude/skills/atlas-illustration/kit/audit.mjs");
  source = source.slice(source.indexOf("import {\n  CLEARANCE"));
  source = source
    .replaceAll('from "./tokens.mjs"', 'from "../kit/tokens.mjs"')
    .replaceAll('from "./svg.mjs"', 'from "../kit/svg.mjs"')
    .replaceAll('from "./scene.mjs"', 'from "../kit/scene.mjs"');
  source =
    source.slice(0, source.indexOf("const VALIDATOR =")) +
    source.slice(source.indexOf("const ALLOWED"));
  source = source.replace(
    "export async function audit(svgText, { meta = null, validate = true } = {})",
    "export function auditIllustration(svgText, { meta = null } = {})",
  );
  source =
    source.slice(0, source.indexOf("  if (validate) {")) +
    `  const validation = checkSvgText(svgText);\n  if (!validation.ok) add("validator", null, \`SVG contract refusal: \${validation.reason}.\`);\n` +
    source.slice(source.indexOf("  if (bytes.length > LIMITS.bytes)"));
  source = source.slice(0, source.indexOf("/** Audit a file and its sidecar"));
  const snapshot = read("src/illustration/authoring/audit-v1.mjs");
  assert.equal(
    compact(snapshot.slice(snapshot.indexOf("import {\n  CLEARANCE"))),
    compact(source),
  );
});

test("reviewed processor/cartridge/socket geometry is byte-identical to existing recipes", () => {
  for (const name of ["computeModule", "columnCartridge", "portBank"])
    for (const radius of [0, 4, 8]) {
      const camera = iso(),
        options = {
          id: "semantic-part",
          at: [-1, 2, 0.5],
          radius,
          emphasis: true,
          hover: "lift",
          motion: "draw",
        };
      assert.deepEqual(
        render([recipes[name](camera, options)], { camera, title: name }),
        render([originalRecipes[name](camera, options)], {
          camera,
          title: name,
        }),
      );
    }
});

test("all detailed samples have zero full original native/server audit findings", async () => {
  for (const name of SAMPLE_NAMES) {
    const r = buildIllustration(sampleInput(name));
    assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
    const legacy = await audit(r.svg, { meta: r.sidecar });
    assert.deepEqual(legacy.findings, []);
    assert.deepEqual(auditIllustration(r.svg, { meta: r.sidecar }), legacy);
    assert.equal(authoritativeCheck(r.svg, { figure: true }).ok, true);
    assert.ok(
      legacy.stats.elements > 350,
      "must exercise detailed native solids",
    );
  }
});

test("audits still reject malformed policy and sidecar fixtures", async () => {
  const r = buildIllustration(sampleInput("dashboard"));
  const mutations = [
    r.svg.replace('fill="none"', 'fill="red"'),
    r.svg.replace("<svg ", '<svg onload="alert(1)" '),
    r.svg.replace("</svg>", "<script>alert(1)</script></svg>"),
    // DG-358: the backup colours are the neutral defaults now; a foreign token is still refused.
    r.svg.replace(
      `var(--ink, ${THEMES.light.ink})`,
      `var(--chart-1, ${THEMES.light.accent})`,
    ),
    r.svg.replace('data-part="dashboard"', 'data-part="1bad"'),
  ];
  for (const svg of mutations) {
    assert.notEqual(svg, r.svg, "every mutation must change the file");
    assert.deepEqual(checkSvgText(svg), authoritativeCheck(svg));
    assert.ok(auditIllustration(svg, { meta: r.sidecar }).findings.length);
    assert.ok((await audit(svg, { meta: r.sidecar })).findings.length);
  }
  const wrong = { ...r.sidecar, parts: [] };
  assert.ok(
    auditIllustration(r.svg, { meta: wrong }).findings.some(
      (f) => f.rule === "meta",
    ),
  );
});

test("default palette snapshot keeps all seven light/dark fallbacks (neutral since toolkit 1.1.0)", () => {
  // DG-358: the defaults are the neutral default component theme's illustration roles.
  assert.deepEqual(THEMES.light, {
    ink: "#414853",
    "ink-faint": "#9CA1A5",
    paper: "#FFFFFF",
    wash: "#F0F2F4",
    shade: "#D6D7DA",
    accent: "#4F5A00",
    "accent-2": "#006696",
  });
  assert.deepEqual(THEMES.dark, {
    ink: "#EDEFF1",
    "ink-faint": "#A1A5AB",
    paper: "#15191E",
    wash: "#25292F",
    shade: "#23272C",
    accent: "#D0E268",
    "accent-2": "#4EB8F4",
  });
});

test("source pins bind exact authoritative policies and reviewed recipes", async () => {
  const { SOURCE_PINS } =
    await import("../../src/illustration/authoring/provenance-v1.mjs");
  const { createHash } = await import("node:crypto");
  for (const pin of Object.values(SOURCE_PINS)) {
    // DG-356: a pack's files are pinned in that pack's checks, never in core provenance.
    assert.ok(
      !pin.source.startsWith("pack/"),
      `A core source pin names a pack file: ${pin.source}`,
    );
    assert.equal(
      createHash("sha256")
        .update(
          pin.hashMode === "sha256-digests-zeroed"
            ? read(pin.source).replace(/[a-f0-9]{64}/g, "0".repeat(64))
            : read(pin.source),
        )
        .digest("hex"),
      pin.sha256,
      `Review source drift: ${pin.source}`,
    );
  }
});

test("every transitive runtime dependency has a release source pin", async () => {
  const { SOURCE_PINS } =
    await import("../../src/illustration/authoring/provenance-v1.mjs");
  const visited = new Set();
  const visit = (path) => {
    if (visited.has(path)) return;
    visited.add(path);
    assert.ok(SOURCE_PINS[path], `Missing transitive source pin: ${path}`);
    const source = read(path);
    for (const match of source.matchAll(
      /(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g,
    )) {
      if (match[1].startsWith("node:")) continue;
      assert.ok(
        match[1].startsWith("."),
        `Unpinned runtime package: ${match[1]}`,
      );
      visit(posix.normalize(posix.join(posix.dirname(path), match[1])));
    }
  };
  visit("src/illustration/authoring/index.mjs");
  visit("scripts/illustration-author.mjs");
  assert.ok(visited.size >= 18);
});
