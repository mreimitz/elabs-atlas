// DG-606 (phase A, part b): the documents and diagrams read parts of a design system.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  diagramsPart,
  documentsPart,
  MAX_DESIGN_PARTS,
  MAX_LABEL,
  MAX_USAGE_DOCUMENTS,
  MAX_USAGE_TITLE,
  pagesOf,
} from "../../server/managed/design-system-documents-diagrams.mjs";
import {
  systemDetail,
  usageSummary,
} from "../../server/managed/design-systems.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";

const member = (kind, name, label) => ({
  kind,
  documentId: `id-${name}`,
  name,
  label,
  version: "1.0.0",
  publicationId: `pub-${name}`,
});
const WHITEPAPER = {
  family: "whitepaper",
  contents: false,
  zones: {
    "cover-logo": {
      content: { logo: "primary" },
      on: "cover",
      anchor: "top-left",
    },
    "cover-art": {
      content: { art: "streak" },
      on: "cover",
      anchor: "right-middle",
      size: 0.4,
      bleed: true,
    },
    "chapter-art": {
      content: { art: "data-lines" },
      on: "chapter",
      rect: { x: 0.5, y: 0.8, w: 0.4, h: 0.1 },
    },
    broken: { content: {} },
  },
};
const members = [
  member("theme", "corporate", "Corporate"),
  member("story-template", "deck", "Deck"),
  member("document-design", "plain", "Plain"),
  member("document-design", "whitepaper", "Whitepaper"),
];

test("documents: a design's uses name five readable documents by title (DG-623)", () => {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const uses = [
    { id: id(1), title: "Zeta" },
    { id: id(2), title: "Alpha" },
    { id: id(3), title: "" },
    { id: id(4), title: "y".repeat(MAX_USAGE_TITLE + 3) },
    { id: id(5), title: "Mu" },
    { id: id(6), title: "Beta" },
    { id: id(2), title: "Alpha twice" },
    { id: "not-an-id", title: "Hostile" },
  ];
  const part = documentsPart({
    members: [member("document-design", "plain", "Plain")],
    manifestOf: () => ({ family: "plain" }),
    usageOf: () => uses,
  });
  const { usage } = part.designs[0];
  assert.equal(usage.documents, 6, "each document once, a hostile id left out");
  assert.equal(usage.assets.length, MAX_USAGE_DOCUMENTS);
  assert.deepEqual(
    usage.assets.map((a) => a.title),
    ["Alpha", "Beta", "Mu", "Untitled", "y".repeat(MAX_USAGE_TITLE)],
  );
  const none = documentsPart({
    members: [member("document-design", "plain", "Plain")],
    manifestOf: () => ({ family: "plain" }),
    usageOf: () => [],
  });
  assert.deepEqual(none.designs[0].usage, { documents: 0, assets: [] });
});

test("documents: only document designs, with pages, parts and usage", () => {
  const part = documentsPart({
    members,
    manifestOf: (m) =>
      m.name === "whitepaper" ? WHITEPAPER : { family: "plain" },
    usageOf: (m) => (m.name === "plain" ? 18 : null),
  });
  assert.equal(part.total, 2);
  assert.deepEqual(
    part.designs.map((d) => d.name),
    ["plain", "whitepaper"],
  );
  const [plain, paper] = part.designs;
  assert.deepEqual(plain.usage, { documents: 18, assets: [] });
  assert.deepEqual(paper.usage, { documents: null, assets: [] });
  assert.equal(plain.contents, true);
  assert.deepEqual(
    plain.pages.map((p) => p.kind),
    ["cover", "contents", "chapter"],
  );
  assert.deepEqual(
    paper.pages.map((p) => p.kind),
    ["cover", "chapter"],
  );
  assert.deepEqual(
    paper.parts.map((p) => [p.id, p.label, p.content, p.piece, p.on, p.anchor]),
    [
      ["cover-logo", "Logo", "logo", "primary", "cover", "top-left"],
      ["cover-art", "Cover art", "art", "streak", "cover", "right-middle"],
      ["chapter-art", "Page art", "art", "data-lines", "chapter", null],
    ],
  );
  assert.deepEqual(paper.parts[2].rect, { x: 0.5, y: 0.8, w: 0.4, h: 0.1 });
  assert.equal(paper.parts[1].bleed, true);
});

test("documents: no theme colour appears anywhere in the part", () => {
  const part = documentsPart({
    members,
    manifestOf: () => ({
      family: "plain",
      overrides: { brand: { accent: "#c2410c" } },
    }),
  });
  assert.doesNotMatch(JSON.stringify(part), /#[0-9a-f]{6}|overrides|colour/i);
});

test("documents: a closing zone adds the closing band page; nothing loaded stays empty", () => {
  assert.deepEqual(
    pagesOf({ zones: { band: { content: { art: "x" }, on: "closing" } } }).map(
      (p) => p.kind,
    ),
    ["cover", "contents", "chapter", "closing"],
  );
  assert.deepEqual(documentsPart(), { designs: [], total: 0 });
  assert.equal(documentsPart({ members }).designs[0].family, "plain");
});

const roles = {
  "diagram.hero": "#1e6fa8",
  "diagram.other": "#d0e268",
  "diagram.zone": "#f2f3f5",
  "diagram.infra": "#4f5a00",
  "diagram.typography": "#3d434b",
  "diagram.muted": "#5f6670",
};
const effective = (extra = {}) => ({
  light: { roles },
  dark: { roles: { ...roles, "diagram.zone": "#2f3742" } },
  ...extra,
});

test("diagrams: node, flow, zone and infrastructure styles from the theme's roles", () => {
  const part = diagramsPart(effective());
  assert.equal(part.authored, false);
  assert.deepEqual(
    part.nodes.map((n) => [n.id, n.fill.light]),
    [
      ["hero", "#1e6fa8"],
      ["other", "#d0e268"],
    ],
  );
  assert.deepEqual(part.flows[0].stroke, { light: "#5f6670", dark: "#5f6670" });
  assert.equal(part.flows[1].dash, "6 4");
  assert.deepEqual(part.zones.fill, { light: "#f2f3f5", dark: "#2f3742" });
  assert.equal(part.zones.accents.length, 5);
  assert.equal(part.infrastructure.fill.light, "#4f5a00");
  assert.deepEqual(part.counts, {
    nodes: 2,
    flows: 2,
    zones: 5,
    infrastructure: 1,
  });
});

test("diagrams: an authored technical look overrides the defaults; variables fall back", () => {
  const part = diagramsPart(
    effective({
      diagramLook: {
        technical: {
          flows: { data: { stroke: "#FF0000", width: 3, dash: "6 5" } },
          zones: {
            radius: 12,
            accentHeight: 4,
            accents: { sources: "#00aa00", targets: "var(--border)" },
          },
        },
      },
    }),
  );
  assert.equal(part.authored, true);
  assert.deepEqual(part.flows[0].stroke, { light: "#ff0000", dark: "#ff0000" });
  assert.equal(part.flows[0].width, 3);
  assert.equal(part.flows[0].dash, "6 5");
  assert.equal(part.zones.radius, 12);
  assert.equal(part.zones.accentHeight, 4);
  const by = Object.fromEntries(
    part.zones.accents.map((a) => [a.id, a.colour]),
  );
  assert.equal(by.sources.light, "#00aa00");
  assert.equal(by.targets.light, "#5f6670");
});

test("diagrams: a theme without diagram roles gives null colours, never throws", () => {
  const part = diagramsPart(mergeThemeLayers([]));
  assert.equal(part.nodes.length, 2);
  assert.equal(JSON.parse(JSON.stringify(part)).counts.flows, 2);
});

/** The contract's `DesignSystem`, compiled as the DG-606 contract test does. */
async function designSystemSchema() {
  const contract = JSON.parse(
    await readFile(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  return ajv.compile({
    $ref: "#/components/schemas/DesignSystem",
    components: contract.components,
  });
}

test("documents and diagrams: words clipped to 80, parts bounded, long zone keys left out; the read meets the contract", async () => {
  const long = (length, letter = "a") => letter.repeat(length);
  // The contract's bound on a zone key: a longer one is left out, never cut.
  const MAX_KEY = 128;
  const paper = {
    kind: "document-design",
    documentId: "44444444-4444-4444-8444-444444444444",
    name: "paper",
    label: long(MAX_LABEL + 1, "L"),
    version: "1.0.0",
    publicationId: "22222222-2222-4222-8222-222222222222",
  };
  const manifest = {
    family: long(MAX_LABEL + 1, "f"),
    zones: Object.fromEntries([
      [long(MAX_KEY + 1, "z"), { content: { logo: "mark" } }],
      [
        long(MAX_KEY, "k"),
        {
          content: { art: long(MAX_LABEL + 1, "p") },
          on: long(MAX_LABEL + 1, "o"),
          anchor: long(MAX_LABEL + 1, "a"),
        },
      ],
      ...Array.from({ length: MAX_DESIGN_PARTS + 1 }, (_, i) => [
        `zone-${i}`,
        { content: { text: "t" } },
      ]),
    ]),
  };
  const effective = {
    ...mergeThemeLayers([]),
    diagramLook: {
      technical: {
        flows: {
          data: {
            dash: long(MAX_LABEL + 1, "d"),
            marker: long(MAX_LABEL + 1, "m"),
          },
          control: { dash: "", marker: 5 },
        },
      },
    },
  };

  const [design] = documentsPart({
    members: [paper],
    manifestOf: () => manifest,
  }).designs;
  assert.equal(design.label, long(MAX_LABEL, "L"));
  assert.equal(design.family, long(MAX_LABEL, "f"));
  assert.equal(design.parts.length, MAX_DESIGN_PARTS);
  assert.equal(
    design.parts.some((part) => part.id.length > MAX_KEY),
    false,
    "a zone key over 128 characters is left out, never cut",
  );
  const [kept] = design.parts;
  assert.equal(kept.id, long(MAX_KEY, "k"));
  assert.equal(kept.label.length, MAX_LABEL);
  assert.equal(kept.piece, long(MAX_LABEL, "p"));
  assert.equal(kept.on, long(MAX_LABEL, "o"));
  assert.equal(kept.anchor, long(MAX_LABEL, "a"));

  const [data, control] = diagramsPart(effective).flows;
  assert.equal(data.dash, long(MAX_LABEL, "d"));
  assert.equal(data.marker, long(MAX_LABEL, "m"));
  // An empty or non-text word falls back to the shipped default.
  assert.equal(control.dash, "6 4");
  assert.equal(control.marker, "arrow");

  // The same inputs through the read: the detail meets `DesignSystem`.
  const validate = await designSystemSchema();
  const detail = systemDetail(
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "house",
      label: "House",
      official: true,
      lives: { area: "design", folderId: null, path: [] },
      isDefault: false,
      members: [paper],
    },
    effective,
    { ...usageSummary([], "1.0.0"), complete: true },
    {},
    new Map([[paper.documentId, manifest]]),
  );
  assert.deepEqual(detail.documents.designs[0], design);
  assert.deepEqual(detail.diagrams.flows, [data, control]);
  assert.ok(validate(detail), JSON.stringify(validate.errors?.slice(0, 3)));
});
