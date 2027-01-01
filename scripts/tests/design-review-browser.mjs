// DG-326: the screens of a design's review in a real browser, on the harness tests/design-area/
// served by a throwaway Vite server (port 5311 + the local testPortOffset, ATLAS_DESIGN_REVIEW_PORT; never a dev server's port). No
// Docker, no Atlas server: the pages are the hosted `DesignAreaPage` and `ReviewsModal` with the
// real managed client, and the test answers every `/api/` request (request interception) with
// bodies the managed API contract accepts (each validated against schema/managed-api.v1.json).
// The whole flow against the real server is the walk's `designReviewWalk`.
//
// - New draft: who sees it where; the dialog's loading, failed, refused and earlier-version states;
//   by keyboard alone, Escape cancels and gives focus back; a phone does not offer it.
// - Waiting for review on the overview: filled, empty, failed with Retry; a long name truncates.
// - The Approve gate: disabled with the reason while the report loads and until it has been opened;
//   a report that fails keeps it disabled; a person the server refuses sees no Approve.
// - The report: filled, capped, major with what stays, contrast drops, nothing follows, not past the
//   current version, restricted, unreadable, capacity with Retry, failed with Retry; a sample's
//   text follows its look in either app scheme.
// - DG-552, the Preview tab: the proposed theme, a story design and a document design drawn in
//   light and dark, then on real work by the slide, print and figure renderers; a sample that does
//   not load; a new design has a Preview and no report; refused, and failed with Retry; the phone.
// - Conflict (the base moved), read-only (decided), a refused approve, the published notice and
//   its whole list.
// - Text contrast AA, a visible focus ring 3:1, no sideways scroll at 390 (the document's or any
//   pane's inside it), long names at 1280, 1024, 768 and 390, reduced motion, no page or console
//   error.
// - ATLAS_DESIGN_REVIEW_SHOTS=<dir> saves every state; ATLAS_DESIGN_REVIEW_ONLY=<pattern> runs only
//   the checks whose name matches it.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import {
  documentBody,
  managedValidator,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";
import { withoutUsage } from "./helpers/design-system-without-usage.mjs";
import { contrastProblems, focusRing } from "./helpers/browser-a11y.mjs";
import { starterDesignContent } from "../build-managed.mjs";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";
import {
  SHIPPED_BASE,
  designLayer,
  mergeThemeLayers,
} from "../../src/spec/theme-resolution.mjs";
import { contractFromManifest } from "../../server/managed/story-template.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";
import { testPort, localSettings } from "../../server/local-settings.mjs";
const DEV_SERVER_PORTS = (({ devPort, previewPort, serverPort }) => [
  devPort,
  previewPort,
  serverPort,
])(localSettings());

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active pack's corporate story design when its starters ship one, else the frozen 1.1.2
// corporate design (a test fixture), so the scenario runs under every organization pack.
async function corporateStoryText() {
  const pack = loadOrganizationPack({ root });
  const file = pack.manifest.starters?.folder
    ? join(
        pack.directory,
        pack.manifest.starters.folder,
        "templates/corporate.story-template.yaml",
      )
    : null;
  return file && existsSync(file) ? readFile(file, "utf8") : CORPORATE_1_1_2;
}
/** A server's own sentence, long enough to take three lines or more in a phone's toast. */
const LONG_REFUSAL =
  "This draft cannot be published now because the design it follows moved to a new major version while it was waiting. Open the draft and check it against that version first.";
const port = Number(process.env.ATLAS_DESIGN_REVIEW_PORT ?? testPort(5311));
if (DEV_SERVER_PORTS.includes(port))
  throw new Error(
    "That port belongs to a dev server (the pack's local settings); choose another.",
  );
const shots = process.env.ATLAS_DESIGN_REVIEW_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const only = process.env.ATLAS_DESIGN_REVIEW_ONLY
  ? new RegExp(process.env.ATLAS_DESIGN_REVIEW_ONLY)
  : null;

// ── The fixtures ──────────────────────────────────────────────────────────────────────────

const PEOPLE = {
  erin: {
    id: "00000000-0000-4000-8000-00000000e001",
    displayName: "Erin Admin",
  },
  dana: {
    id: "00000000-0000-4000-8000-00000000d001",
    displayName: "Dana Owner",
  },
  chris: {
    id: "00000000-0000-4000-8000-00000000c001",
    displayName: "Chris Reader",
  },
};
const id = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const FOLDERS = {
  root: id(0x100),
  themes: id(0x101),
  stories: id(0x102),
  documents: id(0x103),
};
const SLOTS = {
  themes: "design-themes",
  stories: "design-stories",
  documents: "design-documents",
};
const KINDS = {
  themes: "theme",
  stories: "story-template",
  documents: "document-design",
};
const NAME_KEYS = { themes: "theme", stories: "template", documents: "design" };

const shipped = await starterDesignContent(root);
const DESIGNS = [];
let next = 0x200;
for (const [path, text] of shipped) {
  const section = path.startsWith("designs/themes/")
    ? "themes"
    : path.startsWith("designs/document-designs/")
      ? "documents"
      : null;
  if (section) DESIGNS.push({ section, text });
}
DESIGNS.push({
  section: "stories",
  text: await corporateStoryText(),
});
for (const design of DESIGNS) {
  const manifest = parse(design.text);
  design.id = id(next++);
  design.publicationId = id(next++);
  design.earlierPublicationId = id(next++);
  design.revisionId = id(next++);
  design.manifest = manifest;
  design.name = manifest[NAME_KEYS[design.section]];
  design.title = manifest.label ?? design.name;
  design.version = manifest.version;
}
const byName = (section, name) =>
  DESIGNS.find((d) => d.section === section && d.name === name);
const CORPORATE = byName("themes", "corporate");
const WHITEPAPER = byName("documents", "whitepaper");
const STORY_DESIGN = byName("stories", "corporate");
assert.ok(CORPORATE && WHITEPAPER && STORY_DESIGN);

function valid(name, body) {
  const validate = managedValidator(name);
  assert.ok(
    validate(body),
    `${name} fixture: ${JSON.stringify(validate.errors?.slice(0, 3))}`,
  );
  return body;
}

const folder = (key, parentId, name, slot) => ({
  id: FOLDERS[key],
  parentId,
  name,
  accessMode: "inherited",
  ownerIds: [PEOPLE.erin.id],
  policyRevision: "1",
  slot,
});

const ROLES = {
  admin: {
    administrator: true,
    subject: PEOPLE.erin,
    changes: { themes: true, stories: true, documents: true },
  },
  owner: {
    administrator: false,
    subject: PEOPLE.dana,
    changes: { themes: false, stories: false, documents: true },
  },
  reader: {
    administrator: false,
    subject: PEOPLE.chris,
    changes: { themes: false, stories: false, documents: false },
  },
};

const SYSTEM_ID = "6f1d2c34-5b7e-4a90-8c12-3d4e5f60718a";
// DG-605: the design system fixtures address their pictures at /api/v1/theme-artwork (format
// svg); this plain picture stands in for them, as in design-area-browser.mjs.
const ARTWORK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#6b7280"/></svg>';
const SYSTEM_PUBLICATION = "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293";
const PAGE_OF = {
  themes: "colours",
  stories: "slides",
  documents: "documents",
};
/** A list of one kind of design: all of this harness's designs are in no system (`unfiled`). */
const listHash = (section) =>
  section === "artwork"
    ? `#m/design/${SYSTEM_ID}/artwork`
    : `#m/design/unfiled/${PAGE_OF[section]}`;

const designArea = (role) =>
  valid("DesignArea", {
    root: folder("root", null, "Design", "design-root"),
    children: {
      items: [
        folder("themes", FOLDERS.root, "Themes", SLOTS.themes),
        folder("stories", FOLDERS.root, "Story designs", SLOTS.stories),
        folder("documents", FOLDERS.root, "Document designs", SLOTS.documents),
      ],
      nextCursor: null,
    },
    viewer: {
      administrator: ROLES[role].administrator,
      sections: ["themes", "stories", "documents"].map((section) => ({
        folderId: FOLDERS[section],
        changes: ROLES[role].changes[section],
        owners:
          section === "documents" ? [PEOPLE.erin, PEOPLE.dana] : [PEOPLE.erin],
      })),
    },
    defaults: {
      theme: CORPORATE.id,
      "story-template": STORY_DESIGN.id,
      "document-design": byName("documents", "plain").id,
    },
    // DG-603: one design system holds none of these designs, so every list is the `unfiled` one;
    // Artwork needs a system to open under.
    packages: [
      {
        documentId: SYSTEM_ID,
        name: "corporate",
        label: "Corporate",
        version: "1.4.0",
        publicationId: SYSTEM_PUBLICATION,
        members: [],
      },
    ],
  });

const item = (design) => ({
  id: design.id,
  folderId: FOLDERS[design.section],
  title: design.title,
  kind: KINDS[design.section],
  owner: PEOPLE.erin,
  publicationId: design.publicationId,
  publicationNumber: 2,
  publishedAt: "2026-11-08T09:00:00.000Z",
  displayMetadataStatus: "recorded",
});

const snapshot = (revisionId, yaml) => ({
  root: {
    snapshotId: `snapshot:${revisionId.replaceAll("-", "")}`,
    revisionId,
    yaml,
    schemaVersion: "1",
    contentHash: `sha256:${"a".repeat(64)}`,
    valid: true,
    diagnostics: [],
  },
  components: [],
  catalog: [],
  assets: [],
  rendererVersion: "atlas-1",
  manifestVersion: 2,
  manifestHash: `sha256:${"a".repeat(64)}`,
});

const access = (capabilities = {}) => ({
  role: "reader",
  capabilities,
  boundaryId: null,
});

const publicPublication = (design, number = 2, publicationId) => ({
  id: publicationId ?? design.publicationId,
  documentId: design.id,
  number,
  revisionId: design.revisionId,
  author: PEOPLE.erin,
  approver: PEOPLE.erin,
  createdAt:
    number === 2 ? "2026-11-08T09:00:00.000Z" : "2026-10-01T09:00:00.000Z",
  rendererVersion: "atlas-1",
  title: design.title,
  kind: KINDS[design.section],
  displayMetadataStatus: "recorded",
});

const published = (design) =>
  valid("PublishedDocument", {
    document: item(design),
    publication: publicPublication(design),
    snapshot: snapshot(design.revisionId, design.text),
    access: access(),
  });

// A look is the real thing: a theme's content-root CSS from the same code the report uses.
const lookOf = (lookId, manifest) => {
  const emitted = emitThemeRoot(
    mergeThemeLayers(
      [
        {
          origin: `theme:${manifest.theme}`,
          layer: designLayer("theme", manifest),
        },
      ],
      SHIPPED_BASE,
      { name: manifest.theme, version: manifest.version },
    ),
  );
  return {
    id: lookId,
    attributes: emitted.attributes,
    light: { style: emitted.light.style },
    dark: { style: emitted.dark.style },
  };
};
const CURRENT_LOOK = "aaaaaaaaaaaaaaaa";
const PROPOSED_LOOK = "bbbbbbbbbbbbbbbb";
const PROPOSED_ACCENT = "#B3261E";
/** The proposal recolours these roles wherever the pack's corporate theme wrote their values. */
const PROPOSED_THEME = JSON.parse(
  Object.entries({
    accent: PROPOSED_ACCENT,
    "accent-strong": "#8C1D18",
    "surface-dark": "#3A1E5C",
    "surface-dark-deep": "#2A1444",
  }).reduce(
    (text, [role, value]) =>
      text.replaceAll(
        JSON.stringify(CORPORATE.manifest.brand[role]),
        JSON.stringify(value),
      ),
    JSON.stringify({ ...CORPORATE.manifest, version: "1.1.0" }),
  ),
);
const LOOKS = [
  lookOf(CURRENT_LOOK, CORPORATE.manifest),
  lookOf(PROPOSED_LOOK, PROPOSED_THEME),
];

// ── DG-552: the preview's answer ──────────────────────────────────────────────────────────

/** One effective theme of the answer: the proposed theme, under a design's own values. */
function previewTheme(themeId, kind = null, manifest = null) {
  const layers = [
    ...(kind
      ? [{ origin: `${kind}:own`, layer: designLayer(kind, manifest) }]
      : []),
    {
      origin: `theme:${CORPORATE.name}`,
      layer: designLayer("theme", PROPOSED_THEME),
    },
  ];
  const theme = {
    name: CORPORATE.name,
    version: "1.1.0",
    publicationId: null,
  };
  const effective = mergeThemeLayers(layers, SHIPPED_BASE, {
    name: theme.name,
    version: theme.version,
  });
  return {
    id: themeId,
    theme: {
      theme,
      design: null,
      package: null,
      chain: [],
      problems: [],
      defaults: [],
      effective,
      root: emitThemeRoot(effective),
    },
  };
}

const PREVIEW_STORY = `---
template: ${STORY_DESIGN.name}
title: "Quarterly results"
---

--- {#s-first layout=cover}
# Quarterly results

--- {#s-second layout=title-content}
# What changed this quarter

Revenue grew in every region.

--- {#s-third layout=title-content}
# What comes next

Two launches and one new region.

--- {#s-fourth layout=title-content}
# Questions

Ask anything.
`;
const PREVIEW_DOC = `---
title: Security whitepaper
type: Whitepaper
design: ${WHITEPAPER.name}
---

# Security whitepaper

## How access works {#access}

Every read is checked on the server. A person sees what their role allows.

| Role | May read | May publish |
| ---- | -------- | ----------- |
| Reader | Yes | No |
| Owner | Yes | Yes |
`;
const PREVIEW_DIAGRAM = `diagram: "2"
kind: marketecture
title: Order flow
regions:
  - id: row
    type: row
    children:
      - { id: shop, label: Shop, size: card, caption: Takes the order. }
      - { id: billing, label: Billing, size: card, caption: Sends the invoice. }
`;
/** What the samples hold, by document: their stored text, or null for one that does not load. */
const PREVIEW_TEXTS = new Map([
  [id(0xc01), PREVIEW_DIAGRAM],
  [id(0xc02), PREVIEW_STORY],
  // An example that names a design nobody knows here is drawn under the proposed one.
  [
    id(0xc03),
    PREVIEW_STORY.replace(/^template: .*$/m, "template: another-design"),
  ],
  [id(0xc04), null],
  [id(0xc05), PREVIEW_DOC],
]);
const previewSample = (n, kind, title, follows = true, published = true) => ({
  kind,
  documentId: id(0xc00 + n),
  title,
  publicationId: published ? id(0xd00 + n) : null,
  revisionId: id(0xe00 + n),
  follows,
});

/** `variant`: `ready`, `long-name`, `added` (a new story design), `bare` (no samples). */
function previewBody(variant, proposalId) {
  const name = (title) =>
    variant === "long-name" ? `${title} ${LONG}` : title;
  const theme = {
    kind: "theme",
    name: CORPORATE.name,
    documentId: CORPORATE.id,
    change: "changed",
    version: "1.1.0",
    previousVersion: "1.0.0",
    manifest: PROPOSED_THEME,
    theme: "a".repeat(16),
    contract: null,
    samples: [previewSample(1, "diagram", name("Order flow"))],
  };
  const story = {
    kind: "story-template",
    name: STORY_DESIGN.name,
    documentId: STORY_DESIGN.id,
    change: variant === "added" ? "added" : "unchanged",
    version: STORY_DESIGN.version,
    previousVersion: variant === "added" ? null : STORY_DESIGN.version,
    manifest: STORY_DESIGN.manifest,
    theme: "b".repeat(16),
    contract: contractFromManifest(STORY_DESIGN.manifest),
    samples: [
      previewSample(2, "story", name("Quarterly results")),
      previewSample(3, "story", name("Partner update"), false, false),
      previewSample(4, "story", name("Sales kickoff"), false),
    ],
  };
  const paper = {
    kind: "document-design",
    name: WHITEPAPER.name,
    documentId: WHITEPAPER.id,
    change: "unchanged",
    version: WHITEPAPER.version,
    previousVersion: WHITEPAPER.version,
    manifest: WHITEPAPER.manifest,
    theme: "c".repeat(16),
    contract: null,
    samples: [previewSample(5, "doc", name("Security whitepaper"))],
  };
  const designs =
    variant === "added"
      ? [{ ...story, samples: [] }]
      : [theme, story, paper].map((one) =>
          variant === "bare" ? { ...one, samples: [] } : one,
        );
  const themes = [
    previewTheme("a".repeat(16)),
    previewTheme("b".repeat(16), "story-template", STORY_DESIGN.manifest),
    previewTheme("c".repeat(16), "document-design", WHITEPAPER.manifest),
  ].filter((one) => designs.some((design) => design.theme === one.id));
  return valid("DesignPreview", {
    proposalId,
    package: null,
    designs,
    themes,
    omitted: 0,
    chosenSamples: [],
  });
}

const LONG =
  "for the northern region with every appendix, annex and supplementary reference table kept together, along with the regional rollout notes of each quarter so far and the people who wrote them";

const sample = (
  n,
  kind,
  title,
  { outcome = "follows", to = "1.1.0" } = {},
) => ({
  kind,
  documentId: id(0x900 + n),
  title,
  publicationId: id(0xa00 + n),
  revisionId: id(0xb00 + n),
  outcome,
  current: { version: "1.0.0", look: CURRENT_LOOK },
  proposed: { version: to, look: PROPOSED_LOOK },
});

const group = (count, samples, extra = {}) => ({
  count,
  stays: 0,
  pinned: 0,
  complete: true,
  samples,
  ...extra,
});

const THEME_VIEWER = { author: false, reviewer: true, mayApprove: true };

function impactBody(variant, proposalId, viewer = THEME_VIEWER) {
  const base = {
    proposalId,
    kind: "theme",
    name: CORPORATE.name,
    currentVersion: "1.0.0",
    proposedVersion: "1.1.0",
    step: "minor",
    viewer,
    looks: LOOKS,
    contrastDrops: [],
    staysOnOldMajor: { total: 0, complete: true, items: [] },
    manifests: null,
    package: null,
    members: [],
  };
  const name = (title) =>
    variant === "long-name" ? `${title} ${LONG}` : title;
  const filled = {
    designs: group(2, [sample(1, "story-template", name("Corporate"))], {
      pinned: 1,
    }),
    stories: group(
      41,
      [
        sample(2, "story", name("Quarterly results")),
        sample(3, "story", name("Sales kickoff")),
        sample(4, "story", name("Partner update")),
      ],
      { pinned: 2 },
    ),
    documents: group(17, [
      sample(5, "doc", name("Security whitepaper")),
      sample(6, "doc", name("Onboarding guide")),
    ]),
    diagrams: group(128, [sample(7, "diagram", name("Order flow"))]),
    illustrations: group(9, [sample(8, "diagram", name("Team map"))]),
  };
  switch (variant) {
    case "empty":
      return valid("DesignImpact", {
        ...base,
        followers: {
          designs: group(0, []),
          stories: group(0, []),
          documents: group(0, []),
          diagrams: group(0, []),
          illustrations: group(0, []),
        },
      });
    case "capped":
      return valid("DesignImpact", {
        ...base,
        followers: {
          ...filled,
          diagrams: group(500, filled.diagrams.samples, { complete: false }),
        },
      });
    case "contrast":
      return valid("DesignImpact", {
        ...base,
        followers: filled,
        contrastDrops: [
          {
            scheme: "light",
            role: "accent",
            on: "surface",
            kind: "text",
            threshold: 4.5,
            currentRatio: 5.1,
            proposedRatio: 3.2,
          },
          {
            scheme: "dark",
            role: "ink",
            on: "surface-dark",
            kind: "graphic",
            threshold: 3,
            currentRatio: null,
            proposedRatio: 2.4,
          },
        ],
      });
    case "major":
      return valid("DesignImpact", {
        ...base,
        proposedVersion: "2.0.0",
        step: "major",
        followers: {
          designs: group(
            0,
            [
              sample(1, "story-template", name("Corporate"), {
                outcome: "stays",
                to: "1.0.0",
              }),
            ],
            { stays: 2 },
          ),
          stories: group(
            3,
            [
              sample(2, "story", name("Quarterly results"), { to: "2.0.0" }),
              sample(3, "story", name("Sales kickoff"), {
                outcome: "stays",
                to: "1.0.0",
              }),
            ],
            { stays: 38 },
          ),
          documents: group(0, [], { stays: 17 }),
          diagrams: group(128, [
            sample(7, "diagram", name("Order flow"), { to: "2.0.0" }),
          ]),
          illustrations: group(0, []),
        },
        staysOnOldMajor: {
          total: 57,
          complete: true,
          items: [
            {
              kind: "story-template",
              documentId: id(0x901),
              title: name("Corporate"),
              version: "1.0.0",
            },
            {
              kind: "story",
              documentId: id(0x903),
              title: name("Sales kickoff"),
              version: "1.0.0",
            },
          ],
        },
      });
    // The same major, with names as long as people give them.
    case "major-long": {
      const major = impactBody("major", proposalId, viewer);
      const [first, second] = major.staysOnOldMajor.items;
      return valid("DesignImpact", {
        ...major,
        staysOnOldMajor: {
          ...major.staysOnOldMajor,
          items: [
            { ...first, title: "Sales kickoff for the northern region" },
            { ...second, title: `Quarterly results ${LONG}` },
          ],
        },
      });
    }
    // What the walk's real theme major reads: a few of each, most of them approved.
    case "major-small":
      return valid("DesignImpact", {
        ...base,
        proposedVersion: "2.0.0",
        step: "major",
        followers: {
          designs: group(
            0,
            [
              sample(1, "story-template", name("Corporate"), {
                outcome: "stays",
                to: "1.0.0",
              }),
            ],
            { stays: 2 },
          ),
          stories: group(
            0,
            [
              sample(2, "story", name("Quarterly results"), {
                outcome: "stays",
                to: "1.0.0",
              }),
            ],
            { stays: 1 },
          ),
          documents: group(
            0,
            [
              sample(5, "doc", name("Security whitepaper"), {
                outcome: "stays",
                to: "1.0.0",
              }),
            ],
            { stays: 1 },
          ),
          diagrams: group(1, [
            sample(7, "diagram", name("Order flow"), { to: "2.0.0" }),
          ]),
          illustrations: group(1, [
            sample(8, "diagram", name("Team map"), { to: "2.0.0" }),
          ]),
        },
        staysOnOldMajor: {
          total: 4,
          complete: true,
          items: [
            {
              kind: "story-template",
              documentId: id(0x901),
              title: name("Corporate"),
              version: "1.0.0",
            },
            {
              kind: "story",
              documentId: id(0x903),
              title: name("Quarterly results"),
              version: "1.0.0",
            },
          ],
        },
      });
    case "major-capped":
      return valid("DesignImpact", {
        ...base,
        proposedVersion: "2.0.0",
        step: "major",
        followers: {
          designs: group(0, []),
          stories: group(
            3,
            [sample(2, "story", name("Quarterly results"), { to: "2.0.0" })],
            { stays: 497, complete: false },
          ),
          documents: group(0, []),
          diagrams: group(
            500,
            [sample(7, "diagram", name("Order flow"), { to: "2.0.0" })],
            { complete: false },
          ),
          illustrations: group(0, []),
        },
        staysOnOldMajor: { total: 497, complete: true, items: [] },
      });
    case "not-past":
      return valid("DesignImpact", {
        ...base,
        currentVersion: "1.2.0",
        proposedVersion: "1.1.0",
        step: null,
        followers: filled,
      });
    case "first":
      return valid("DesignImpact", {
        ...base,
        currentVersion: null,
        step: null,
        followers: {
          designs: group(0, []),
          stories: group(0, []),
          documents: group(0, []),
          diagrams: group(0, []),
          illustrations: group(0, []),
        },
      });
    case "no-samples":
      return valid("DesignImpact", {
        ...base,
        followers: {
          designs: group(2, []),
          stories: group(41, []),
          documents: group(17, []),
          diagrams: group(128, []),
          illustrations: group(9, []),
        },
      });
    case "document":
      return valid("DesignImpact", {
        ...base,
        kind: "document-design",
        name: WHITEPAPER.name,
        looks: LOOKS,
        followers: {
          documents: group(5, [
            sample(5, "doc", name("Security whitepaper")),
            sample(6, "doc", name("Onboarding guide")),
          ]),
        },
        contrastDrops: [],
        manifests: {
          current: WHITEPAPER.manifest,
          proposed: { ...WHITEPAPER.manifest, version: "1.1.0" },
        },
      });
    default:
      return valid("DesignImpact", { ...base, followers: filled });
  }
}

/** What an approval answers about its followers, in the lengths the notice has to hold. */
function publishedReach(variant) {
  const row = (at, kind, title, stays, diagnosticTotal = 0) => ({
    kind,
    documentId: id(0xa00 + at),
    title,
    version: stays ? "1.1.0" : "2.0.0",
    stays,
    diagnosticTotal,
  });
  // The same outcome as the walk's real major: 2 took it and 4 stayed.
  const six = [
    row(1, "story-template", "Review story design", true),
    row(2, "document-design", "Review document design", true),
    row(3, "story", "Review story", true),
    row(4, "doc", "Review document", true),
    row(5, "diagram", "Review picture", false),
    row(6, "diagram", "Review sketch", false),
  ];
  switch (variant) {
    case "six":
      return { version: "2.0.0", follows: 2, stays: 4, followers: six };
    case "many":
      return {
        version: "2.0.0",
        follows: 8,
        stays: 4,
        followers: [
          ...six,
          ...[7, 8, 9, 10, 11, 12].map((at) =>
            row(at, "diagram", `Review diagram ${at}`, false),
          ),
        ],
      };
    case "long":
      return {
        version: "2.0.0",
        follows: 1,
        stays: 1,
        followers: [
          row(1, "story", `Quarterly results ${LONG}`, true, 2),
          row(2, "diagram", `Order flow ${LONG}`, false),
        ],
      };
    // The same counts as the report's major, and every row past the list's limit.
    case "stopped":
      return {
        version: "2.0.0",
        follows: 131,
        stays: 57,
        listStopped: true,
        followers: Array.from({ length: 100 }, (_, at) =>
          row(at + 1, "diagram", `Review diagram ${at + 1}`, at < 57),
        ),
      };
    case "stopped-none":
      return {
        version: "2.0.0",
        follows: 131,
        stays: 57,
        listStopped: true,
        followers: [],
      };
    // The scan itself stopped, so the counts are the ones that may be higher.
    case "capped":
      return {
        version: "2.0.0",
        complete: false,
        listStopped: true,
        follows: 503,
        stays: 497,
        followers: six,
      };
    case "none":
      return { version: "2.0.0", follows: 197, stays: 4, followers: [] };
    default:
      return {
        version: "2.0.0",
        follows: 197,
        stays: 0,
        followers: [
          {
            kind: "story",
            documentId: id(0x902),
            title: "Quarterly results",
            version: "2.0.0",
            stays: false,
            diagnosticTotal: 0,
          },
          {
            kind: "doc",
            documentId: id(0x905),
            title: "Security whitepaper",
            version: "2.0.0",
            stays: false,
            diagnosticTotal: 2,
          },
        ],
      };
  }
}

const PROPOSAL = id(0x700);
const DECIDED_STATUS = {
  reject: "rejected",
  "request-changes": "changes-requested",
  withdraw: "withdrawn",
};
const NEW_DRAFT = id(0x710);
const proposedText = CORPORATE.text.replace(/^version: .*$/m, "version: 1.1.0");

function reviewProposal(role, options = {}) {
  const { status = "submitted", base = "current", title, author } = options;
  return {
    id: PROPOSAL,
    // DG-552: a new design is sent to its section's folder; it has no document there yet.
    targetDocumentId: options.added ? null : CORPORATE.id,
    targetFolderId: options.added ? FOLDERS.stories : null,
    targetFolderPath: options.added ? ["Design", "Story designs"] : null,
    createdDocumentId: null,
    submittedTitle: title ?? "Corporate",
    kind: options.added ? "story-template" : "theme",
    author: author ?? PEOPLE.dana,
    submittedRevisionId: id(0x711),
    expectedPublicationId: options.added ? null : CORPORATE.publicationId,
    status,
    baseStatus: base,
    summary: "A warmer accent for the corporate theme.",
    createdAt: "2026-11-09T08:00:00.000Z",
    decisionActor: status === "submitted" ? null : PEOPLE.erin,
    decisionAt: status === "submitted" ? null : "2026-11-09T09:00:00.000Z",
    decisionComment: status === "submitted" ? null : "Looks right.",
    displayMetadataStatus: "recorded",
  };
}

function reviewBody(role, options) {
  const allowed = { allowed: true, reason: "allowed" };
  return valid("Review", {
    proposal: reviewProposal(role, options),
    submitted: snapshot(
      id(0x711),
      options?.added ? STORY_DESIGN.text : proposedText,
    ),
    base: options?.added
      ? null
      : snapshot(CORPORATE.revisionId, CORPORATE.text),
    comparison: {
      baseSnapshotId: options?.added
        ? null
        : `snapshot:${CORPORATE.revisionId.replaceAll("-", "")}`,
      targetSnapshotId: `snapshot:${id(0x711).replaceAll("-", "")}`,
      exactYamlDiff: "-version: 1.0.0\n+version: 1.1.0\n",
      changes: [{ kind: "metadata", path: "$.version", change: "changed" }],
      semanticStatus: "available",
    },
    access: access(
      options?.noApprove
        ? {
            "publication.approve": { allowed: false, reason: "forbidden" },
            "proposal.decide": { allowed: false, reason: "forbidden" },
          }
        : options?.base === "stale"
          ? {
              // The server refuses to approve a moved base: policy.mjs, "stale-base".
              "publication.approve": { allowed: false, reason: "stale-base" },
              "proposal.decide": allowed,
            }
          : { "publication.approve": allowed, "proposal.decide": allowed },
    ),
  });
}

// ── The server, answered by interception ──────────────────────────────────────────────────

/**
 * Answers `/api/` as the hosted server would. Options: `role`; `impact` (a report variant, or
 * `hold`, `restricted`, `unreadable`, `capacity`, `failed`); `review` (the review's options);
 * `versions` (`hold`, `failed`, or the two published versions); `drafts` (`refused`, or created);
 * `approve` (`refused`, `conflict`, or `published`); `proposals` (`failed`, `empty`, `many`).
 */
async function serve(page, options) {
  const {
    role,
    impact = "ready",
    preview = "ready",
    viewer,
    review = {},
    versions = "ok",
    drafts = "ok",
    approve = "ok",
    proposals = "one",
    title,
    audience = false,
    reached = "two",
  } = options;
  const state = {
    unexpected: [],
    decided: false,
    impact,
    preview,
    versions,
    proposals,
    posted: { drafts: [], approvals: [] },
    impactReads: 0,
    previewReads: 0,
    release: null,
    releaseVersions: null,
  };
  const held = new Promise((resolve) => (state.release = resolve));
  const heldVersions = new Promise(
    (resolve) => (state.releaseVersions = resolve),
  );
  const json = (route, status, body, etag = '"1"') =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { "cache-control": "no-store", etag },
      body: JSON.stringify(body),
    });
  const refusal = (code, error) => ({ code, error, requestId: "test" });
  const proposalRow = (n, name) =>
    valid("ReviewProposal", {
      ...reviewProposal(role, { ...review, title: name }),
      id: n === 0 ? PROPOSAL : id(0x700 + n),
    });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith("/api/avatars/"))
      return route.fulfill({ status: 404, body: "" });
    if (method === "GET" && path === "/api/auth/csrf")
      return json(route, 200, valid("CsrfToken", { token: "c".repeat(43) }));
    if (method === "GET" && path === "/api/v1/design-area")
      return json(route, 200, designArea(role));
    if (method === "GET" && path.startsWith("/api/v1/design-systems")) {
      const fixtures = await server.ssrLoadModule(
        "/src/design/design-system-fixtures.ts",
      );
      const id = decodeURIComponent(path.split("/")[4] ?? "");
      // DG-619: the sidebar reads the list by name only.
      if (!id)
        return json(
          route,
          200,
          url.searchParams.get("view") === "names"
            ? fixtures.FIXTURE_DESIGN_SYSTEM_NAMES
            : fixtures.FIXTURE_DESIGN_SYSTEMS,
        );
      const found = fixtures.fixtureDesignSystem(id);
      // DG-625: the page draws from the answer without counts, then reads the whole one.
      const plain = url.searchParams.get("view") === "without-usage";
      return found
        ? json(route, 200, plain ? withoutUsage(found) : found)
        : json(route, 404, refusal("not-found", "Not found."));
    }
    if (method === "GET" && path === "/api/v1/library") {
      const folderId = url.searchParams.get("folderId");
      const items = DESIGNS.filter((d) => FOLDERS[d.section] === folderId).map(
        item,
      );
      return json(
        route,
        200,
        valid("PublishedDocumentPage", { items, nextCursor: null }),
      );
    }
    const publishedPath = path.match(
      /^\/api\/v1\/documents\/([0-9a-f-]{36})\/published$/,
    );
    if (method === "GET" && publishedPath) {
      const design = DESIGNS.find((d) => d.id === publishedPath[1]);
      return design
        ? json(route, 200, published(design))
        : json(route, 404, refusal("not-found", "Not found."));
    }
    if (method === "GET" && path === "/api/v1/proposals") {
      if (state.proposals === "failed")
        return json(route, 503, refusal("unavailable", "Unavailable."));
      const reviewable = url.searchParams.get("view") === "reviewable";
      const items =
        state.proposals === "empty" || !reviewable || state.decided
          ? []
          : state.proposals === "long"
            ? [proposalRow(0, `Corporate ${LONG}`)]
            : [proposalRow(0, title ?? "Corporate")];
      return json(
        route,
        200,
        valid("ReviewProposalPage", { items, nextCursor: null }),
      );
    }
    if (method === "GET" && path === "/api/v1/folder-publications")
      return json(route, 200, { items: [] });
    if (method === "GET" && path === `/api/v1/proposals/${PROPOSAL}/review`)
      return json(
        route,
        200,
        reviewBody(role, {
          ...review,
          title: title ?? review.title,
          ...(state.decided ? { status: state.decided } : {}),
        }),
        '"proposal-1"',
      );
    if (
      method === "GET" &&
      path === `/api/v1/proposals/${PROPOSAL}/design-impact`
    ) {
      state.impactReads += 1;
      const now = state.impact;
      if (now === "hold") {
        await held;
        return json(route, 200, impactBody("ready", PROPOSAL, viewer));
      }
      if (now === "restricted")
        return json(route, 404, refusal("not-found", "Not found."));
      if (now === "unreadable")
        return json(route, 422, refusal("no-manifest", "No manifest."));
      if (now === "capacity")
        return json(route, 503, refusal("capacity-exceeded", "Too much."));
      if (now === "failed")
        return json(route, 500, refusal("internal", "Something failed."));
      // `publication.approve` also refuses a design owner while the base has moved.
      return json(
        route,
        200,
        impactBody(
          now,
          PROPOSAL,
          review.base === "stale"
            ? { ...(viewer ?? THEME_VIEWER), mayApprove: false }
            : viewer,
        ),
      );
    }
    if (
      method === "GET" &&
      path === `/api/v1/proposals/${PROPOSAL}/design-preview`
    ) {
      state.previewReads += 1;
      const now = state.preview;
      if (now === "restricted")
        return json(route, 404, refusal("not-found", "Not found."));
      if (now === "decided")
        return json(route, 409, refusal("conflict", "Already decided."));
      if (now === "unreadable")
        return json(route, 422, refusal("no-manifest", "No manifest."));
      if (now === "capacity")
        return json(route, 503, refusal("capacity-exceeded", "Too much."));
      if (now === "failed")
        return json(route, 500, refusal("internal", "Something failed."));
      return json(route, 200, previewBody(now, PROPOSAL));
    }
    // A sample's stored text: a published one by its publication, the other by its revision.
    const sampleDocument = [...PREVIEW_TEXTS.keys()].find((documentId) => {
      const n = documentId.slice(-2);
      return (
        path === `/api/v1/publications/${id(Number(`0xd${n}`))}/snapshot` ||
        path ===
          `/api/v1/documents/${documentId}/revisions/${id(Number(`0xe${n}`))}`
      );
    });
    if (method === "GET" && sampleDocument) {
      const text = PREVIEW_TEXTS.get(sampleDocument);
      const n = sampleDocument.slice(-2);
      const revisionId = id(Number(`0xe${n}`));
      if (text === null)
        return json(route, 404, refusal("not-found", "Not found."));
      if (path.includes("/revisions/"))
        return json(
          route,
          200,
          valid(
            "Revision",
            revision({
              id: revisionId,
              documentId: sampleDocument,
              yaml: text,
            }),
          ),
        );
      return json(
        route,
        200,
        valid("PublicationSnapshot", {
          publication: {
            ...publicPublication(CORPORATE, 1, id(Number(`0xd${n}`))),
            documentId: sampleDocument,
            revisionId,
          },
          snapshot: snapshot(revisionId, text),
          access: access(),
        }),
      );
    }
    if (
      method === "POST" &&
      path === `/api/v1/proposals/${PROPOSAL}/decision`
    ) {
      state.decided = DECIDED_STATUS[request.postDataJSON().decision];
      return json(
        route,
        200,
        valid(
          "ReviewProposal",
          reviewProposal(role, { status: state.decided }),
        ),
        '"proposal-2"',
      );
    }
    if (method === "POST" && path === `/api/v1/proposals/${PROPOSAL}/approve`) {
      state.posted.approvals.push({
        ifMatch: request.headers()["if-match"],
        idempotency: request.headers()["idempotency-key"],
      });
      if (approve === "refused")
        return json(route, 403, refusal("forbidden", "Forbidden."));
      if (approve === "refused-long")
        return json(route, 409, refusal("conflict", LONG_REFUSAL));
      if (approve === "conflict")
        return json(route, 409, refusal("stale-base", "Stale."));
      if (approve === "changed")
        return json(
          route,
          412,
          refusal("precondition-failed", "It changed meanwhile."),
        );
      state.decided = "approved";
      return json(
        route,
        201,
        valid("PublicPublication", {
          ...publicPublication(CORPORATE, 3, id(0x720)),
          // Only a major answers this, as `designMigrationReport` on the server.
          ...(String(state.impact).startsWith("major")
            ? {
                designMigrationReport: {
                  kind: "theme",
                  name: CORPORATE.name,
                  previousVersion: "1.0.0",
                  complete: true,
                  listStopped: false,
                  pinned: reached === "two" ? 3 : 0,
                  ...publishedReach(reached),
                },
              }
            : {}),
        }),
      );
    }
    const commentsPath = path.match(
      /^\/api\/v1\/documents\/[0-9a-f-]{36}\/comments$/,
    );
    if (method === "GET" && commentsPath)
      return json(
        route,
        200,
        valid("CommentThreadList", {
          threads: [],
          truncated: false,
          people: [],
        }),
      );
    if (
      method === "GET" &&
      /^\/api\/v1\/publications\/[0-9a-f-]{36}$/.test(path)
    )
      return audience
        ? json(
            route,
            200,
            valid("PublicPublication", publicPublication(CORPORATE, 2)),
          )
        : json(route, 404, refusal("not-found", "Not found."));
    if (method === "GET" && /\/views$/.test(path))
      return audience
        ? json(route, 200, {
            documentId: CORPORATE.id,
            window: "30d",
            total: 0,
            uniqueViewers: 0,
            byChannel: { user: 0, mcp: 0 },
            lastViewedAt: null,
            bySource: [],
            byPublication: [],
          })
        : json(route, 404, refusal("not-found", "Not found."));
    const versionsPath = path.match(
      /^\/api\/v1\/documents\/([0-9a-f-]{36})\/publications$/,
    );
    if (method === "GET" && versionsPath) {
      if (state.versions === "hold") await heldVersions;
      if (state.versions === "failed")
        return json(route, 503, refusal("unavailable", "Unavailable."));
      const design = DESIGNS.find((d) => d.id === versionsPath[1]);
      return json(
        route,
        200,
        valid("PublicPublicationPage", {
          items: [
            publicPublication(design, 2),
            publicPublication(design, 1, design.earlierPublicationId),
          ],
          nextCursor: null,
        }),
      );
    }
    const snapshotPath = path.match(
      /^\/api\/v1\/publications\/([0-9a-f-]{36})\/snapshot$/,
    );
    if (method === "GET" && snapshotPath) {
      const design = DESIGNS.find(
        (d) =>
          d.publicationId === snapshotPath[1] ||
          d.earlierPublicationId === snapshotPath[1],
      );
      if (!design) return json(route, 404, refusal("not-found", "Not found."));
      const earlier = design.earlierPublicationId === snapshotPath[1];
      const text = earlier
        ? design.text.replace(/^version: .*$/m, "version: 0.9.0")
        : design.text;
      return json(
        route,
        200,
        valid("PublicationSnapshot", {
          publication: publicPublication(
            design,
            earlier ? 1 : 2,
            snapshotPath[1],
          ),
          snapshot: snapshot(design.revisionId, text),
          access: access(),
        }),
      );
    }
    if (method === "POST" && path === "/api/v1/design-drafts") {
      const body = JSON.parse(request.postData() ?? "{}");
      valid("CreateDesignDraft", body);
      state.posted.drafts.push(body);
      if (drafts === "refused")
        return json(route, 404, refusal("not-found", "Not found."));
      const design = DESIGNS.find(
        (d) =>
          d.publicationId === body.sourcePublicationId ||
          d.earlierPublicationId === body.sourcePublicationId,
      );
      return json(
        route,
        201,
        valid("DesignDraft", {
          id: NEW_DRAFT,
          documentId: NEW_DRAFT,
          authorId: ROLES[role].subject.id,
          lineage: {
            sourceDocumentId: design.id,
            sourcePublicationId: body.sourcePublicationId,
            sourceRevisionId: design.revisionId,
          },
          kind: KINDS[design.section],
          basePublicationId: design.publicationId,
          sourceVersion: design.version,
          currentVersion: design.version,
          packageDraftId: null,
        }),
      );
    }
    if (method === "GET" && path === "/api/v1/theme-artwork")
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        headers: { "cache-control": "no-store" },
        body: ARTWORK_SVG,
      });
    state.unexpected.push(`${method} ${path}`);
    return json(route, 404, refusal("not-found", "Not found."));
  });
  return state;
}

// ── Browser ───────────────────────────────────────────────────────────────────────────────

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/design-area/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/design-area/index.html`;
const browser = await chromium.launch();
let failed = false;

async function check(name, fn) {
  if (only && !only.test(name)) return;
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}`);
    for (const context of browser.contexts()) {
      if (process.env.ATLAS_DESIGN_REVIEW_DEBUG)
        for (const page of context.pages())
          await page.screenshot({
            path: `${process.env.ATLAS_DESIGN_REVIEW_DEBUG}/${name.replace(/\W+/g, "-")}.png`,
          });
      await context.close();
    }
    console.log(
      `  ${String(error?.stack ?? error)
        .split("\n")
        .slice(0, 6)
        .join("\n  ")}`,
    );
  }
}

const IGNORED = [
  /\/api\/avatars\//,
  // The refusals the scenarios answer on purpose.
  /Failed to load resource: the server responded with a status of (403|404|409|422|500|503)/,
];
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 820 };
const LAPTOP = { width: 1024, height: 768 };
const TABLET = { width: 768, height: 1024 };

async function open({
  role = "admin",
  hash = "#m/design",
  theme = "light",
  viewport = DESKTOP,
  reducedMotion = "no-preference",
  ...options
} = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (IGNORED.some((pattern) => pattern.test(text))) return;
    errors.push(text);
  });
  const api = await serve(page, { role, ...options });
  await page.goto(
    `${harness}?theme=${theme}&subject=${ROLES[role].subject.id}&name=${encodeURIComponent(ROLES[role].subject.displayName)}${hash}`,
    { timeout: 120_000 },
  );
  await page.waitForSelector("html[data-harness=ready]");
  await page
    .locator("[data-design-hosted][data-design-ready]")
    .waitFor({ timeout: 15_000 });
  // A system page is ready when its own read has settled, not when the area's has.
  await page
    .locator(
      '[data-design-hosted] [data-surface="system"]:not([data-system-ready])',
    )
    .waitFor({ state: "detached", timeout: 15_000 });
  return {
    page,
    api,
    errors,
    finish: async () => {
      assert.deepEqual(errors, [], "no page or console error");
      assert.deepEqual(api.unexpected, [], "no request the server lacks");
      await context.close();
    },
  };
}

async function shot(page, name) {
  if (!shots) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

/**
 * Nothing scrolls sideways: not the document, and not a pane inside it. The app's panes each scroll
 * on their own, so what overflows one never shows in the document's width. A tab row is the one
 * thing meant to scroll sideways.
 */
async function noSideways(page, where) {
  const over = await page.evaluate(() => {
    const found = [];
    const whole = document.documentElement;
    if (whole.scrollWidth > window.innerWidth + 1)
      found.push(`document ${whole.scrollWidth} > ${window.innerWidth}`);
    for (const node of document.querySelectorAll("body *")) {
      if (!/auto|scroll/.test(getComputedStyle(node).overflowX)) continue;
      if (
        node.closest("[role=tablist]") ||
        node.querySelector(":scope > [role=tablist]")
      )
        continue;
      if (node.scrollWidth > node.clientWidth + 1)
        found.push(
          `${node.dataset.slot ?? node.dataset.surface ?? node.tagName} ${node.scrollWidth} > ${node.clientWidth}`,
        );
    }
    return found;
  });
  assert.deepEqual(over, [], where);
}

/** A text box's whole text, once it says this; the wait is for the read behind it. */
async function saysExactly(locator, text) {
  const deadline = Date.now() + 8_000;
  let said = null;
  while (Date.now() < deadline) {
    said =
      (
        await locator
          .first()
          .textContent()
          .catch(() => null)
      )?.trim() ?? null;
    if (said === text) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(said, text);
}

/** Nothing inside the modal runs past its own column at this width. */
async function nothingOverflows(page, where) {
  const over = await page.evaluate(() => {
    const dialog = document.querySelector("[role=dialog]");
    if (!dialog) return ["no dialog"];
    const limit = dialog.getBoundingClientRect().right + 1;
    const found = [];
    for (const node of dialog.querySelectorAll(
      "[data-slot^=design-impact], [data-slot^=design-preview], [data-slot=reviews-approve-waiting], button, a",
    )) {
      const box = node.getBoundingClientRect();
      if (box.width > 0 && box.right > limit)
        found.push(`${node.dataset.slot ?? node.tagName} ${box.right}`);
    }
    return found;
  });
  assert.deepEqual(over, [], where);
}

/** Presses Tab until `target` holds focus: a person's keyboard reach, not a script's. */
async function tabTo(page, target, limit = 80) {
  const handle = await target.elementHandle();
  for (let i = 0; i < limit; i += 1) {
    if (await handle.evaluate((node) => node === document.activeElement)) {
      await page.waitForTimeout(250); // the ring's own transition
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${await target.innerText()}`);
}

const reviewRow = (page) =>
  page.locator(`[data-review-proposal="${PROPOSAL}"]`);
const reportTab = (page) => page.locator('[data-slot="design-impact-tab"]');
/**
 * DG-603: a waiting row is one Review button holding two lines (the subject, then its person);
 * Review never drops out of the row, and the person never leaves it.
 */
async function reviewBesidePerson(page, label) {
  const person = await page
    .locator('[data-list="proposals"] li')
    .first()
    .getByText("Dana Owner")
    .boundingBox();
  const review = await reviewRow(page).boundingBox();
  assert.ok(
    person.y >= review.y - 1 &&
      person.y + person.height <= review.y + review.height + 1 &&
      person.x >= review.x - 1 &&
      person.x + person.width <= review.x + review.width + 1,
    `${label}: Review sits at ${review.y} (${review.height} high), its person at ${person.y}`,
  );
}
/** The Approve action opens a confirmation; this goes through both. */
async function approveAndConfirm(page) {
  await approveSubmit(page).click();
  await page.getByRole("button", { name: /^Publish version/ }).click();
}

const approveSubmit = (page) =>
  page.getByRole("dialog").getByRole("button", { name: /^Approve/ });

async function openReview(page) {
  await reviewRow(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await reportTab(page).waitFor();
  // Let the dialog finish scaling in. A click on a moving target makes Playwright retry, and its
  // retry scrolls the target to the pane's top: no person's click does that, but it clips the
  // entry's title in every shot taken after it.
  await dialog.evaluate((node) =>
    Promise.all(
      node.getAnimations({ subtree: true }).map((each) => each.finished),
    ),
  );
}

async function openReport(page) {
  await openReview(page);
  await reportTab(page).click();
}

const previewTab = (page) => page.locator('[data-slot="design-preview-tab"]');

/** DG-552: the Preview tab, its samples brought near the viewport so each one draws. */
async function openPreview(page) {
  await reviewRow(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await previewTab(page).waitFor();
  await dialog.evaluate((node) =>
    Promise.all(
      node.getAnimations({ subtree: true }).map((each) => each.finished),
    ),
  );
  await previewTab(page).click();
}
const previewDesign = (page, kind) =>
  page.locator(`[data-slot="design-preview-design"][data-kind="${kind}"]`);
const previewSampleAt = (page, n) =>
  page.locator(
    `[data-slot="design-preview-sample"][data-document="${id(0xc00 + n)}"]`,
  );
/** Scrolls to each sample that loads and waits until its own renderer has drawn it. */
async function drawEverySample(page) {
  for (const [n, drawn] of [
    [1, '[data-slot="studio-card-picture"]'],
    [2, '[data-slot="design-preview-slide"]'],
    [3, '[data-slot="design-preview-slide"]'],
    [5, '[data-slot="design-preview-page"]'],
  ]) {
    const sample = previewSampleAt(page, n);
    await sample.scrollIntoViewIfNeeded();
    await sample
      .locator(drawn)
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
  }
}

/** A report's state, its picture in the wanted schemes and sizes. */
async function shotEverywhere(name, options, reach) {
  if (!shots || (only && !only.test(name))) return;
  for (const theme of ["light", "dark"])
    for (const [label, viewport] of [
      ["1280", DESKTOP],
      ["1024", LAPTOP],
      ["390", PHONE],
    ]) {
      const run = await open({ ...options, theme, viewport });
      await reach(run.page);
      await shot(run.page, `${name}-${theme}-${label}`);
      run.api.release();
      await run.finish();
    }
}

// ── New draft ─────────────────────────────────────────────────────────────────────────────

const SECTION_CRUMBS = {
  themes: "Colours",
  artwork: "Artwork",
  stories: "Slides",
  documents: "Documents",
};
const sectionShown = async (page, section) => {
  await page.waitForFunction(
    (label) =>
      document.querySelector("[data-system-navigation] [aria-current=page]")
        ?.textContent === label,
    SECTION_CRUMBS[section],
  );
  await page
    .locator(
      '[data-design-hosted] [data-surface="system"]:not([data-system-ready])',
    )
    .waitFor({ state: "detached", timeout: 15_000 });
  await page.waitForTimeout(100);
};

// The area's content column, a focusable `div` beside the rail (it was a `<main>` before DG-328).
const AREA_CONTENT = '[data-design-area] > div > div[tabindex="-1"]';
const newDraft = (page) =>
  page.locator(AREA_CONTENT).getByRole("button", { name: "New draft" });

await check("a reader sees New draft nowhere", async () => {
  const run = await open({ role: "reader" });
  for (const section of ["themes", "artwork", "stories", "documents"]) {
    await run.page.evaluate(
      (hash) => (location.hash = hash),
      listHash(section),
    );
    await sectionShown(run.page, section);
    assert.equal(await newDraft(run.page).count(), 0, section);
  }
  await run.finish();
});

await check("a section owner sees New draft only in that section", async () => {
  const run = await open({ role: "owner" });
  for (const [section, count] of [
    ["themes", 0],
    ["artwork", 0],
    ["stories", 0],
    ["documents", 1],
  ]) {
    await run.page.evaluate(
      (hash) => (location.hash = hash),
      listHash(section),
    );
    await sectionShown(run.page, section);
    assert.equal(await newDraft(run.page).count(), count, section);
  }
  await run.finish();
});

await check("the administrator sees New draft in every section", async () => {
  const run = await open({ role: "admin" });
  for (const section of ["themes", "stories", "documents"]) {
    await run.page.evaluate(
      (hash) => (location.hash = hash),
      listHash(section),
    );
    await sectionShown(run.page, section);
    await newDraft(run.page).first().waitFor();
  }
  // Artwork has no versions to start from: its pieces are added with a theme.
  await run.page.evaluate(
    (hash) => (location.hash = hash),
    listHash("artwork"),
  );
  await sectionShown(run.page, "artwork");
  assert.equal(await newDraft(run.page).count(), 0, "artwork");
  await run.finish();
});

await check("a phone does not offer New draft", async () => {
  const run = await open({
    role: "admin",
    hash: listHash("themes"),
    viewport: PHONE,
  });
  await run.page.waitForTimeout(200);
  assert.equal(await newDraft(run.page).count(), 0);
  await run.finish();
});

await check("New draft by keyboard: starts, lands on the draft", async () => {
  const run = await open({ role: "owner", hash: listHash("documents") });
  const { page } = run;
  await tabTo(page, newDraft(page).first());
  const onNew = await focusRing(page);
  assert.ok(
    onNew.visible && onNew.contrast >= 3,
    `New draft ${onNew.contrast}`,
  );
  await page.keyboard.press("Enter");
  const dialog = page.locator('[data-dialog="new-draft"]');
  await dialog.waitFor();
  await dialog.locator('[data-slot="new-draft-start"]').waitFor();
  await shot(page, "new-draft-filled-light-1280");
  // Escape cancels and gives focus back to the control that opened it.
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(
    () => document.activeElement?.textContent === "New draft",
  );
  assert.equal(run.api.posted.drafts.length, 0, "Escape posted nothing");
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  const start = dialog.locator('[data-slot="new-draft-start"]');
  await page.waitForFunction(
    () =>
      !document
        .querySelector('[data-slot="new-draft-start"]')
        ?.hasAttribute("disabled"),
  );
  await tabTo(page, start);
  const ring = await focusRing(page);
  assert.ok(ring.visible && ring.contrast >= 3, `ring ${ring.contrast}`);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash.startsWith("#m/doc"));
  assert.equal(run.api.posted.drafts.length, 1);
  await run.finish();
});

await check("New draft: the versions' loading and failed states", async () => {
  const run = await open({
    role: "admin",
    hash: listHash("themes"),
    versions: "hold",
  });
  const { page, api } = run;
  await newDraft(page).first().click();
  const skeleton = page.locator('[data-slot="new-draft-versions-loading"]');
  await skeleton.waitFor();
  // The layout's height: the dialog is still scaling in as it opens.
  const skeletonHeight = await skeleton.evaluate((node) => node.offsetHeight);
  await shot(page, "new-draft-loading-light-1280");
  api.versions = "failed";
  api.releaseVersions();
  const failedNote = page.locator('[data-slot="new-draft-versions-failed"]');
  await failedNote.waitFor();
  await shot(page, "new-draft-failed-light-1280");
  assert.ok(
    await page.locator('[data-slot="new-draft-start"]').isDisabled(),
    "nothing to start from yet",
  );
  api.versions = "ok";
  await failedNote.getByRole("button").click();
  const version = page.locator('[data-slot="new-draft-version"]');
  await version.waitFor();
  // The picker takes the skeleton's place at the skeleton's height: the dialog does not jump.
  assert.equal(
    await version.evaluate((node) => node.offsetHeight),
    skeletonHeight,
  );
  await run.finish();
});

await check("New draft: an earlier version says what that means", async () => {
  const run = await open({ role: "admin", hash: listHash("themes") });
  const { page, api } = run;
  await newDraft(page).first().click();
  const version = page.locator('[data-slot="new-draft-version"]');
  await version.waitFor();
  await version.click();
  await page.getByRole("option").nth(1).click();
  await page.locator('[data-slot="new-draft-earlier"]').waitFor();
  await shot(page, "new-draft-earlier-light-1280");
  await page.locator('[data-slot="new-draft-start"]').click();
  await page.waitForFunction(() => location.hash.startsWith("#m/doc"));
  const design = DESIGNS.find(
    (d) => d.earlierPublicationId === api.posted.drafts[0].sourcePublicationId,
  );
  assert.ok(design, "the earlier version was the source");
  await run.finish();
});

await check(
  "New draft: a refused start reads plainly, stays open",
  async () => {
    const run = await open({
      role: "admin",
      hash: listHash("themes"),
      drafts: "refused",
    });
    const { page } = run;
    await newDraft(page).first().click();
    await page.locator('[data-slot="new-draft-version"]').waitFor();
    await page.locator('[data-slot="new-draft-start"]').click();
    const refused = page.locator('[data-slot="new-draft-refused"]');
    await refused.waitFor();
    assert.match(await refused.innerText(), /Nothing was created/);
    await shot(page, "new-draft-refused-light-1280");
    await run.finish();
  },
);

// ── Waiting for review ───────────────────────────────────────────────────────────────────

await check("Waiting for review: filled, empty and failed", async () => {
  const filled = await open({ role: "admin" });
  await reviewRow(filled.page).waitFor();
  await shot(filled.page, "overview-waiting-filled-light-1280");
  await filled.finish();
  const dark = await open({ role: "admin", theme: "dark" });
  await reviewRow(dark.page).waitFor();
  await shot(dark.page, "overview-waiting-filled-dark-1280");
  await dark.finish();
  const empty = await open({ role: "admin", proposals: "empty" });
  await empty.page.getByText("Nothing waits for review.").waitFor();
  await shot(empty.page, "overview-waiting-empty-light-1280");
  await empty.finish();
  const failing = await open({ role: "admin", proposals: "failed" });
  const retry = failing.page.getByRole("button", { name: /Retry|Try again/ });
  await retry.waitFor();
  await shot(failing.page, "overview-waiting-failed-light-1280");
  failing.api.proposals = "one";
  await retry.click();
  await reviewRow(failing.page).waitFor();
  await failing.finish();
});

await check(
  "Waiting for review: a long name truncates at every width",
  async () => {
    for (const [label, viewport] of [
      ["390", PHONE],
      ["768", TABLET],
      ["1024", LAPTOP],
      ["1280", DESKTOP],
    ]) {
      const run = await open({ role: "admin", proposals: "long", viewport });
      const { page } = run;
      await reviewRow(page).waitFor();
      await noSideways(page, `waiting ${label}`);
      // The name is cut inside its row, with the row's way in and the panel beside it still shown.
      const name = page.locator('[data-list="proposals"] .truncate').first();
      const cut = await name.evaluate((node) => ({
        whole: node.scrollWidth,
        shown: node.clientWidth,
      }));
      assert.ok(
        cut.whole > cut.shown,
        `${label}: the long name is cut (${cut.whole} > ${cut.shown})`,
      );
      for (const [what, target] of [
        ["the name", name],
        ["Review", reviewRow(page)],
        // DG-603: the panel's heading stands alone now; the old sentence under it is gone.
        [
          "the panel's heading",
          page.getByRole("heading", { name: "Waiting for review" }),
        ],
        ["an owner's role", page.getByText("Whole area")],
      ]) {
        await target.scrollIntoViewIfNeeded();
        const box = await target.boundingBox();
        assert.ok(
          box.x >= 0 && box.x + box.width <= viewport.width,
          `${label}: ${what} runs to ${box.x + box.width} of ${viewport.width}`,
        );
      }
      await name.scrollIntoViewIfNeeded();
      await reviewBesidePerson(page, label);
      await shot(page, `overview-waiting-long-light-${label}`);
      await run.finish();
    }
  },
);

// ── The Approve gate ─────────────────────────────────────────────────────────────────────

await check("Approve waits for the report: loaded, then opened", async () => {
  const run = await open({ role: "admin", impact: "hold" });
  const { page, api } = run;
  await openReview(page);
  const decision = page.getByRole("radio", { name: /approve/i });
  await decision.click();
  const waiting = page.locator('[data-slot="reviews-approve-waiting"]');
  await waiting.waitFor();
  assert.match(await waiting.innerText(), /loading|working|report/i);
  assert.ok(await approveSubmit(page).isDisabled(), "disabled while loading");
  await shot(page, "gate-loading-light-1280");
  await reportTab(page).click();
  await page.locator('[data-slot="design-impact-loading"]').waitFor();
  await shot(page, "report-loading-light-1280");
  await page.getByRole("tab", { name: "What changed" }).click();
  api.release();
  await page.locator('[data-slot="reviews-open-report"]').waitFor();
  assert.ok(
    await approveSubmit(page).isDisabled(),
    "loaded but not opened: still disabled",
  );
  await shot(page, "gate-unopened-light-1280");
  await page.locator('[data-slot="reviews-open-report"]').click();
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute("data-slot"),
    ),
    "design-impact-tab",
    "the button hands focus to the tab",
  );
  await approveSubmit(page).waitFor();
  assert.ok(await approveSubmit(page).isEnabled(), "enabled once opened");
  await shot(page, "gate-open-light-1280");
  await run.finish();
});

for (const [state, slot, retryable, unopened, opened] of [
  [
    "capacity",
    "design-impact-capacity",
    true,
    "Approve needs the impact report, which cannot be worked out right now. Open it to see why.",
    "Approve waits for the impact report. Try it again in a few minutes.",
  ],
  [
    "failed",
    "design-impact-failed",
    true,
    "Approve needs the impact report, which did not load. Open it to see why.",
    "Approve waits for the impact report.",
  ],
  [
    "unreadable",
    "design-impact-unreadable",
    false,
    "Approve needs the impact report, which cannot be worked out for this draft. Open it to see why.",
    "Approve waits until the author fixes this draft.",
  ],
  [
    "restricted",
    "design-impact-restricted",
    false,
    "Approve needs the impact report, which you cannot see. Open it to see why.",
    "You cannot approve without this report.",
  ],
]) {
  await check(
    `a ${state} report's aside fits where the reader is`,
    async () => {
      const run = await open({ role: "admin", impact: state });
      const { page } = run;
      await openReview(page);
      const aside = page.locator('[data-slot="reviews-approve-waiting"]');
      const openIt = page.locator('[data-slot="reviews-open-report"]');
      await saysExactly(aside, unopened);
      await openIt.waitFor();
      // With the tab open, nothing tells a person to open it.
      await reportTab(page).click();
      await page.locator(`[data-slot="${slot}"]`).waitFor();
      await saysExactly(aside, opened);
      assert.equal(await openIt.count(), 0, "no Open impact report on its tab");
      // Back on What changed the report is one step away again, and it still has not loaded.
      await page.getByRole("tab", { name: "What changed" }).click();
      await saysExactly(aside, unopened);
      await openIt.waitFor();
      await openIt.click();
      await page.locator(`[data-slot="${slot}"]`).waitFor();
      await saysExactly(aside, opened);
      await run.finish();
    },
  );
  await shotEverywhere(
    `gate-${state}-unopened`,
    { role: "admin", impact: state },
    async (page) => {
      await openReview(page);
      await page.locator('[data-slot="reviews-open-report"]').waitFor();
    },
  );
  await check(`a ${state} report keeps Approve disabled`, async () => {
    const run = await open({ role: "admin", impact: state });
    const { page, api } = run;
    await openReport(page);
    await page.locator(`[data-slot="${slot}"]`).waitFor();
    if (state !== "restricted") {
      const decision = page.getByRole("radio", { name: /approve/i });
      await decision.click();
      assert.ok(await approveSubmit(page).isDisabled(), "still disabled");
    }
    await shot(page, `report-${state}-light-1280`);
    if (retryable) {
      api.impact = "ready";
      await page.locator(`[data-slot="${slot}"]`).getByRole("button").click();
      await page.locator('[data-slot="design-impact-report"]').waitFor();
    }
    await run.finish();
  });
  await shotEverywhere(
    `report-${state}`,
    { role: "admin", impact: state },
    async (page) => {
      await openReport(page);
      await page.locator(`[data-slot="${slot}"]`).waitFor();
    },
  );
}

// ── DG-552: the Preview tab ───────────────────────────────────────────────────────────────

await check(
  "preview: every design and the reader's own work, light and dark",
  async () => {
    const run = await open({ role: "admin" });
    const { page, api } = run;
    await openReview(page);
    assert.equal(api.previewReads, 0, "nothing is drawn until it is opened");
    await previewTab(page).click();
    await page.locator('[data-slot="design-preview"]').waitFor();
    assert.deepEqual(
      await page
        .locator('[data-slot="design-preview-design"]')
        .evaluateAll((nodes) => nodes.map((node) => node.dataset.kind)),
      ["theme", "story-template", "document-design"],
    );
    for (const scheme of ["light", "dark"]) {
      if (scheme === "dark")
        await page
          .locator('[data-slot="design-preview"]')
          .getByRole("radio", { name: "Dark" })
          .click();
      await page
        .locator(`[data-slot="design-preview"][data-scheme="${scheme}"]`)
        .waitFor();
      const theme = previewDesign(page, "theme");
      await theme.scrollIntoViewIfNeeded();
      // The proposed accent, never the published one's or the app's own.
      await page.waitForFunction(
        ([kind, accent]) =>
          [
            ...document.querySelectorAll(
              `[data-slot="design-preview-design"][data-kind="${kind}"] [data-slot="design-preview-scheme"] *`,
            ),
          ].some((node) => {
            const style = getComputedStyle(node);
            return (
              style.backgroundColor === accent ||
              style.color === accent ||
              style.fill === accent
            );
          }),
        ["theme", "rgb(179, 38, 30)"],
      );
      await shot(page, `preview-theme-${scheme}-1280`);
      await drawEverySample(page);
      await previewSampleAt(page, 1)
        .getByRole("img", {
          name: `Order flow, ${scheme === "dark" ? "Dark" : "Light"}`,
        })
        .waitFor();
      await previewSampleAt(page, 1).scrollIntoViewIfNeeded();
      await shot(page, `preview-diagram-${scheme}-1280`);
      await previewDesign(page, "story-template").evaluate((node) =>
        node.scrollIntoView(),
      );
      await shot(page, `preview-story-design-${scheme}-1280`);
      // A story's first slides, and how many there are.
      const story = previewSampleAt(page, 2);
      await story.evaluate((node) => node.scrollIntoView());
      assert.equal(
        await story.locator('[data-slot="design-preview-slide"]').count(),
        3,
      );
      await saysExactly(
        story.locator('[data-slot="design-preview-note"]'),
        "First 3 of 4 slides",
      );
      await shot(page, `preview-stories-${scheme}-1280`);
      await previewDesign(page, "document-design").evaluate((node) =>
        node.scrollIntoView(),
      );
      await shot(page, `preview-document-design-${scheme}-1280`);
      await previewSampleAt(page, 5).evaluate((node) => node.scrollIntoView());
      await shot(page, `preview-document-${scheme}-1280`);
    }
    // What follows this version and what is only an example say so; one that does not load too.
    assert.match(
      await previewSampleAt(page, 2).innerText(),
      /Takes this version/,
    );
    assert.match(await previewSampleAt(page, 3).innerText(), /Example only/);
    await previewSampleAt(page, 4).scrollIntoViewIfNeeded();
    await saysExactly(
      previewSampleAt(page, 4).locator('[data-slot="design-preview-note"]'),
      "This one did not load.",
    );
    assert.equal(api.previewReads, 1, "a scheme is no second read");
    await noSideways(page, "preview 1280");
    await run.finish();
  },
);

await check("preview: it does not open Approve", async () => {
  const run = await open({ role: "admin" });
  const { page } = run;
  await openPreview(page);
  await page.locator('[data-slot="design-preview"]').waitFor();
  // The report is what Approve waits for; the preview stands beside it.
  await page.locator('[data-slot="reviews-approve-waiting"]').waitFor();
  await run.finish();
});

await check("preview: a new design shows, and has no report", async () => {
  const run = await open({
    role: "admin",
    preview: "added",
    review: { added: true },
  });
  const { page } = run;
  await openPreview(page);
  const design = previewDesign(page, "story-template");
  await design.waitFor();
  assert.equal(await design.getAttribute("data-change"), "added");
  assert.equal(await reportTab(page).count(), 0, "nothing can follow it yet");
  await saysExactly(
    design.locator('[data-slot="design-preview-note"]'),
    "There is no story you can open to draw this on.",
  );
  await page.getByRole("radio", { name: /approve/i }).click();
  assert.ok(await approveSubmit(page).isEnabled(), "Approve waits for nothing");
  await design.evaluate((node) => node.scrollIntoView());
  await shot(page, "preview-new-design-light-1280");
  await run.finish();
});

await check(
  "preview: refused, decided, unreadable, busy and failed",
  async () => {
    for (const [state, retryable] of [
      ["restricted", false],
      ["decided", false],
      ["unreadable", false],
      ["capacity", true],
      ["failed", true],
    ]) {
      const run = await open({ role: "admin", preview: state });
      const { page, api } = run;
      await openPreview(page);
      const panel = page.locator(`[data-slot="design-preview-${state}"]`);
      await panel.waitFor();
      assert.equal(await panel.getByRole("button").count(), retryable ? 1 : 0);
      await shot(page, `preview-${state}-light-1280`);
      if (retryable) {
        api.preview = "ready";
        await panel.getByRole("button").click();
        await page.locator('[data-slot="design-preview"]').waitFor();
      }
      await run.finish();
    }
  },
);

await check("preview: at 390 px, long names, light and dark", async () => {
  for (const theme of ["light", "dark"]) {
    const run = await open({
      role: "admin",
      preview: "long-name",
      theme,
      viewport: PHONE,
    });
    const { page } = run;
    await openPreview(page);
    await page.locator('[data-slot="design-preview"]').waitFor();
    await shot(page, `preview-long-${theme}-390`);
    await drawEverySample(page);
    await noSideways(page, `preview ${theme} 390`);
    await nothingOverflows(page, `preview ${theme} 390`);
    await previewSampleAt(page, 2).evaluate((node) => node.scrollIntoView());
    await shot(page, `preview-long-stories-${theme}-390`);
    await run.finish();
  }
});

await check("a person the server refuses sees no Approve", async () => {
  const run = await open({
    role: "reader",
    viewer: { author: false, reviewer: false, mayApprove: false },
  });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  assert.equal(await page.getByRole("radio", { name: /approve/i }).count(), 0);
  await shot(page, "report-no-approve-light-1280");
  await run.finish();
});

await check(
  "a refused Move to Trash says why, and never asks for a reload",
  async () => {
    const sentence =
      "A published version came from this document, so it stays.";
    for (const [theme, viewport, where] of [
      ["light", DESKTOP, "light-1280"],
      ["dark", DESKTOP, "dark-1280"],
      ["light", PHONE, "light-390"],
      ["dark", PHONE, "dark-390"],
    ]) {
      const run = await open({ theme, viewport });
      const { page } = run;
      const draft = id(0x7f0);
      let deletes = 0;
      await page.route(`**/api/v1/documents/${draft}`, (route) => {
        if (route.request().method() !== "DELETE") return route.fallback();
        deletes += 1;
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: sentence,
            code: "conflict",
            requestId: "request-1",
          }),
        });
      });
      await page.goto(page.url().replace("?", `?trash=${draft}&`));
      await page.waitForSelector("html[data-harness=ready]");
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: "Move to Trash" }).click();
      const toast = page.locator("[data-sonner-toast]");
      await toast.waitFor();
      const words = await toast.innerText();
      assert.equal(deletes, 1);
      assert.match(words, /It was not moved to Trash\./);
      assert.ok(words.includes(sentence), words);
      assert.doesNotMatch(words, /reload|try again/i);
      // Trying again cannot help, so the action is no longer offered; the toast says why.
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await toast.isVisible(), true, "the reason stays on screen");
      await shot(page, `trash-refused-${where}`);
      await run.finish();
    }
  },
);

await check(
  "a failed Move to Trash keeps the dialog, to try again",
  async () => {
    for (const [status, body] of [
      [500, { error: "Something failed.", code: "internal", requestId: "r-1" }],
      // The server's plain conflict gives no reason: it may pass after a reload.
      [
        409,
        {
          error: "Request conflicts with current state.",
          code: "conflict",
          requestId: "r-2",
        },
      ],
    ]) {
      const run = await open({ theme: "light", viewport: DESKTOP });
      const { page } = run;
      const draft = id(0x7f0);
      await page.route(`**/api/v1/documents/${draft}`, (route) =>
        route.request().method() === "DELETE"
          ? route.fulfill({
              status,
              contentType: "application/json",
              body: JSON.stringify(body),
            })
          : route.fallback(),
      );
      await page.goto(page.url().replace("?", `?trash=${draft}&`));
      await page.waitForSelector("html[data-harness=ready]");
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: "Move to Trash" }).click();
      await page.locator("[data-sonner-toast]").waitFor();
      assert.equal(await dialog.isVisible(), true, `${status} stays open`);
      assert.equal(
        await dialog.getByRole("button", { name: "Move to Trash" }).isEnabled(),
        true,
        "and can be tried again",
      );
      await run.finish();
    }
  },
);

await check("the design owner approves their own proposal", async () => {
  const run = await open({
    role: "owner",
    impact: "major",
    viewer: { author: true, reviewer: true, mayApprove: true },
    review: { author: PEOPLE.dana },
  });
  const { page, api } = run;
  await openReview(page);
  const hint = page.locator('[data-slot="reviews-approve-hint"]');
  await page.locator('[data-slot="reviews-open-report"]').waitFor();
  await saysExactly(
    hint,
    "You wrote this proposal. As a design owner you may approve it yourself once you have read the report.",
  );
  await reportTab(page).click();
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  await saysExactly(
    hint,
    "As a design owner you may approve your own proposal.",
  );
  assert.equal(
    await page
      .locator(`[data-managed-proposal="${PROPOSAL}"]`)
      .locator('[data-slot="person-avatar"]')
      .count(),
    1,
    "the list row shows who submitted it",
  );
  await page.getByRole("radio", { name: /approve/i }).click();
  await page.locator('[data-slot="reviews-approve-hint"]').waitFor();
  await approveAndConfirm(page);
  await page.locator('[data-slot="design-impact-published"]').waitFor();
  assert.equal(api.posted.approvals.length, 1);
  assert.equal(api.posted.approvals[0].ifMatch, '"proposal-1"');
  assert.ok(api.posted.approvals[0].idempotency, "an idempotency key");
  // The decision reaches the list beside it: the row no longer waits, and the notice stays.
  await page
    .locator(`[data-managed-proposal="${PROPOSAL}"]`)
    .waitFor({ state: "detached" });
  await page.locator('[data-slot="reviews-decided"]').waitFor();
  assert.equal(
    await page.locator('[data-slot="design-impact-published"]').count(),
    1,
    "the published notice survives the lists being read again",
  );
  await shot(page, "published-light-1280");
  await run.finish();
});

const approvedThrough = async (page, { notice = true } = {}) => {
  await openReport(page);
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  await page.getByRole("radio", { name: /approve/i }).click();
  await approveAndConfirm(page);
  if (notice)
    await page.locator('[data-slot="design-impact-published"]').waitFor();
  else await page.locator('[data-slot="reviews-decided"]').waitFor();
};
await shotEverywhere(
  "published",
  { role: "admin", impact: "major" },
  approvedThrough,
);
for (const reached of ["none", "stopped", "stopped-none", "capped"])
  await shotEverywhere(
    `published-${reached}`,
    { role: "admin", impact: "major", reached },
    approvedThrough,
  );
await shotEverywhere(
  "published-six",
  { role: "admin", impact: "major", reached: "six" },
  approvedThrough,
);
await shotEverywhere(
  "published-many",
  { role: "admin", impact: "major", reached: "many" },
  approvedThrough,
);
await shotEverywhere(
  "published-many-open",
  { role: "admin", impact: "major", reached: "many" },
  async (page) => {
    await approvedThrough(page);
    await page.locator('[data-slot="design-impact-published-all"]').click();
  },
);
await shotEverywhere(
  "published-long",
  { role: "admin", impact: "major", reached: "long" },
  approvedThrough,
);

await check("the published notice hides no row without saying so", async () => {
  const rows = (page) =>
    page.locator('[data-slot="design-impact-published-item"]');
  const six = await open({
    role: "admin",
    impact: "major",
    reached: "six",
  });
  await approvedThrough(six.page);
  // Six rows, the way the real major reads: all of them drawn, none behind a scroll.
  assert.equal(await rows(six.page).count(), 6);
  const list = six.page.getByRole("list", {
    name: "What this version reached",
  });
  const room = await list.evaluate((node) => ({
    whole: node.scrollHeight,
    shown: node.clientHeight,
  }));
  assert.ok(room.whole <= room.shown + 1, `${room.whole} > ${room.shown}`);
  await list.getByText("Review sketch").waitFor();
  assert.equal(
    await six.page.locator('[data-slot="design-impact-published-all"]').count(),
    0,
    "nothing to show past six",
  );
  await six.finish();

  const many = await open({
    role: "admin",
    impact: "major",
    reached: "many",
  });
  const { page } = many;
  await approvedThrough(page);
  assert.equal(await rows(page).count(), 6, "the first six");
  const all = page.locator('[data-slot="design-impact-published-all"]');
  await saysExactly(all, "Show all (12)");
  assert.equal(await all.getAttribute("aria-expanded"), "false");
  // By keyboard: the button stays where focus is, and says what it does next.
  await all.focus();
  await page.keyboard.press("Enter");
  assert.equal(await rows(page).count(), 12, "every row, once asked");
  await saysExactly(all, "Show fewer");
  assert.equal(await all.getAttribute("aria-expanded"), "true");
  assert.equal(
    await all.evaluate((node) => node === document.activeElement),
    true,
    "focus stays on the button",
  );
  await page.keyboard.press("Space");
  assert.equal(await rows(page).count(), 6);
  await saysExactly(all, "Show all (12)");
  await many.finish();
});

/** How a follower's row drew: its name, and whether its badges and Open stayed side by side. */
const sizedRow = (row) =>
  row.evaluate((node) => {
    const name = node.querySelector(".truncate");
    const open = node.querySelector("a").getBoundingClientRect();
    const part = [...node.querySelector("a").parentElement.children]
      .filter((each) => each.tagName !== "A")
      .map((badge) => badge.getBoundingClientRect());
    const nameBox = name.getBoundingClientRect();
    return {
      title: name.textContent,
      whole: name.scrollWidth,
      shown: name.clientWidth,
      width: node.clientWidth,
      nameBottom: nameBox.bottom,
      openTop: open.top,
      together: part.every(
        (box) => box.top < open.bottom && open.top < box.bottom,
      ),
      // The room between the last badge and Open: the row's gap, however the row wrapped.
      apart: open.left - part.at(-1).right,
      nameMiddle: (nameBox.top + nameBox.bottom) / 2,
      openMiddle: open.top + open.height / 2,
    };
  });
await check("a published row reads its name whole at every width", async () => {
  // The row's width decides, not a breakpoint: the column stays narrow on a desktop too.
  const rowsOf = (page) =>
    page.locator('[data-slot="design-impact-published-item"]');
  for (const viewport of [PHONE, LAPTOP, DESKTOP]) {
    for (const reached of ["two", "six"]) {
      const run = await open({
        role: "admin",
        impact: "major",
        reached,
        viewport,
      });
      await approvedThrough(run.page);
      const rows = rowsOf(run.page);
      for (let at = 0; at < (await rows.count()); at += 1) {
        const row = await sizedRow(rows.nth(at));
        const where = `${viewport.width} ${row.title}`;
        assert.ok(
          row.whole <= row.shown,
          `${where} reads whole: ${row.whole} > ${row.shown}`,
        );
        assert.ok(row.together, `${where}: badges and Open stay together`);
        assert.ok(row.apart <= 9, `${where}: badge beside Open, ${row.apart}`);
      }
      await noSideways(run.page, `published ${reached}`);
      await run.finish();
    }
    // A name too long for any line takes the whole row before it is cut.
    const run = await open({
      role: "admin",
      impact: "major",
      reached: "long",
      viewport,
    });
    await approvedThrough(run.page);
    const rows = rowsOf(run.page);
    for (let at = 0; at < 2; at += 1) {
      const row = await sizedRow(rows.nth(at));
      const where = `${viewport.width} long row ${at}`;
      assert.ok(
        row.shown >= row.width - 1,
        `${where} has the row: ${row.shown} of ${row.width}`,
      );
      assert.ok(row.nameBottom <= row.openTop + 1, `${where}: Open under it`);
      assert.ok(row.together, `${where}: badges and Open stay together`);
      assert.ok(row.apart <= 9, `${where}: badge beside Open, ${row.apart}`);
    }
    // A wrapped name belongs to the badges under it: nearer them than the row above it.
    const [above, below] = [
      await sizedRow(rows.nth(0)),
      await sizedRow(rows.nth(1)),
    ];
    const own = below.openMiddle - below.nameMiddle;
    const across = below.nameMiddle - above.openMiddle;
    assert.ok(
      across >= own + 5,
      `${viewport.width}: a name ${own} from its badges, ${across} from the row above`,
    );
    await noSideways(run.page, "published long");
    await run.finish();
  }
  // A plain row stays on one line wherever it fits, the laptop's narrow column included.
  for (const viewport of [LAPTOP, DESKTOP]) {
    const wide = await open({
      role: "admin",
      impact: "major",
      reached: "six",
      viewport,
    });
    await approvedThrough(wide.page);
    const rows = rowsOf(wide.page);
    for (let at = 0; at < 6; at += 1) {
      const row = await sizedRow(rows.nth(at));
      assert.ok(
        row.nameBottom > row.openTop,
        `${viewport.width} ${row.title} stays on one line`,
      );
    }
    await wide.finish();
  }
});

await check("the published notice says why rows are missing", async () => {
  const note = (page) =>
    page.locator('[data-slot="design-impact-published-note"]');
  const notice = (page) =>
    page.locator('[data-slot="design-impact-published"]');
  for (const [reached, body, says, rows] of [
    [
      "two",
      "197 took it and 3 are pinned to an earlier version.",
      "195 more are private work you cannot open.",
      2,
    ],
    [
      "none",
      "197 took it and 4 stayed where they were.",
      "All 201 are private work you cannot open.",
      0,
    ],
    [
      "stopped",
      "131 took it and 57 stayed where they were.",
      "The list stops at the first 100 you can open.",
      6,
    ],
    [
      "stopped-none",
      "131 took it and 57 stayed where they were.",
      "Atlas stopped before it could check which of these you can open.",
      0,
    ],
    ["six", "2 took it and 4 stayed where they were.", null, 6],
  ]) {
    const run = await open({ role: "admin", impact: "major", reached });
    await approvedThrough(run.page);
    const text = await notice(run.page).innerText();
    assert.ok(text.includes(body), `${reached} opens with "${body}": ${text}`);
    assert.equal(
      /\+|may be higher/.test(text),
      false,
      `${reached}: exact counts carry no plus: ${text}`,
    );
    if (says) await saysExactly(note(run.page), says);
    else assert.equal(await note(run.page).count(), 0, "a whole list is quiet");
    assert.equal(
      await run.page
        .locator('[data-slot="design-impact-published-item"]')
        .count(),
      rows,
    );
    await run.finish();
  }
  // A scan that stopped is the one case with a plus.
  const capped = await open({
    role: "admin",
    impact: "major",
    reached: "capped",
  });
  await approvedThrough(capped.page);
  const text = await notice(capped.page).innerText();
  assert.match(text, /503\+ took it and 497\+ stayed where they were\./);
  assert.match(text, /the real numbers may be higher/);
  await capped.finish();
});

await check("a minor's approval answers no reach, as the server", async () => {
  const run = await open({ role: "admin", impact: "ready" });
  await approvedThrough(run.page, { notice: false });
  assert.equal(
    await run.page.locator('[data-slot="design-impact-published"]').count(),
    0,
  );
  await run.finish();
});

const boxesMeet = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
/** The toast showing now, once its slide-in has ended and its place can be read. */
const toastSettled = async (page) => {
  const toast = page.locator("[data-sonner-toast]").first();
  await toast.waitFor();
  await page.waitForTimeout(500);
  return toast;
};
/** What the Reviews modal always shows at its edges. */
const modalEdges = (page) => {
  const dialog = page.locator('[data-slot="managed-reviews"]');
  return [
    // The footer's Close comes first in the page, the corner's X last.
    ["Close", dialog.getByRole("button", { name: "Close" }).first()],
    ["the X", dialog.getByRole("button", { name: "Close" }).last()],
    ["the title", dialog.getByRole("heading", { name: "Reviews" })],
    ["the sentence", dialog.getByText(/^Drafts submitted for publication/)],
  ];
};
const toastLeavesClear = async (page, where, targets) => {
  const box = await (await toastSettled(page)).boundingBox();
  for (const [what, target] of targets) {
    // A heading's box is as wide as its row: what the toast could cover is its words.
    const other = await target.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    });
    assert.ok(
      !boxesMeet(box, other),
      `${where}: the toast (${box.x},${box.y} ${box.width}x${box.height}) meets ${what} (${other.x},${other.y} ${other.width}x${other.height})`,
    );
  }
  // A short screen has to keep the whole modal on it for that to mean anything.
  const modal = await page
    .locator('[data-slot="managed-reviews"]')
    .boundingBox();
  const { height } = page.viewportSize();
  assert.ok(
    modal.y >= 0 && modal.y + modal.height <= height,
    `${where}: the modal (${modal.y}, ${modal.height} tall) stays on the screen of ${height}`,
  );
};
const SHORT_PHONE = { width: 390, height: 664 };
const SMALLEST_PHONE = { width: 390, height: 568 };
// Wide and short: the toast keeps its desktop place, over the modal's sentence (ruled acceptable).
const SHORT_LAPTOP = { width: 1024, height: 640 };
const LANDSCAPE_PHONE = { width: 844, height: 390 };
const sizeOf = ({ width, height }) => `${width}x${height}`;

await check(
  "a decision's toast leaves the dialog's controls clear",
  async () => {
    for (const viewport of [
      LAPTOP,
      { width: 1366, height: 768 },
      DESKTOP,
      { width: 1440, height: 900 },
      { width: 1750, height: 768 },
      PHONE,
      SHORT_PHONE,
      SMALLEST_PHONE,
    ]) {
      const run = await open({ role: "admin", impact: "major", viewport });
      const { page } = run;
      await approvedThrough(page);
      await toastSettled(page);
      await shot(page, `toast-${sizeOf(viewport)}`);
      await toastLeavesClear(page, sizeOf(viewport), [
        ...modalEdges(page),
        ["the notice", page.locator('[data-slot="design-impact-published"]')],
      ]);
      await run.finish();
    }
    // Wide and short: the toast may lie over the sentence, never over what can be pressed or read
    // as the modal's name, and never over the notice it reports.
    for (const viewport of [SHORT_LAPTOP, LANDSCAPE_PHONE]) {
      const run = await open({ role: "admin", impact: "major", viewport });
      const { page } = run;
      await approvedThrough(page);
      await toastSettled(page);
      await shot(page, `toast-${sizeOf(viewport)}`);
      await toastLeavesClear(page, sizeOf(viewport), [
        ...modalEdges(page).slice(0, 3),
        ["the notice", page.locator('[data-slot="design-impact-published"]')],
      ]);
      await run.finish();
    }
    if (shots)
      for (const viewport of [
        LAPTOP,
        PHONE,
        SHORT_PHONE,
        SMALLEST_PHONE,
        SHORT_LAPTOP,
        LANDSCAPE_PHONE,
      ]) {
        const run = await open({
          role: "admin",
          impact: "major",
          theme: "dark",
          viewport,
        });
        await approvedThrough(run.page);
        await toastSettled(run.page);
        await shot(run.page, `toast-${sizeOf(viewport)}-dark`);
        await run.finish();
      }
    // The other decisions' toast takes the same place, and Close answers while it shows.
    const run = await open({ role: "admin", viewport: LAPTOP });
    const { page } = run;
    await openReview(page);
    await page.getByRole("radio", { name: /request changes/i }).click();
    await page.getByRole("button", { name: "Request changes…" }).click();
    await page
      .getByRole("button", { name: "Request changes", exact: true })
      .click();
    const toast = await toastSettled(page);
    const close = page
      .getByRole("dialog")
      .getByRole("button", { name: "Close" })
      .first();
    assert.ok(!boxesMeet(await toast.boundingBox(), await close.boundingBox()));
    await close.click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await run.finish();
  },
);

await check(
  "an approval brings its notice into view, wherever the report was scrolled",
  async () => {
    const reviewRead = `**/api/v1/proposals/${PROPOSAL}/review`;
    const pictured = [
      { width: 1280, height: 800 },
      LAPTOP,
      LANDSCAPE_PHONE,
      PHONE,
      SHORT_PHONE,
    ];
    for (const [theme, viewport, delay] of [
      ...pictured.map((each) => ["light", each, 0]),
      ...(shots ? pictured.map((each) => ["dark", each, 0]) : []),
      // The harness answers at once; a real server is slow enough for the loading panel to paint.
      ["light", pictured[0], 400],
      ["light", LANDSCAPE_PHONE, 400],
    ]) {
      const where = `${sizeOf(viewport)} ${theme} after ${delay} ms`;
      const run = await open({
        role: "admin",
        impact: "major",
        theme,
        viewport,
      });
      const { page } = run;
      await openReport(page);
      const report = page.locator('[data-slot="design-impact-report"]');
      await report.waitFor();
      await page.getByRole("radio", { name: /approve/i }).click();
      // The reader went through the report to its end before pressing Approve.
      const scrolled = await report.evaluate((node) => {
        let pane = node.parentElement;
        while (!/auto|scroll/.test(getComputedStyle(pane).overflowY))
          pane = pane.parentElement;
        pane.scrollTop = pane.scrollHeight;
        return pane.scrollTop;
      });
      assert.ok(scrolled > 0, `${where}: the report scrolled, ${scrolled}`);
      if (delay)
        await page.route(reviewRead, async (route) => {
          await new Promise((done) => setTimeout(done, delay));
          await route.fallback();
        });
      await approveAndConfirm(page);
      const notice = page.locator('[data-slot="design-impact-published"]');
      await notice.waitFor();
      await page.locator('[data-slot="reviews-decided"]').waitFor();
      await toastSettled(page);
      const seen = await notice.evaluate((node) => {
        let pane = node.parentElement;
        while (!/auto|scroll/.test(getComputedStyle(pane).overflowY))
          pane = pane.parentElement;
        const room = pane.getBoundingClientRect();
        return {
          top: node.getBoundingClientRect().top,
          paneTop: room.top,
          paneBottom: room.bottom,
          scrollTop: pane.scrollTop,
        };
      });
      // Its first line, "Version 2.0.0 is published", is what tells the reader what happened.
      assert.ok(
        seen.top >= seen.paneTop - 1 && seen.top + 40 <= seen.paneBottom + 1,
        `${where}: the notice is in view: ${JSON.stringify(seen)}`,
      );
      if (!delay)
        await shot(page, `notice-after-scroll-${sizeOf(viewport)}-${theme}`);
      await run.finish();
    }
    // A minor has no notice: its status, at the top, is the answer.
    const minor = await open({
      role: "admin",
      impact: "ready",
      viewport: LANDSCAPE_PHONE,
    });
    await openReport(minor.page);
    const report = minor.page.locator('[data-slot="design-impact-report"]');
    await report.waitFor();
    await minor.page.getByRole("radio", { name: /approve/i }).click();
    await report.evaluate((node) => {
      let pane = node.parentElement;
      while (!/auto|scroll/.test(getComputedStyle(pane).overflowY))
        pane = pane.parentElement;
      pane.scrollTop = pane.scrollHeight;
    });
    await approveAndConfirm(minor.page);
    const decided = minor.page.locator('[data-slot="reviews-decided"]');
    await decided.waitFor();
    await toastSettled(minor.page);
    const offset = await decided.evaluate((node) => {
      let pane = node.parentElement;
      while (!/auto|scroll/.test(getComputedStyle(pane).overflowY))
        pane = pane.parentElement;
      return pane.scrollTop;
    });
    assert.equal(offset, 0, "a minor's approval goes back to the entry's top");
    await minor.finish();
  },
);

await check(
  "a short phone's modal keeps a margin at its foot like its sides'",
  async () => {
    for (const theme of shots ? ["light", "dark"] : ["light"])
      for (const viewport of [SHORT_PHONE, SMALLEST_PHONE, PHONE]) {
        const run = await open({ role: "admin", theme, viewport });
        const { page } = run;
        await openReview(page);
        const box = await page
          .locator('[data-slot="managed-reviews"]')
          .boundingBox();
        const foot = viewport.height - (box.y + box.height);
        const where = `${sizeOf(viewport)}: top ${box.y}, foot ${foot}`;
        assert.ok(
          Math.abs(box.y - 80) <= 0.5,
          `${where}: starts under a toast`,
        );
        if (viewport === PHONE) assert.ok(foot >= 16, where);
        else assert.ok(Math.abs(foot - 16) <= 0.5, where);
        await shot(page, `modal-${sizeOf(viewport)}-${theme}`);
        await run.finish();
      }
  },
);

/** Whether a stretch of an element's text is drawn on one line, however it is marked up. */
async function drawnOnOneLine(locator, text) {
  return locator.evaluate((node, wanted) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const pieces = [];
    let whole = "";
    while (walker.nextNode()) {
      pieces.push({ text: walker.currentNode, from: whole.length });
      whole += walker.currentNode.textContent;
    }
    const start = whole.indexOf(wanted);
    if (start < 0) return `no "${wanted}" in "${whole}"`;
    const end = start + wanted.length;
    const at = (offset) => {
      const piece = pieces.findLast((each) => each.from <= offset);
      return [piece.text, offset - piece.from];
    };
    const range = document.createRange();
    range.setStart(...at(start));
    range.setEnd(...at(end - 1));
    range.setEnd(range.endContainer, range.endOffset + 1);
    const tops = [...range.getClientRects()]
      .filter((rect) => rect.width > 0)
      .map((rect) => Math.round(rect.top));
    return new Set(tops).size === 1 ? true : `"${wanted}" at ${tops}`;
  }, text);
}

await check("a report's words do not break inside their parts", async () => {
  for (const [viewport, width] of [
    [DESKTOP, 1280],
    [LAPTOP, 1024],
    [PHONE, 390],
  ]) {
    for (const impact of ["major", "major-small"]) {
      const run = await open({ role: "admin", impact, viewport });
      const { page } = run;
      await openReport(page);
      await page.locator('[data-slot="design-impact-report"]').waitFor();
      assert.equal(
        await drawnOnOneLine(
          page.locator('[data-slot="design-impact-meaning"]'),
          "As-approved",
        ),
        true,
        `${width} ${impact}: "As-approved" stays whole`,
      );
      if (impact === "major") {
        const stories = page.locator(
          '[data-slot="design-impact-tile-stories"] dt',
        );
        for (const part of ["3 take 2.0.0", "38 stay"])
          assert.equal(
            await drawnOnOneLine(stories, part),
            true,
            `${width}: "${part}" stays whole`,
          );
        await noSideways(page, `report ${width}`);
      }
      await run.finish();
    }
  }
});

await check("a capped report does not claim its number is higher", async () => {
  const run = await open({ role: "admin", impact: "major-capped" });
  await openReport(run.page);
  await saysExactly(
    run.page.locator('[data-slot="design-impact-capped"]'),
    "A number with a + stopped counting at the newest 500 of that kind, so the real number may be higher.",
  );
  await run.finish();
});

await check(
  "a report that cannot be approved says what it would do",
  async () => {
    const run = await open({ role: "admin", impact: "not-past" });
    const { page } = run;
    await openReport(page);
    await saysExactly(
      page.locator('[data-slot="design-impact-meaning"]'),
      "This version would change the live view of 197 items.",
    );
    await run.finish();
  },
);

const OWN_PROPOSAL = {
  role: "owner",
  viewer: { author: true, reviewer: true, mayApprove: true },
  review: { author: PEOPLE.dana },
};
for (const [name, impact, slot] of [
  ["report-not-past-author", "not-past", "design-impact-not-past"],
  ["report-unreadable-author", "unreadable", "design-impact-unreadable"],
])
  await shotEverywhere(name, { ...OWN_PROPOSAL, impact }, async (page) => {
    await openReport(page);
    await page.locator(`[data-slot="${slot}"]`).waitFor();
  });
await check("the author is not told to ask the author", async () => {
  const author = OWN_PROPOSAL;
  const notPast = await open({ ...author, impact: "not-past" });
  await openReport(notPast.page);
  await saysExactly(
    notPast.page.locator('[data-slot="design-impact-not-past"]'),
    "Version 1.1.0 does not go past the current 1.2.0, so it cannot be approved. Raise the version in the draft and send it again.",
  );
  await notPast.finish();
  const unreadable = await open({ ...author, impact: "unreadable" });
  const { page } = unreadable;
  await openReview(page);
  await reportTab(page).click();
  const panel = page.locator('[data-slot="design-impact-unreadable"]');
  await panel.waitFor();
  assert.match(await panel.innerText(), /Fix the draft and send it again\./);
  assert.doesNotMatch(await panel.innerText(), /Ask the author/);
  await saysExactly(
    page.locator('[data-slot="reviews-approve-waiting"]'),
    "Approve waits until you fix this draft.",
  );
  await unreadable.finish();
});

await check(
  "a refused approve reads plainly and publishes nothing",
  async () => {
    const run = await open({ role: "admin", approve: "refused" });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-report"]').waitFor();
    await page.getByRole("radio", { name: /approve/i }).click();
    await approveAndConfirm(page);
    await page.getByText(/Nothing was published/).waitFor();
    assert.equal(
      await page.locator('[data-slot="design-impact-published"]').count(),
      0,
    );
    await shot(page, "approve-refused-light-1280");
    await run.finish();
  },
);

await check("conflict: the base moved, Approve is held", async () => {
  const run = await open({ role: "admin", review: { base: "stale" } });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  // What the server refuses is not offered at all, and the entry says why.
  assert.equal(
    await page.getByRole("radio", { name: /approve/i }).count(),
    0,
    "a stale proposal offers no Approve",
  );
  await page.getByRole("radio", { name: /request changes/i }).waitFor();
  assert.equal(
    await page.getByText("Only this section's design owners").count(),
    0,
    "a design owner is not told only design owners can approve",
  );
  await shot(page, "conflict-stale-light-1280");
  await run.finish();
});

await check(
  "read-only: a decided proposal has no report tab, no choices",
  async () => {
    const run = await open({
      role: "admin",
      review: { status: "approved" },
      proposals: "one",
    });
    const { page } = run;
    await reviewRow(page).click();
    await page.getByRole("dialog").waitFor();
    await page.getByText("Looks right.").first().waitFor();
    assert.equal(await reportTab(page).count(), 0);
    assert.equal(await page.getByRole("radio").count(), 0);
    assert.equal(
      await page
        .locator('div:has(> [data-slot="reviews-decided"])')
        .locator('[data-slot="person-avatar"]')
        .count(),
      1,
      "the decided line shows who decided",
    );
    await shot(page, "read-only-decided-light-1280");
    await run.finish();
  },
);

// ── The report ───────────────────────────────────────────────────────────────────────────

await check(
  "the filled report counts every kind and draws both versions",
  async () => {
    const run = await open({ role: "admin" });
    const { page } = run;
    await openReport(page);
    const report = page.locator('[data-slot="design-impact-report"]');
    await report.waitFor();
    assert.equal(await report.getAttribute("data-step"), "minor");
    for (const [name, count] of [
      ["designs", "2"],
      ["stories", "41"],
      ["documents", "17"],
      ["diagrams", "128"],
      ["illustrations", "9"],
    ])
      assert.equal(
        await page
          .locator(`[data-slot="design-impact-tile-${name}"] dd`)
          .innerText(),
        count,
        name,
      );
    const samples = page.locator('[data-slot="design-impact-sample"]');
    assert.equal(await samples.count(), 8);
    const first = samples.first();
    // A slide's rule differs by scheme in the corporate theme, so both of its rows stay.
    assert.equal(
      await first.locator('[data-slot="design-impact-picture"]').count(),
      4,
    );
    assert.ok(
      await first.locator('[data-side="Current"][data-look]').count(),
      "the current side is marked",
    );
    assert.ok(await first.locator('[data-side="Proposed"]').count());
    // The look really draws: the dark band takes each side's own colour, never unset black.
    const band = (side) =>
      first
        .locator(
          `[data-side="${side}"][data-scheme="light"] [data-preview="slide"] rect`,
        )
        .nth(1)
        .evaluate((node) => getComputedStyle(node).fill);
    const [before, afterwards] = [
      await band("Current"),
      await band("Proposed"),
    ];
    assert.notEqual(before, "rgb(0, 0, 0)", "the current side has its colour");
    assert.notEqual(before, afterwards, "the two versions look different");
    assert.equal(
      await page.locator('[data-slot="design-impact-capped"]').count(),
      0,
    );
    await run.finish();
  },
);

await check(
  "a sample's text follows its look, not the app's scheme",
  async () => {
    const read = async (theme) => {
      const run = await open({ role: "admin", theme });
      await openReport(run.page);
      const pictures = run.page
        .locator(
          '[data-slot="design-impact-group-documents"] [data-slot="design-impact-picture"]',
        )
        .first();
      await pictures.waitFor();
      const value = await pictures.evaluate((node) => ({
        ink: getComputedStyle(node).getPropertyValue("--atlas-brand-ink"),
        accent: getComputedStyle(node).getPropertyValue("--atlas-brand-accent"),
      }));
      await run.finish();
      return value;
    };
    const light = await read("light");
    const dark = await read("dark");
    assert.deepEqual(light, dark, "the same look in either app scheme");
    assert.ok(light.ink || light.accent, "a look reached the picture");
  },
);

const TYPE_VARIABLES = [
  "--type-size-display",
  "--type-size-title",
  "--type-leading-title",
  "--type-tracking-title",
  "--font-sans",
  "--font-display",
  "--font-mono",
  "--radius-base",
];
/** Any computed colour to its contrast with another, as the browser paints them. */
const contrastOf = (page, first, second) =>
  page.evaluate(
    ([a, b]) => {
      const paint = document.createElement("canvas").getContext("2d", {
        willReadFrequently: true,
      });
      const luminance = (colour) => {
        paint.clearRect(0, 0, 1, 1);
        paint.fillStyle = colour;
        paint.fillRect(0, 0, 1, 1);
        const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
        const line = (c) =>
          c / 255 <= 0.03928
            ? c / 255 / 12.92
            : ((c / 255 + 0.055) / 1.055) ** 2.4;
        return 0.2126 * line(r) + 0.7152 * line(g) + 0.0722 * line(b);
      };
      const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
      return Number(((x + 0.05) / (y + 0.05)).toFixed(2));
    },
    [first, second],
  );
/** A text's ink against the first ground under it that is not see-through. */
const inkAgainstGround = async (locator) => {
  const { ink, ground } = await locator.evaluate((node) => {
    const clear = (colour) =>
      colour === "transparent" || /\/ 0\)$|, 0\)$/.test(colour);
    let under = node;
    while (under && clear(getComputedStyle(under).backgroundColor))
      under = under.parentElement;
    return {
      ink: getComputedStyle(node).color,
      ground: under ? getComputedStyle(under).backgroundColor : "white",
    };
  });
  return contrastOf(locator.page(), ink, ground);
};

await check(
  "an illustration's picture draws its scheme in either app scheme",
  async () => {
    const read = async (theme) => {
      const run = await open({ role: "admin", theme });
      await openReport(run.page);
      const group = run.page.locator(
        '[data-slot="design-impact-group-illustrations"]',
      );
      await group
        .locator('[data-slot="design-impact-picture"]')
        .first()
        .waitFor();
      const of = (scheme) =>
        group
          .locator(
            `[data-slot="design-impact-picture"][data-scheme="${scheme}"]`,
          )
          .first()
          .evaluate((figure, names) => {
            const svg = figure.querySelector('[data-preview="illustration"]');
            const fills = [...svg.querySelectorAll("rect,circle,path")].map(
              (shape) => {
                const style = getComputedStyle(shape);
                return `${style.fill} ${style.stroke}`;
              },
            );
            const type = getComputedStyle(figure);
            const shapeFill = (role) =>
              getComputedStyle(svg.querySelector(`[style*="${role})"]`)).fill;
            return {
              paper: getComputedStyle(svg.querySelector("rect")).fill,
              accent: shapeFill("illustration-accent"),
              accent2: shapeFill("illustration-accent-2"),
              fills,
              type: [type.fontFamily, type.fontSize, type.lineHeight],
              variables: names.map((name) => type.getPropertyValue(name)),
            };
          }, TYPE_VARIABLES);
      const value = { light: await of("light"), dark: await of("dark") };
      const around = await group.evaluate((node) => {
        const type = getComputedStyle(node);
        return [type.fontSize, type.lineHeight];
      });
      const app = await run.page.evaluate(
        (names) =>
          names.map((name) =>
            getComputedStyle(document.documentElement).getPropertyValue(name),
          ),
        TYPE_VARIABLES,
      );
      for (const scheme of ["light", "dark"])
        for (const role of ["accent", "accent2"])
          console.log(
            `# ${scheme} sample ${role} in the ${theme} app: ${await contrastOf(run.page, value[scheme][role], value[scheme].paper)}:1 on its paper`,
          );
      await run.finish();
      return { ...value, around, app };
    };
    const inLight = await read("light");
    const inDark = await read("dark");
    console.log(
      `# illustration paper: Dark row ${inLight.dark.paper} in the light app, ${inDark.dark.paper} in the dark; Light row ${inLight.light.paper} and ${inDark.light.paper}`,
    );
    assert.deepEqual(inLight.dark, inDark.dark, "the Dark row, in either app");
    assert.deepEqual(
      inLight.light,
      inDark.light,
      "the Light row, in either app",
    );
    assert.notEqual(inLight.dark.paper, inLight.light.paper);
    // The scope changes colours, not the type around it.
    for (const seen of [inLight, inDark])
      for (const scheme of ["light", "dark"]) {
        assert.deepEqual(
          seen[scheme].type.slice(1),
          seen.around,
          "type around",
        );
        assert.deepEqual(seen[scheme].variables, seen.app, "type variables");
      }
    if (shots)
      for (const theme of ["light", "dark"])
        for (const viewport of [DESKTOP, PHONE]) {
          const run = await open({ role: "admin", theme, viewport });
          await openReport(run.page);
          const group = run.page.locator(
            '[data-slot="design-impact-group-illustrations"]',
          );
          await group
            .locator('[data-slot="design-impact-picture"]')
            .first()
            .waitFor();
          await group.scrollIntoViewIfNeeded();
          await shot(
            run.page,
            `illustration-samples-${sizeOf(viewport)}-${theme}`,
          );
          await run.finish();
        }
  },
);

await check("capped counts say so and never read as a total", async () => {
  const run = await open({ role: "admin", impact: "capped" });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-capped"]').waitFor();
  assert.match(
    await page.locator('[data-slot="design-impact-tile-diagrams"]').innerText(),
    /500\+|At least 500/,
  );
  assert.equal(
    await page
      .locator('[data-slot="design-impact-report"]')
      .getAttribute("data-complete"),
    "false",
  );
  await shot(page, "report-capped-light-1280");
  await run.finish();
});

await check(
  "a staying row reads a name as the published notice does",
  async () => {
    for (const viewport of [PHONE, LAPTOP, DESKTOP]) {
      const run = await open({ role: "admin", impact: "major-long", viewport });
      await openReport(run.page);
      const rows = run.page.locator('[data-slot="design-impact-staying-item"]');
      await rows.first().waitFor();
      // A name that fits a line of its own is read whole.
      const fits = await sizedRow(rows.nth(0));
      assert.ok(
        fits.whole <= fits.shown,
        `${viewport.width} "${fits.title}" reads whole: ${fits.whole} > ${fits.shown}`,
      );
      assert.ok(fits.apart <= 9, `${viewport.width}: badge beside Open`);
      // One too long for any line takes the whole row before it is cut.
      const long = await sizedRow(rows.nth(1));
      assert.ok(
        long.shown >= long.width - 32,
        `${viewport.width}: the long name has the row, ${long.shown} of ${long.width}`,
      );
      assert.ok(
        long.nameBottom <= long.openTop + 1,
        `${viewport.width}: Open under it`,
      );
      await noSideways(run.page, "staying long");
      await rows.nth(1).scrollIntoViewIfNeeded();
      await shot(run.page, `report-staying-long-${viewport.width}`);
      await run.finish();
    }
  },
);

await check("a major lists what stays on the old version", async () => {
  const run = await open({ role: "admin", impact: "major" });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-staying"]').waitFor();
  assert.equal(
    await page.locator('[data-slot="design-impact-staying-item"]').count(),
    2,
  );
  assert.match(
    await page.locator('[data-slot="design-impact-step"]').innerText(),
    /major/i,
  );
  assert.ok(
    await page
      .locator('[data-slot="design-impact-sample"][data-outcome="stays"]')
      .count(),
  );
  // A sample that stays is drawn as if it moved: Proposed names the version it would go to.
  const staying = page
    .locator(
      '[data-slot="design-impact-sample"][data-outcome="stays"]:not([data-compact])',
    )
    .first();
  assert.equal(await staying.locator('[title="Proposed 2.0.0"]').count(), 1);
  assert.match(await staying.innerText(), /Stays on 1\.0\.0/);
  assert.match(
    await staying.innerText(),
    /Drawn under 2\.0\.0 for comparison\. It stays on 1\.0\.0\./,
  );
  // One name for what stays behind, and one saying of it.
  await saysExactly(
    page.locator('[data-slot="design-impact-meaning"]'),
    "131 were never approved, so they take 2.0.0 at once. 57 stay on 1.x. As-approved views do not change.",
  );
  const alert = page.locator(
    '[data-slot="design-impact-staying"] [role=alert]',
  );
  assert.match(await alert.innerText(), /^57 stay on 1\.x\n/);
  assert.match(
    await alert.innerText(),
    /They keep their current look\. Their owners are told when this version is approved\./,
  );
  assert.doesNotMatch(
    await page.locator('[data-slot="design-impact-report"]').innerText(),
    /old major version|no approval holds/,
  );
  await run.finish();
});

/** Each tile as a reader takes it: number, label, note. */
const tilesOf = (page) =>
  page
    .locator('[data-slot="design-impact-tiles"] > div')
    .evaluateAll((tiles) =>
      Object.fromEntries(
        tiles.map((tile) => [
          tile.dataset.slot.replace("design-impact-tile-", ""),
          [
            tile.querySelector("dd").innerText.trim(),
            ...tile.querySelector("dt").innerText.trim().split("\n"),
          ],
        ]),
      ),
    );
/** The "of N" over each group's samples, for the groups that have samples. */
const ofsOf = async (page) => {
  const found = {};
  for (const name of [
    "designs",
    "stories",
    "documents",
    "diagrams",
    "illustrations",
  ]) {
    const aside = page.locator(`[data-slot="design-impact-group-${name}"]`);
    const words = (await aside.innerText()).match(/of (\d+\+?)\./);
    if (words) found[name] = words[1];
  }
  return found;
};

await check("a major's tile counts all of the kind", async () => {
  for (const [impact, tiles, ofs] of [
    [
      "major",
      {
        stories: ["41", "Stories", "3 take 2.0.0, 38 stay"],
        documents: ["17", "Documents", "All stay"],
        diagrams: ["128", "Diagrams", "All take 2.0.0"],
        illustrations: ["0", "Illustrations"],
        designs: ["2", "Designs", "All stay"],
      },
      { stories: "41", diagrams: "128", designs: "2" },
    ],
    [
      "major-small",
      {
        stories: ["1", "Story", "1 stays"],
        documents: ["1", "Document", "1 stays"],
        diagrams: ["1", "Diagram", "1 takes 2.0.0"],
        illustrations: ["1", "Illustration", "1 takes 2.0.0"],
        designs: ["2", "Designs", "All stay"],
      },
      {
        stories: "1",
        documents: "1",
        diagrams: "1",
        illustrations: "1",
        designs: "2",
      },
    ],
    [
      "major-capped",
      {
        stories: ["500+", "Stories", "3+ take 2.0.0, 497+ stay"],
        documents: ["0", "Documents"],
        diagrams: ["500+", "Diagrams", "500+ take 2.0.0"],
        illustrations: ["0", "Illustrations"],
        designs: ["0", "Designs"],
      },
      { stories: "500+", diagrams: "500+" },
    ],
  ]) {
    const run = await open({ role: "admin", impact });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-tiles"]').waitFor();
    assert.deepEqual(await tilesOf(page), tiles, impact);
    // The number at a glance and the "of N" under its heading are one number.
    assert.deepEqual(await ofsOf(page), ofs, impact);
    for (const [name, of] of Object.entries(ofs))
      assert.equal(tiles[name][0], of, `${impact} ${name}`);
    await run.finish();
  }
  // A minor's tiles still count what changes.
  const run = await open({ role: "admin" });
  await openReport(run.page);
  await run.page.locator('[data-slot="design-impact-tiles"]').waitFor();
  const minor = await tilesOf(run.page);
  assert.deepEqual(minor.stories, ["41", "Stories", "2 pinned"]);
  assert.deepEqual(minor.designs, ["2", "Designs", "1 pinned"]);
  await run.finish();
});

await shotEverywhere(
  "report-major-small",
  { role: "admin", impact: "major-small" },
  async (page) => {
    await openReport(page);
    await page.locator('[data-slot="design-impact-tiles"]').waitFor();
  },
);
await shotEverywhere(
  "report-major-capped",
  { role: "admin", impact: "major-capped" },
  async (page) => {
    await openReport(page);
    await page.locator('[data-slot="design-impact-tiles"]').waitFor();
  },
);

await check(
  "a design proposal names its owner plainly and shows no audience line",
  async () => {
    const run = await open({ role: "admin", audience: true });
    const { page } = run;
    await openReview(page);
    await page.locator('[data-slot="design-impact-tab"]').waitFor();
    // Its views have answered by the time the rest of the entry settled.
    await page.waitForLoadState("networkidle");
    assert.equal(
      await page.locator('[data-slot="reviews-audience"]').count(),
      0,
    );
    assert.doesNotMatch(
      await page.getByRole("dialog").innerText(),
      /diagram owner/i,
    );
    await run.finish();
  },
);

await check(
  "contrast drops are named with words, not colour alone",
  async () => {
    const run = await open({ role: "admin", impact: "contrast" });
    const { page } = run;
    await openReport(page);
    const drops = page.locator('[data-slot="design-impact-contrast-drop"]');
    await drops.first().waitFor();
    assert.equal(await drops.count(), 2);
    assert.match(await drops.first().innerText(), /Light/);
    assert.match(await drops.first().innerText(), /text needs 4\.5:1/);
    assert.match(await drops.nth(1).innerText(), /graphics need 3:1/);
    await run.finish();
  },
);

await check(
  "not past the current version: named, Approve is held",
  async () => {
    const run = await open({ role: "admin", impact: "not-past" });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-not-past"]').waitFor();
    await run.finish();
  },
);

await check("nothing follows: the empty state", async () => {
  const run = await open({ role: "admin", impact: "empty" });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-empty"]').waitFor();
  await run.finish();
});

await check("counts without samples say none is readable", async () => {
  const run = await open({ role: "admin", impact: "no-samples" });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  assert.equal(
    await page.locator('[data-slot="design-impact-sample"]').count(),
    0,
  );
  await shot(page, "report-no-samples-light-1280");
  await run.finish();
});

await check(
  "a document design's report draws with its own manifest",
  async () => {
    const run = await open({ role: "admin", impact: "document" });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-group-documents"]').waitFor();
    assert.equal(
      await page.locator('[data-slot="design-impact-tile-documents"]').count(),
      1,
    );
    await shot(page, "report-document-light-1280");
    await run.finish();
  },
);

for (const [name, impact, slot] of [
  ["filled", "ready", "design-impact-report"],
  ["major", "major", "design-impact-staying"],
  ["contrast", "contrast", "design-impact-contrast-drop"],
  ["empty", "empty", "design-impact-empty"],
  ["not-past", "not-past", "design-impact-not-past"],
  ["capped", "capped", "design-impact-capped"],
])
  await shotEverywhere(
    `report-${name}`,
    { role: "admin", impact },
    async (page) => {
      await openReport(page);
      await page.locator(`[data-slot="${slot}"]`).first().waitFor();
    },
  );

// ── The critic's findings: each pinned on the screen it was seen on ───────────────────────

await check(
  "the first view of a design proposal is its impact and what stays",
  async () => {
    const run = await open({ role: "admin", impact: "major" });
    const { page } = run;
    await openReport(page);
    const staying = page.locator('[data-slot="design-impact-staying"]');
    await staying.waitFor();
    assert.equal(
      await page
        .locator('[data-slot="reviews-entry"]')
        .evaluate((node) => node.scrollTop),
      0,
      "measured from the entry's own top",
    );
    const seen = await page.evaluate(() => {
      const entry = document.querySelector('[data-slot="reviews-entry"]');
      const bottom = (node) => node.getBoundingClientRect().bottom;
      return {
        fold: bottom(entry),
        tiles: bottom(
          document.querySelector('[data-slot="design-impact-tiles"]'),
        ),
        staying: bottom(
          document.querySelector(
            '[data-slot="design-impact-staying"] [data-slot="alert-title"]',
          ),
        ),
      };
    });
    assert.ok(seen.tiles <= seen.fold, JSON.stringify(seen));
    assert.ok(seen.staying <= seen.fold, JSON.stringify(seen));
    // The proposal's own tiles wait on What changed, and do not read as the report's.
    assert.equal(
      await page.locator('[data-slot="reviews-tile-changed"]').count(),
      0,
    );
    await page.getByRole("tab", { name: "What changed" }).click();
    await page.locator('[data-slot="reviews-tile-changed"]').waitFor();
    await run.finish();
  },
);

await check("samples that draw alike draw once in their group", async () => {
  const run = await open({ role: "admin" });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  const inGroup = (name, what) =>
    page
      .locator(
        `[data-slot="design-impact-group-${name}"] [data-slot="${what}"]`,
      )
      .count();
  const compact = (name) =>
    inGroup(name, 'design-impact-sample"][data-compact="true');
  // Three stories share a pair of looks: one card, then two rows. A slide's rule differs by
  // scheme in the corporate theme, so that card keeps both of its rows.
  assert.equal(await inGroup("stories", "design-impact-picture"), 4);
  assert.equal(await compact("stories"), 2);
  // A page and a diagram read nothing that differs: one row says so, under both versions.
  for (const [name, rows] of [
    ["documents", 1],
    ["diagrams", 0],
  ]) {
    assert.equal(await inGroup(name, "design-impact-picture"), 2, name);
    assert.equal(await compact(name), rows, name);
    await page
      .locator(`[data-slot="design-impact-group-${name}"]`)
      .getByText("Light and dark", { exact: true })
      .waitFor();
  }
  // An illustration's paper differs by scheme, so both of its rows stay.
  const illustration = page
    .locator(
      '[data-slot="design-impact-group-illustrations"] [data-slot="design-impact-sample"]',
    )
    .first();
  assert.equal(
    await illustration.locator('[data-slot="design-impact-picture"]').count(),
    4,
  );
  await illustration.getByText("Light", { exact: true }).waitFor();
  await illustration.getByText("Dark", { exact: true }).waitFor();
  await run.finish();
});

await check(
  "nothing follows: no tiles of nought, the sentence says it",
  async () => {
    const run = await open({ role: "admin", impact: "empty" });
    const { page } = run;
    await openReport(page);
    const empty = page.locator('[data-slot="design-impact-empty"]');
    await empty.waitFor();
    assert.match(await empty.innerText(), /Nothing follows this theme yet/);
    assert.equal(
      await page.locator('[data-slot="design-impact-tiles"]').count(),
      0,
    );
    assert.equal(await page.getByText(/Counted across/).count(), 0);
    await run.finish();
  },
);

await check(
  "the open-threads sentence is not under other choices",
  async () => {
    const run = await open({ role: "admin" });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-report"]').waitFor();
    await page.getByRole("radio", { name: /approve/i }).click();
    assert.equal(
      await page.getByText(/Approving with open threads is allowed/).count(),
      0,
      "no thread is open here",
    );
    await run.finish();
  },
);

await check(
  "Open the report lands on the entry's top, after any state",
  async () => {
    for (const impact of ["ready", "failed"]) {
      // A short window, read to the far end of the entry before the button is pressed.
      const run = await open({
        role: "admin",
        impact,
        viewport: { width: 1280, height: 520 },
      });
      const { page } = run;
      await openReview(page);
      await page.getByRole("radio", { name: /approve/i }).click();
      const entry = page.locator('[data-slot="reviews-entry"]');
      const button = page.locator('[data-slot="reviews-open-report"]');
      assert.ok(
        (await entry.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
          return node.scrollTop;
        })) > 0,
        `${impact}: the entry scrolls in this window`,
      );
      await button.click();
      await page
        .locator(
          impact === "failed"
            ? '[data-slot="design-impact-tab"][data-state="active"]'
            : '[data-slot="design-impact-report"]',
        )
        .waitFor();
      await page.waitForTimeout(200);
      const top = await entry.evaluate((node) => node.scrollTop);
      assert.equal(top, 0, `${impact}: the entry's title stays in view`);
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.matches('[data-slot="design-impact-tab"]'),
        ),
        true,
        "focus reaches the tab",
      );
      await run.finish();
    }
  },
);

await check("Close stays put whichever state the report is in", async () => {
  const where = new Map();
  for (const impact of [
    "ready",
    "major",
    "empty",
    "not-past",
    "restricted",
    "unreadable",
    "capacity",
    "failed",
  ]) {
    const run = await open({ role: "admin", impact, viewport: DESKTOP });
    const { page } = run;
    await openReport(page);
    await page.waitForTimeout(300);
    const box = await page
      .getByRole("dialog")
      .locator('[data-slot="dialog-shell-close"]')
      .last()
      .boundingBox();
    where.set(impact, Math.round(box.y));
    await run.finish();
  }
  assert.equal(new Set(where.values()).size, 1, JSON.stringify([...where]));
});

await check("the published notice leads to each item it lists", async () => {
  const run = await open({ role: "admin", impact: "major" });
  const { page } = run;
  await openReport(page);
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  await page.getByRole("radio", { name: /approve/i }).click();
  await approveAndConfirm(page);
  const notice = page.locator('[data-slot="design-impact-published"]');
  await notice.waitFor();
  const opens = notice.getByRole("link", { name: /^Open / });
  assert.ok((await opens.count()) > 0, "each listed row has a way in");
  assert.match(await opens.first().getAttribute("href"), /^#/);
  await run.finish();
});

await check("a lone tile keeps a tile's width", async () => {
  const run = await open({
    role: "admin",
    title: "Corporate story design",
    impact: "document",
  });
  const { page } = run;
  await openReport(page);
  const tiles = page.locator('[data-slot="design-impact-tiles"]');
  await tiles.waitFor();
  const [whole, one] = await Promise.all([
    tiles.boundingBox(),
    tiles.locator("> *").first().boundingBox(),
  ]);
  assert.equal(await tiles.locator("> *").count(), 1);
  assert.ok(one.width < whole.width / 2, `${one.width} of ${whole.width}`);
  await run.finish();
});

await check("a contrast row names its scheme calmly", async () => {
  const run = await open({ role: "admin", impact: "contrast" });
  const { page } = run;
  await openReport(page);
  const drop = page
    .locator('[data-slot="design-impact-contrast-drop"]')
    .first();
  await drop.waitFor();
  assert.doesNotMatch(
    await drop.locator('[data-slot="badge"]').first().getAttribute("class"),
    /warning/,
  );
  await run.finish();
});

await check("the modal says who approves a design", async () => {
  const run = await open({ role: "admin" });
  const { page } = run;
  await openReview(page);
  await page
    .getByRole("dialog")
    .getByText(/design owners approve its designs/)
    .waitFor();
  await run.finish();
});

await check(
  "an overview row shows the whole summary at every width",
  async () => {
    // The panel is narrow at 1024 and 1280 as well as on a phone, since it shares
    // the row with Design owners there.
    for (const [width, viewport] of [
      ["390", PHONE],
      ["768", TABLET],
      ["1024", LAPTOP],
      ["1280", DESKTOP],
    ]) {
      const run = await open({ role: "admin", viewport });
      const { page } = run;
      const row = reviewRow(page);
      await row.waitFor();
      // DG-603: the summary is part of the row's one line ("<design> <version> · <summary>"),
      // which truncates inside its row; the row itself never runs past its list.
      const cut = await page.evaluate((proposal) => {
        const button = document.querySelector(
          `[data-review-proposal="${proposal}"]`,
        );
        const line = button.querySelector("span.truncate");
        return {
          summary: /A warmer accent/.test(line?.textContent ?? ""),
          row: button.scrollWidth - button.clientWidth,
        };
      }, PROPOSAL);
      assert.equal(
        cut.summary,
        true,
        `${width}: the row line holds the summary`,
      );
      assert.equal(cut.row, 0, `${width}: the row is not cut`);
      await reviewBesidePerson(page, width);
      await run.finish();
    }
  },
);

await check("a long group name leaves its count on one line", async () => {
  const run = await open({
    role: "admin",
    viewport: LAPTOP,
    title: `Corporate ${LONG}`,
  });
  const { page } = run;
  await openReview(page);
  const count = page
    .locator('[data-slot="managed-review-group-count"]')
    .first();
  await count.waitFor();
  assert.equal(
    await count.evaluate((node) => getComputedStyle(node).whiteSpace),
    "nowrap",
  );
  await run.finish();
});

const FOLDER_REQUEST = id(0x7a1);
const folderRequestBody = (status = "submitted") => {
  const base = {
    id: FOLDER_REQUEST,
    mode: "request",
    status,
    requesterId: PEOPLE.dana.id,
    sourceFolderId: id(0x7a2),
    destinationFolderId: id(0x7a3),
    publicFolderId: id(0x7a4),
    summary: "The platform diagrams, for the architecture board.",
    createdAt: "2026-11-01T09:00:00Z",
    decisionAt: status === "submitted" ? null : "2026-11-02T09:00:00Z",
  };
  return {
    summary: { ...base, name: "Platform diagrams", itemCount: 2 },
    whole: {
      ...base,
      access: "everyone",
      people: [],
      decisionActorId: status === "submitted" ? null : PEOPLE.erin.id,
      decisionComment: status === "submitted" ? null : "Fine by me.",
      // DG-341: an approved request has published its one batch.
      progress: {
        folders: 1,
        foldersDone: status === "approved" ? 1 : 0,
        documents: 2,
        documentsDone: status === "approved" ? 2 : 0,
        batches: status === "approved" ? 1 : 0,
        failure: null,
        stoppedActorId: null,
        stoppedAt: null,
      },
      folders: [
        {
          sourceFolderId: id(0x7a2),
          publicFolderId: id(0x7a4),
          name: "Platform diagrams",
          depth: 0,
          action: "create",
        },
      ],
      items: [0, 1].map((position) => ({
        position,
        sourceDocumentId: id(0x7b0 + position),
        publicDocumentId: id(0x7c0 + position),
        title: `Platform view ${position + 1}`,
        kind: "diagram",
        action: "create",
      })),
    },
  };
};
const folderRoutes = async (page, status = "submitted") => {
  let now = status;
  const answer = (route, code, body) =>
    route.fulfill({
      status: code,
      contentType: "application/json",
      headers: { etag: '"folder-1"' },
      body: JSON.stringify(body),
    });
  await page.route("**/api/v1/folder-publications?*", (route) =>
    answer(route, 200, { items: [folderRequestBody(now).summary] }),
  );
  await page.route(`**/api/v1/folder-publications/${FOLDER_REQUEST}`, (route) =>
    answer(route, 200, folderRequestBody(now).whole),
  );
  await page.route(
    `**/api/v1/folder-publications/${FOLDER_REQUEST}/approve`,
    (route) => {
      now = "approved";
      return answer(route, 201, folderRequestBody(now).whole);
    },
  );
  await page.route(
    `**/api/v1/folder-publications/${FOLDER_REQUEST}/decision`,
    (route) => {
      now = DECIDED_STATUS[route.request().postDataJSON().decision];
      return answer(route, 200, folderRequestBody(now).whole);
    },
  );
};
const openFolderRequest = async (page, status) => {
  await folderRoutes(page, status);
  await page.goto(page.url().replace("?", `?folder=${FOLDER_REQUEST}&`));
  await page.waitForSelector("html[data-harness=ready]");
  await page.locator('[data-slot="managed-folder-review"]').waitFor();
  await page
    .locator(`[data-managed-folder-publication="${FOLDER_REQUEST}"]`)
    .waitFor({ state: "attached" });
};

await check("a folder's decision screens name nobody bare", async () => {
  for (const status of ["submitted", "approved"]) {
    const run = await open({ role: "admin" });
    const { page } = run;
    await openFolderRequest(page, status);
    // The API gives a folder request's people as ids only: no name is drawn, so none needs a
    // face. This pin says so, and breaks if a name arrives without one.
    const words = [
      await page.locator('[data-slot="reviews-entry"]').innerText(),
      await page
        .locator(`[data-managed-folder-publication="${FOLDER_REQUEST}"]`)
        .innerText(),
    ].join(" ");
    for (const person of Object.values(PEOPLE))
      assert.ok(!words.includes(person.displayName), person.displayName);
    await run.finish();
  }
});
for (const status of ["submitted", "approved"])
  await shotEverywhere(`folder-${status}`, { role: "admin" }, async (page) =>
    openFolderRequest(page, status),
  );

/** A folder's publication refreshes the shell's navigation, which this page does not draw. */
const navigationAbsent = (page) =>
  page.route(
    /\/api\/v1\/(personal|shared|public|catalog-area|folders(?=\?|$))(\/|\?|$)/,
    (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({
          error: "Not found.",
          code: "not-found",
          requestId: "request-1",
        }),
      }),
  );

await check(
  "a folder decision's toast leaves the dialog's controls clear",
  async () => {
    for (const [choice, button, says] of [
      [
        /approve and publish/i,
        "Approve and publish",
        "Folder published to Public",
      ],
      [/^reject$/i, "Reject", "Decision recorded"],
    ])
      for (const viewport of [LAPTOP, DESKTOP, PHONE, SHORT_PHONE]) {
        const where = `${viewport.width}x${viewport.height}`;
        const run = await open({ role: "admin", viewport });
        const { page } = run;
        await navigationAbsent(page);
        await openFolderRequest(page, "submitted");
        await page.getByRole("radio", { name: choice }).click();
        await page.getByRole("button", { name: `${button}…` }).click();
        await page.getByRole("button", { name: button, exact: true }).click();
        const toast = await toastSettled(page);
        assert.equal(await toast.innerText(), says);
        await shot(page, `toast-folder-${button.split(" ")[0]}-${where}`);
        await toastLeavesClear(page, `${button} ${where}`, modalEdges(page));
        // It stays open, and Close answers while the toast shows.
        const close = modalEdges(page)[0][1];
        await close.click();
        await page
          .locator('[data-slot="managed-reviews"]')
          .waitFor({ state: "hidden" });
        await run.finish();
      }
  },
);

// Each way of asking for a review opens the modal right after its toast.
const answerJson = (route, status, body, etag = '"1"') =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { etag },
    body: JSON.stringify(body),
  });
const asked = {
  id: PROPOSAL,
  targetDocumentId: CORPORATE.id,
  targetFolderId: null,
  submittedDocumentId: id(0x7e0),
  authorId: PEOPLE.dana.id,
  submittedRevisionId: id(0x711),
  expectedPublicationId: null,
  status: "submitted",
  createdAt: "2026-11-09T08:00:00.000Z",
  decisionActorId: null,
  decisionAt: null,
  createdDocumentId: null,
};
const proposalAsked = (page) =>
  page.route("**/api/v1/proposals", (route) =>
    route.request().method() === "POST"
      ? answerJson(route, 201, asked)
      : route.fallback(),
  );
const folderWay = (mode) => ({
  async answers(page) {
    const status = mode === "direct" ? "approved" : "submitted";
    const { summary, whole } = folderRequestBody(status);
    // Published before: the dialog names no destination, and goes where that one went.
    await page.route("**/api/v1/folder-publications?*", (route) =>
      answerJson(route, 200, {
        items: [{ ...summary, status: "approved", id: id(0x7a9) }],
      }),
    );
    await page.route(
      `**/api/v1/folders/${id(0x7a2)}/publish-preview`,
      (route) =>
        answerJson(route, 200, {
          sourceFolderId: id(0x7a2),
          destinationFolderId: id(0x7a3),
          publicFolderId: id(0x7a4),
          republish: true,
          mode,
          access: "everyone",
          people: [],
          accessChoice: false,
          folders: [],
          items: [],
          removed: [],
          blockers: [],
        }),
    );
    await page.route("**/api/v1/folder-publications", (route) =>
      route.request().method() === "POST"
        ? answerJson(route, 201, { ...whole, mode, status })
        : route.fallback(),
    );
    await page.route(
      `**/api/v1/folder-publications/${FOLDER_REQUEST}`,
      (route) => answerJson(route, 200, { ...whole, mode, status }),
    );
    await navigationAbsent(page);
  },
  async press(page) {
    await page.getByRole("button", { name: "Next" }).click();
    await page.locator('[data-slot="dialog-shell-primary"]').click();
  },
});
const askingWays = {
  suggest: {
    answers: proposalAsked,
    press: (page) =>
      page
        .locator('[data-slot="managed-submit"]')
        .locator('[data-slot="dialog-shell-primary"]')
        .click(),
  },
  component: {
    async answers(page, subject) {
      const source = id(0x7e0);
      const head = id(0x7e1);
      await page.route(`**/api/v1/documents/${source}/component`, (route) =>
        answerJson(route, 200, {
          documentId: source,
          title: "A component",
          componentState: "draft",
          hasPublished: false,
          catalogRef: null,
          headRevisionId: head,
          publicationId: null,
          publishedRevisionId: null,
          publishedAt: null,
        }),
      );
      await page.route(`**/api/v1/documents/${source}`, (route) =>
        answerJson(
          route,
          200,
          documentBody({
            id: source,
            kind: "diagram",
            headRevisionId: head,
            ownerId: subject,
          }),
        ),
      );
      await page.route(
        `**/api/v1/documents/${source}/revisions/${head}`,
        (route) =>
          answerJson(
            route,
            200,
            revision({
              id: head,
              documentId: source,
              actorId: subject,
              reviewBasePublicationId: null,
            }),
          ),
      );
      await proposalAsked(page);
    },
    press: (page) => page.locator("[data-harness-publish]").click(),
  },
  folder: folderWay("request"),
  "folder-direct": folderWay("direct"),
};
/** One way of asking for a review, driven as far as its toast over the opened modal. */
async function askedThrough({ theme, viewport, way, source, query, options }) {
  const run = await open({ role: "admin", theme, viewport, ...options });
  const { page } = run;
  await askingWays[way].answers(page, ROLES.admin.subject.id);
  await page.goto(
    page
      .url()
      .replace("?", `?announce=${way.split("-")[0]}&source=${source}&${query}`),
  );
  await page.waitForSelector("html[data-harness=ready]");
  await askingWays[way].press(page);
  await page.locator('[data-slot="managed-reviews"]').waitFor();
  return { run, page, toast: await toastSettled(page) };
}
await check(
  "asking for a review leaves the opening modal's controls clear",
  async () => {
    for (const [name, way, source, says, query = "", options = {}] of [
      // Reviews opens on the proposal with its status, so one line says all there is.
      ["suggest", "suggest", id(0x7e0), /^Changes proposed$/],
      ["publish", "suggest", id(0x7e0), /^Published as version 3/, "own=1&"],
      [
        "publish-refused",
        "suggest",
        id(0x7e0),
        /^Your change is proposed but not published yet/,
        "own=1&",
        { approve: "refused" },
      ],
      // Told it may not approve: a different outcome from what the person pressed, so a second line.
      [
        "publish-waiting",
        "suggest",
        id(0x7e0),
        /^Your change is proposed but not published yet\.\s+It is waiting in Reviews\.$/,
        "own=1&",
        { review: { noApprove: true } },
      ],
      ["component", "component", id(0x7e0), /^Changes proposed$/],
      ["folder", "folder", id(0x7a2), /^Sent for review$/],
      ["folder-direct", "folder-direct", id(0x7a2), /^Published to Public/],
    ])
      for (const theme of shots ? ["light", "dark"] : ["light"])
        for (const viewport of [LAPTOP, SHORT_PHONE]) {
          const size = sizeOf(viewport);
          const where = `${name} ${size}`;
          const { run, page, toast } = await askedThrough({
            theme,
            viewport,
            way,
            source,
            query,
            options,
          });
          assert.match((await toast.innerText()).trim(), says, where);
          await shot(
            page,
            `toast-asking-${name}-${size}${theme === "dark" ? "-dark" : ""}`,
          );
          await toastLeavesClear(
            page,
            where,
            // Its second line may lie over the modal's sentence: nothing to press there.
            modalEdges(page).slice(0, 3),
          );
          await run.finish();
        }
  },
);

await check(
  "a long refusal on a short phone stays readable and leaves Close clear",
  async () => {
    for (const theme of shots ? ["light", "dark"] : ["light"]) {
      const { run, page, toast } = await askedThrough({
        theme,
        viewport: SHORT_PHONE,
        way: "suggest",
        source: id(0x7e0),
        query: "own=1&",
        options: { approve: "refused-long" },
      });
      const box = await toast.boundingBox();
      assert.match(await toast.innerText(), new RegExp(LONG_REFUSAL));
      // A title and at least three lines: what this picture exists to show.
      assert.ok(box.height > 100, `the toast is ${box.height} tall`);
      console.log(
        `# long refusal, ${theme}: toast y${box.y} to y${box.y + box.height}`,
      );
      const close = modalEdges(page)[0][1];
      assert.ok(!boxesMeet(box, await close.boundingBox()));
      await shot(page, `toast-asking-long-refusal-390x664-${theme}`);
      await run.finish();
    }
  },
);

await check("a refusal's toast stays as long as it takes to read", async () => {
  const shown = async (options) => {
    const { run, toast } = await askedThrough({
      theme: "light",
      viewport: SHORT_PHONE,
      way: "suggest",
      source: id(0x7e0),
      query: "own=1&",
      options,
    });
    const started = Date.now();
    await toast.waitFor({ state: "detached", timeout: 15_000 });
    const lasted = Date.now() - started;
    await run.finish();
    return lasted;
  };
  // Title and sentence are 39 words: 11.7 s at 200 words a minute, under the 12 s it may not pass.
  const long = await shown({ approve: "refused-long" });
  // Thirteen words keep the toaster's own four seconds.
  const short = await shown({ review: { noApprove: true } });
  console.log(`# a long refusal lasted ${long} ms, a short one ${short} ms`);
  assert.ok(long >= 10_000, `a long refusal lasted ${long} ms`);
  assert.ok(long <= 14_000, `a long refusal must still end, ${long} ms`);
  assert.ok(short <= 7_000, `a short one kept to its time, ${short} ms`);
});

await check("a phone keeps the modal's header and Close in place", async () => {
  const run = await open({ role: "admin", viewport: PHONE });
  const { page } = run;
  await openReview(page);
  // By the waiting Approve's way there too: the button that moves focus to the report's tab.
  await page.locator('[data-slot="reviews-open-report"]').click();
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  await page.waitForTimeout(300);
  const scrolled = await page.evaluate(() => {
    const out = [];
    let node = document.querySelector('[data-slot="design-impact-report"]');
    for (; node; node = node.parentElement)
      if (node.scrollTop > 0)
        out.push(`${node.dataset.slot ?? node.tagName} ${node.scrollTop}`);
    return out;
  });
  const within = await page.evaluate(() => {
    const dialog = document.querySelector('[data-slot="managed-reviews"]');
    return dialog ? dialog.scrollTop : -1;
  });
  assert.equal(within, 0, `the modal itself moved: ${scrolled.join(", ")}`);
  await run.finish();
});

// Every other state in both schemes and on a phone.
const drawnBy = (slot) => async (page) => {
  await page.locator(`[data-slot="${slot}"]`).first().waitFor();
};
await shotEverywhere(
  "overview-waiting-filled",
  { role: "admin" },
  async (page) => {
    await reviewRow(page).waitFor();
    await reviewRow(page).scrollIntoViewIfNeeded();
  },
);
await shotEverywhere(
  "overview-waiting-empty",
  { role: "admin", proposals: "empty" },
  async (page) => {
    const empty = page.getByText("Nothing waits for review.");
    await empty.waitFor();
    await empty.scrollIntoViewIfNeeded();
  },
);
await shotEverywhere(
  "overview-waiting-failed",
  { role: "admin", proposals: "failed" },
  async (page) => {
    const failed = page.getByText("The proposals did not load");
    await failed.waitFor();
    await failed.scrollIntoViewIfNeeded();
  },
);
const approveChosen = async (page) => {
  await openReport(page);
  await drawnBy("design-impact-report")(page);
  await page.getByRole("radio", { name: /approve/i }).click();
  await approveSubmit(page).waitFor();
};
/** The pane that scrolls around a node (the entry's from 900 px, the modal's body below that). */
const scrolledToEnd = (locator) =>
  locator.evaluate((node) => {
    let pane = node.parentElement;
    while (!/auto|scroll/.test(getComputedStyle(pane).overflowY))
      pane = pane.parentElement;
    pane.scrollTop = pane.scrollHeight;
    return pane.scrollTop;
  });
/** Whether a decision's landing holds focus, and where it sits in the pane around it. */
const landingSeen = (landing) =>
  landing.evaluate((node) => {
    let pane = node.parentElement;
    while (!/auto|scroll/.test(getComputedStyle(pane).overflowY))
      pane = pane.parentElement;
    const room = pane.getBoundingClientRect();
    const active = document.activeElement;
    return {
      focused: node === active,
      active: `${active?.tagName}[${active?.getAttribute("data-slot") ?? ""}]`,
      top: node.getBoundingClientRect().top,
      paneTop: room.top,
      paneBottom: room.bottom,
      scrollTop: pane.scrollTop,
    };
  });
/** Whether the focused node's ring is drawn whole: inside the pane that clips it. */
const ringWhole = (page) =>
  page.evaluate(() => {
    const node = document.activeElement;
    // How far the widest drawn layer outside the node reaches: its spread.
    const outside = Math.max(
      0,
      ...getComputedStyle(node)
        .boxShadow.split(/,(?![^(]*\))/)
        .filter(
          (layer) =>
            !/inset/.test(layer) && !/^\s*rgba\([^)]*, 0\)/.test(layer),
        )
        .map((layer) =>
          parseFloat(
            layer.replace(/^\s*\S+\([^)]*\)/, "").match(/-?[\d.]+px/g)?.[3] ??
              "0",
          ),
        ),
    );
    let pane = node.parentElement;
    while (getComputedStyle(pane).overflowY === "visible")
      pane = pane.parentElement;
    const box = node.getBoundingClientRect();
    const room = pane.getBoundingClientRect();
    const left = room.left + pane.clientLeft;
    const top = room.top + pane.clientTop;
    const whole =
      box.left - outside >= left - 0.5 &&
      box.top - outside >= top - 0.5 &&
      box.right + outside <= left + pane.clientWidth + 0.5;
    return whole
      ? true
      : `${node.tagName} ${outside}px out at ${box.left},${box.top}; pane from ${left},${top}`;
  });
const assertLanded = (seen, where) => {
  const text = `${where}: ${JSON.stringify(seen)}`;
  assert.ok(seen.focused, `focus is on the landing, ${text}`);
  assert.ok(
    seen.top >= seen.paneTop - 1 && seen.top + 40 <= seen.paneBottom + 1,
    `the landing is in view, ${text}`,
  );
};
/** A close's own focus runs on a timer of nought: held back, the reload ends before it. */
const closeFocusHeldBack = (page, hold) =>
  page.evaluate((ms) => {
    const real = window.setTimeout;
    window.setTimeout = (fn, wait, ...rest) => real(fn, wait || ms, ...rest);
  }, hold);
const reviewReadDelayed = (page, delay) =>
  page.route(`**/api/v1/proposals/${PROPOSAL}/review`, async (route) => {
    await new Promise((done) => setTimeout(done, delay));
    await route.fallback();
  });
const NOTICE = '[data-slot="design-impact-published"]';
const HEADING = '[data-slot="managed-review"] h2';
const FOLDER_HEADING = '[data-slot="managed-folder-review"] h2';
const PROPOSAL_DECISIONS = [
  {
    name: "approve-major",
    options: { role: "admin", impact: "major" },
    word: "Approve and publish",
    gated: true,
    landing: NOTICE,
    status: "approved",
  },
  {
    name: "approve-minor",
    options: { role: "admin" },
    word: "Approve and publish",
    gated: true,
    landing: HEADING,
    status: "approved",
  },
  {
    name: "reject",
    options: { role: "admin" },
    word: "Reject",
    landing: HEADING,
    status: "rejected",
  },
  {
    name: "request-changes",
    options: { role: "admin" },
    word: "Request changes",
    landing: HEADING,
    status: "changes-requested",
  },
  {
    name: "withdraw",
    options: OWN_PROPOSAL,
    word: "Withdraw",
    landing: HEADING,
    status: "withdrawn",
  },
];
const FOLDER_DECISIONS = [
  {
    name: "folder-approve",
    options: { role: "admin" },
    word: "Approve and publish",
    status: "approved",
  },
  {
    name: "folder-reject",
    options: { role: "admin" },
    word: "Reject",
    status: "rejected",
  },
  {
    name: "folder-withdraw",
    options: { role: "owner" },
    word: "Withdraw",
    status: "withdrawn",
  },
];
/** To the decision's confirmation, with the pane at its end, as a reader who went through it. */
const proposalDecisionPrepared = async (page, decision) => {
  if (decision.gated) {
    await openReport(page);
    await page.locator('[data-slot="design-impact-report"]').waitFor();
  } else await openReview(page);
  await page
    .getByRole("radio", { name: new RegExp(`^${decision.word}`) })
    .click();
  const press = page.getByRole("button", {
    name: decision.gated ? /^Approve/ : `${decision.word}…`,
  });
  await press.waitFor();
  await scrolledToEnd(press);
  await press.click();
  return page.getByRole("button", {
    name: decision.gated ? /^Publish version/ : decision.word,
    ...(decision.gated ? {} : { exact: true }),
  });
};
const folderDecisionPrepared = async (page, decision) => {
  await navigationAbsent(page);
  await openFolderRequest(page, "submitted");
  await page
    .getByRole("radio", { name: new RegExp(`^${decision.word}`) })
    .click();
  const press = page.getByRole("button", { name: `${decision.word}…` });
  await press.waitFor();
  await scrolledToEnd(press);
  await press.click();
  return page.getByRole("button", { name: decision.word, exact: true });
};

await check(
  "every decision lands focus on its result, in view, in either order",
  async () => {
    // At every size, so a report lists each one that misses rather than stopping at the first.
    const missed = [];
    const landedOr = async (locator, where) => {
      const seen = await landingSeen(locator);
      try {
        assertLanded(seen, where);
      } catch (error) {
        missed.push(error.message);
      }
    };
    // 768x1024 too: the round-5 log named it among the sizes measured, and no committed check had it.
    const sizes = [
      LANDSCAPE_PHONE,
      { width: 1280, height: 800 },
      ...(shots ? [SHORT_PHONE] : [TABLET]),
    ];
    for (const theme of shots ? ["light", "dark"] : ["light"])
      for (const viewport of sizes) {
        const size = sizeOf(viewport);
        for (const decision of PROPOSAL_DECISIONS) {
          const run = await open({ ...decision.options, theme, viewport });
          const { page } = run;
          const confirm = await proposalDecisionPrepared(page, decision);
          await confirm.click();
          await page
            .locator(
              `[data-slot="managed-review"][data-status="${decision.status}"]`,
            )
            .waitFor();
          await toastSettled(page);
          await landedOr(
            page.locator(decision.landing),
            `${decision.name} ${size} ${theme}`,
          );
          await shot(page, `decided-${decision.name}-${size}-${theme}`);
          await run.finish();
        }
        for (const decision of FOLDER_DECISIONS) {
          const run = await open({ ...decision.options, theme, viewport });
          const { page } = run;
          const confirm = await folderDecisionPrepared(page, decision);
          await confirm.click();
          await page
            .locator(
              `[data-slot="managed-folder-review"][data-status="${decision.status}"]`,
            )
            .waitFor();
          await toastSettled(page);
          await landedOr(
            page.locator(FOLDER_HEADING),
            `${decision.name} ${size} ${theme}`,
          );
          await shot(page, `decided-${decision.name}-${size}-${theme}`);
          await run.finish();
        }
      }
    // The two orders of the confirmation's close and the entry's reload.
    for (const decision of [PROPOSAL_DECISIONS[0], PROPOSAL_DECISIONS[2]]) {
      const where = `${decision.name}`;
      const slow = await open({
        ...decision.options,
        viewport: LANDSCAPE_PHONE,
      });
      const slowConfirm = await proposalDecisionPrepared(slow.page, decision);
      await reviewReadDelayed(slow.page, 400);
      await slowConfirm.click();
      await slow.page
        .locator(
          `[data-slot="managed-review"][data-status="${decision.status}"]`,
        )
        .waitFor();
      await toastSettled(slow.page);
      await landedOr(
        slow.page.locator(decision.landing),
        `${where}, the close first`,
      );
      await slow.finish();
      const late = await open({
        ...decision.options,
        viewport: LANDSCAPE_PHONE,
      });
      const lateConfirm = await proposalDecisionPrepared(late.page, decision);
      await closeFocusHeldBack(late.page, 1500);
      await lateConfirm.click();
      await late.page
        .locator(
          `[data-slot="managed-review"][data-status="${decision.status}"]`,
        )
        .waitFor();
      await late.page.waitForTimeout(1700);
      await landedOr(
        late.page.locator(decision.landing),
        `${where}, the reload first`,
      );
      await late.finish();
    }
    for (const line of missed) console.log(`# missed: ${line}`);
    assert.equal(missed.length, 0, "every landing above");
  },
);

await check(
  "focus lands only after a decision: not on a Retry, nor over a refusal",
  async () => {
    const reviewRead = `**/api/v1/proposals/${PROPOSAL}/review`;
    const retryButton = (page) =>
      page
        .getByRole("dialog")
        .getByRole("button", { name: /try again|retry/i });
    // A read that failed and was tried again decided nothing: the entry takes no focus.
    {
      const run = await open({ role: "admin", viewport: LANDSCAPE_PHONE });
      const { page } = run;
      let failures = 1;
      await page.route(reviewRead, async (route) => {
        if (failures > 0) {
          failures -= 1;
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: "Something failed.",
              code: "internal",
              requestId: "request-1",
            }),
          });
        }
        return route.fallback();
      });
      await reviewRow(page).click();
      await retryButton(page).click();
      await page.locator(HEADING).waitFor();
      await page.waitForTimeout(300);
      const seen = await landingSeen(page.locator(HEADING));
      assert.ok(!seen.focused, `a Retry took focus: ${JSON.stringify(seen)}`);
      run.errors.length = 0; // the failed read is this check's own
      await run.finish();
    }
    // A refusal stays in the confirmation, with focus; the entry is not read again behind it.
    {
      const run = await open({
        role: "admin",
        impact: "major",
        approve: "refused",
        viewport: LANDSCAPE_PHONE,
      });
      const { page } = run;
      await approveChosen(page);
      await approveAndConfirm(page);
      await page.getByText(/Nothing was published/).waitFor();
      await page.waitForTimeout(300);
      assert.ok(
        await page
          .locator('[data-slot="managed-decision"]')
          .evaluate((node) => node.contains(document.activeElement)),
        "focus stays in the dialog that shows the refusal",
      );
      run.errors.length = 0; // the refused answer is this check's own
      await run.finish();
    }
    // A stale decision too; pressing its Reload ends the dialog, so the entry takes focus then.
    {
      const run = await open({
        role: "admin",
        impact: "major",
        approve: "changed",
        viewport: LANDSCAPE_PHONE,
      });
      const { page } = run;
      await approveChosen(page);
      await approveAndConfirm(page);
      const reload = page
        .locator('[data-slot="managed-decision"]')
        .getByRole("button", { name: /reload/i });
      await reload.waitFor();
      await page.waitForTimeout(300);
      assert.ok(
        await page
          .locator('[data-slot="managed-decision"]')
          .evaluate((node) => node.contains(document.activeElement)),
        "focus stays in the dialog that shows the stale decision",
      );
      await reload.click();
      await page.locator('[data-slot="managed-decision"]').waitFor({
        state: "detached",
      });
      await page.waitForFunction(
        (selector) =>
          document.querySelector(selector) === document.activeElement,
        HEADING,
      );
      run.errors.length = 0; // the refused answer is this check's own
      await run.finish();
    }
    // A decision whose reload failed lands when the reload a Retry starts comes back.
    {
      const run = await open({ role: "admin", viewport: LANDSCAPE_PHONE });
      const { page } = run;
      const confirm = await proposalDecisionPrepared(
        page,
        PROPOSAL_DECISIONS[2],
      );
      let failures = 1;
      await page.route(reviewRead, async (route) => {
        if (failures > 0) {
          failures -= 1;
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: "Something failed.",
              code: "internal",
              requestId: "request-1",
            }),
          });
        }
        return route.fallback();
      });
      await confirm.click();
      await retryButton(page).click();
      await page.locator(HEADING).waitFor();
      await page.waitForFunction(
        (selector) =>
          document.querySelector(selector) === document.activeElement,
        HEADING,
      );
      run.errors.length = 0; // the failed read is this check's own
      await run.finish();
    }
    // Someone who moved on while the entry was read again keeps where they went.
    {
      const run = await open({
        role: "admin",
        viewport: { width: 1280, height: 800 },
      });
      const { page } = run;
      const confirm = await proposalDecisionPrepared(
        page,
        PROPOSAL_DECISIONS[2],
      );
      await reviewReadDelayed(page, 800);
      await confirm.click();
      await page.locator('[data-slot="managed-decision"]').waitFor({
        state: "detached",
      });
      await page.waitForTimeout(150);
      await page.keyboard.press("Tab");
      const moved = await page.evaluate(() =>
        document.activeElement?.getAttribute("role"),
      );
      await page
        .locator('[data-slot="managed-review"][data-status="rejected"]')
        .waitFor();
      await page.waitForTimeout(200);
      const seen = await landingSeen(page.locator(HEADING));
      assert.ok(!seen.focused, `taken from ${moved}: ${JSON.stringify(seen)}`);
      await run.finish();
    }
  },
);

await check(
  "by keyboard, a decision's landing shows its ring and leads to its Open links",
  async () => {
    for (const viewport of [LANDSCAPE_PHONE, { width: 1280, height: 800 }]) {
      const size = sizeOf(viewport);
      for (const theme of shots ? ["light", "dark"] : ["light"]) {
        const run = await open({
          role: "admin",
          impact: "major",
          theme,
          viewport,
        });
        const { page } = run;
        await openReport(page);
        await page.locator('[data-slot="design-impact-report"]').waitFor();
        await page.getByRole("radio", { name: /approve/i }).focus();
        await page.keyboard.press("Space");
        const submit = approveSubmit(page);
        await submit.waitFor();
        await tabTo(page, submit);
        await page.keyboard.press("Enter");
        const publish = page.getByRole("button", { name: /^Publish version/ });
        await publish.waitFor();
        await tabTo(page, publish);
        await page.keyboard.press("Enter");
        await page.locator(NOTICE).waitFor();
        await toastSettled(page);
        assertLanded(await landingSeen(page.locator(NOTICE)), size);
        const ring = await focusRing(page);
        assert.ok(
          ring.visible && ring.contrast >= 3,
          `notice ${ring.contrast}`,
        );
        assert.equal(
          await ringWhole(page),
          true,
          `the notice's ring is whole, ${size}`,
        );
        await shot(page, `landing-keyboard-notice-${size}-${theme}`);
        await page.keyboard.press("Tab");
        const next = await page.evaluate((selector) => {
          const node = document.activeElement;
          return {
            inNotice: Boolean(node?.closest(selector)),
            text: node?.textContent?.trim(),
          };
        }, NOTICE);
        assert.deepEqual(
          next,
          { inNotice: true, text: "Open" },
          "the next Tab reaches the notice's first Open",
        );
        await run.finish();
        // A heading takes the same ring.
        const reject = await open({ role: "admin", theme, viewport });
        await openReview(reject.page);
        await reject.page.getByRole("radio", { name: /^Reject/ }).focus();
        await reject.page.keyboard.press("Space");
        const press = reject.page.getByRole("button", { name: "Reject…" });
        await tabTo(reject.page, press);
        await reject.page.keyboard.press("Enter");
        const confirm = reject.page.getByRole("button", {
          name: "Reject",
          exact: true,
        });
        await confirm.waitFor();
        await tabTo(reject.page, confirm);
        await reject.page.keyboard.press("Enter");
        await reject.page
          .locator('[data-slot="managed-review"][data-status="rejected"]')
          .waitFor();
        await toastSettled(reject.page);
        assertLanded(await landingSeen(reject.page.locator(HEADING)), size);
        const onHeading = await focusRing(reject.page, {
          inset: true,
        });
        assert.ok(
          onHeading.visible && onHeading.contrast >= 3,
          `heading ${onHeading.contrast}`,
        );
        assert.equal(
          await ringWhole(reject.page),
          true,
          `the heading's ring is whole, ${size}`,
        );
        await shot(reject.page, `landing-keyboard-reject-${size}-${theme}`);
        await reject.finish();
        // And a folder's.
        const folder = await open({ role: "admin", theme, viewport });
        await navigationAbsent(folder.page);
        await openFolderRequest(folder.page, "submitted");
        await folder.page.getByRole("radio", { name: /^Reject/ }).focus();
        await folder.page.keyboard.press("Space");
        const folderPress = folder.page.getByRole("button", {
          name: "Reject…",
        });
        await tabTo(folder.page, folderPress);
        await folder.page.keyboard.press("Enter");
        const folderConfirm = folder.page.getByRole("button", {
          name: "Reject",
          exact: true,
        });
        await folderConfirm.waitFor();
        await tabTo(folder.page, folderConfirm);
        await folder.page.keyboard.press("Enter");
        await folder.page
          .locator(
            '[data-slot="managed-folder-review"][data-status="rejected"]',
          )
          .waitFor();
        await toastSettled(folder.page);
        assertLanded(
          await landingSeen(folder.page.locator(FOLDER_HEADING)),
          `folder ${size}`,
        );
        const onFolder = await focusRing(folder.page, {
          inset: true,
        });
        assert.ok(
          onFolder.visible && onFolder.contrast >= 3,
          `folder heading ${onFolder.contrast}`,
        );
        assert.equal(
          await ringWhole(folder.page),
          true,
          `the folder heading's ring is whole, ${size}`,
        );
        await shot(folder.page, `landing-keyboard-folder-${size}-${theme}`);
        await folder.finish();
      }
    }
  },
);

await check(
  "the notice is announced as a status, however often it mounts",
  async () => {
    const run = await open({ role: "admin", impact: "major" });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-report"]').waitFor();
    await page.getByRole("radio", { name: /approve/i }).click();
    await page.evaluate((selector) => {
      window.noticeMounts = 0;
      new MutationObserver((records) => {
        for (const record of records)
          for (const added of record.addedNodes)
            if (
              added.nodeType === 1 &&
              (added.matches(selector) || added.querySelector(selector))
            )
              window.noticeMounts += 1;
      }).observe(document.body, { childList: true, subtree: true });
    }, NOTICE);
    await approveAndConfirm(page);
    await page.locator(NOTICE).waitFor();
    await toastSettled(page);
    console.log(
      `# the notice mounted ${await page.evaluate(() => window.noticeMounts)} times around the reload`,
    );
    assert.equal(await page.locator(NOTICE).getAttribute("role"), "status");
    await run.finish();
  },
);

await shotEverywhere(
  "gate-self-approve",
  {
    role: "owner",
    viewer: { author: true, reviewer: true, mayApprove: true },
    review: { author: PEOPLE.dana },
  },
  async (page) => {
    await approveChosen(page);
    await page.locator('[data-slot="reviews-approve-hint"]').waitFor();
  },
);
await shotEverywhere("gate-open", { role: "admin" }, approveChosen);
await shotEverywhere(
  "gate-loading",
  { role: "admin", impact: "hold" },
  async (page) => {
    await openReview(page);
    await page.getByRole("radio", { name: /approve/i }).click();
    await page.locator('[data-slot="reviews-approve-waiting"]').waitFor();
  },
);
await shotEverywhere(
  "report-loading",
  { role: "admin", impact: "hold" },
  async (page) => {
    await openReview(page);
    await reportTab(page).click();
    await page.locator('[data-slot="design-impact-loading"]').waitFor();
  },
);
await shotEverywhere(
  "approve-refused",
  { role: "admin", approve: "refused" },
  async (page) => {
    await approveChosen(page);
    await approveAndConfirm(page);
    await page.getByText(/Nothing was published/).waitFor();
  },
);
// New draft in dark as well; a phone does not offer it (its check above), so no 390 px.
if (shots && (!only || only.test("new-draft-states"))) {
  const started = async (options, reach, name) => {
    const run = await open({
      role: "admin",
      hash: listHash("themes"),
      theme: "dark",
      ...options,
    });
    await newDraft(run.page).first().click();
    await reach(run.page);
    await shot(run.page, `new-draft-${name}-dark-1280`);
    run.api.releaseVersions();
    await run.finish();
  };
  await started(
    { versions: "hold" },
    (page) =>
      page.locator('[data-slot="new-draft-versions-loading"]').waitFor(),
    "loading",
  );
  await started(
    { versions: "failed" },
    (page) => page.locator('[data-slot="new-draft-versions-failed"]').waitFor(),
    "failed",
  );
  await started(
    {},
    async (page) => {
      const version = page.locator('[data-slot="new-draft-version"]');
      await version.waitFor();
      await version.click();
      await page.getByRole("option").nth(1).click();
      await page.locator('[data-slot="new-draft-earlier"]').waitFor();
    },
    "earlier",
  );
  await started(
    { drafts: "refused" },
    async (page) => {
      await page.locator('[data-slot="new-draft-version"]').waitFor();
      await page.locator('[data-slot="new-draft-start"]').click();
      await page.locator('[data-slot="new-draft-refused"]').waitFor();
    },
    "refused",
  );
}
await shotEverywhere("gate-unopened", { role: "admin" }, async (page) => {
  await reviewRow(page).click();
  await page.getByRole("radio", { name: /approve/i }).waitFor();
});
await shotEverywhere(
  "conflict-stale",
  { role: "admin", review: { base: "stale" } },
  async (page) => {
    await openReport(page);
    await drawnBy("design-impact-report")(page);
  },
);
await shotEverywhere(
  "report-no-approve",
  {
    role: "reader",
    viewer: { author: false, reviewer: false, mayApprove: false },
  },
  async (page) => {
    await openReport(page);
    await drawnBy("design-impact-report")(page);
  },
);
await shotEverywhere(
  "read-only-decided",
  { role: "admin", review: { status: "approved" } },
  async (page) => {
    await reviewRow(page).click();
    await page.getByText("Looks right.").first().waitFor();
  },
);
await shotEverywhere(
  "report-no-samples",
  { role: "admin", impact: "no-samples" },
  async (page) => {
    await openReport(page);
    await drawnBy("design-impact-report")(page);
  },
);
await shotEverywhere(
  "report-document",
  { role: "admin", impact: "document" },
  async (page) => {
    await openReport(page);
    await drawnBy("design-impact-report")(page);
  },
);
for (const theme of ["light", "dark"]) {
  if (!shots || (only && !only.test("new-draft-filled"))) continue;
  const run = await open({ role: "owner", hash: listHash("documents"), theme });
  await newDraft(run.page).first().click();
  await run.page.locator('[data-dialog="new-draft"]').waitFor();
  await run.page.waitForTimeout(400);
  await shot(run.page, `new-draft-filled-${theme}-1280`);
  await run.finish();
}

await shotEverywhere(
  "report-long-name",
  {
    role: "admin",
    impact: "long-name",
    proposals: "long",
    title: `Corporate ${LONG}`,
  },
  async (page) => {
    await openReport(page);
    await page.locator('[data-slot="design-impact-sample"]').first().waitFor();
  },
);
await shotEverywhere(
  "overview-waiting-long",
  { role: "admin", proposals: "long" },
  async (page) => {
    await reviewRow(page).waitFor();
    await reviewRow(page).scrollIntoViewIfNeeded();
  },
);

// The report's whole length: a tall window, since the modal scrolls within its own height.
for (const [name, impact, slot] of [
  ["filled", "ready", "design-impact-report"],
  ["major", "major", "design-impact-staying"],
  ["major-small", "major-small", "design-impact-staying"],
  ["contrast", "contrast", "design-impact-contrast-drop"],
  ["capped", "capped", "design-impact-capped"],
  ["document", "document", "design-impact-report"],
])
  for (const theme of ["light", "dark"])
    for (const [label, width] of [
      ["1280", DESKTOP.width],
      ["1024", LAPTOP.width],
      ["390", PHONE.width],
    ]) {
      if (!shots || (only && !only.test(`report-${name}-whole`))) continue;
      const run = await open({
        role: "admin",
        impact,
        theme,
        viewport: { width, height: 3800 },
      });
      await openReport(run.page);
      await run.page.locator(`[data-slot="${slot}"]`).first().waitFor();
      await run.page.addStyleTag({
        content: `[data-slot="managed-reviews"], [data-slot="managed-reviews"] > *,
          [data-slot="reviews-entry"], [data-slot="reviews-side"] {
            height: auto !important; max-height: none !important;
            overflow: visible !important; grid-template-rows: auto !important; }
          [data-slot="managed-reviews"] { position: absolute !important; top: 16px !important;
            left: 50% !important; translate: -50% 0 !important; transform: none !important; }`,
      });
      await shot(run.page, `report-${name}-whole-${theme}-${label}`);
      if (name === "filled" && label === "1280")
        for (const group of ["stories", "documents", "diagrams"])
          await run.page
            .locator(`[data-slot="design-impact-group-${group}"]`)
            .screenshot({
              path: `${shots}/report-sample-${group}-${theme}.png`,
            });
      await run.finish();
    }

await check("long names truncate at 1280, 1024 and 390", async () => {
  for (const [label, viewport] of [
    ["1280", DESKTOP],
    ["1024", LAPTOP],
    ["390", PHONE],
  ]) {
    const run = await open({
      role: "admin",
      impact: "long-name",
      proposals: "long",
      title: `Corporate ${LONG}`,
      viewport,
    });
    const { page } = run;
    await openReport(page);
    await page.locator('[data-slot="design-impact-sample"]').first().waitFor();
    await noSideways(page, `report ${label}`);
    await nothingOverflows(page, `report ${label}`);
    await shot(page, `report-long-name-light-${label}`);
    await run.finish();
  }
});

// ── Keyboard, contrast, motion, phone ────────────────────────────────────────────────────

await check(
  "the whole review by keyboard: tab, open, approve, Escape",
  async () => {
    const run = await open({ role: "admin", impact: "major" });
    const { page, api } = run;
    await tabTo(page, reviewRow(page));
    const onRow = await focusRing(page);
    assert.ok(onRow.visible && onRow.contrast >= 3, `row ${onRow.contrast}`);
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await reportTab(page).waitFor();
    // Tab to the report's tab and open it by arrow, as the tab list reads: What changed, the
    // preview (DG-552), then the report.
    await tabTo(page, page.getByRole("tab", { name: "What changed" }));
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("data-slot") ===
        "design-preview-tab",
    );
    await page.keyboard.press("ArrowRight");
    await page.locator('[data-slot="design-impact-report"]').waitFor();
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-slot"),
      ),
      "design-impact-tab",
    );
    await page.waitForTimeout(250);
    const onTab = await focusRing(page, { inset: true });
    assert.ok(onTab.visible && onTab.contrast >= 3, `tab ${onTab.contrast}`);
    // The radio, then the action, each reached and pressed from the keyboard.
    await tabTo(page, page.getByRole("radio", { name: /approve/i }));
    await page.keyboard.press("Space");
    const submit = approveSubmit(page);
    await submit.waitFor();
    await tabTo(page, submit);
    const onSubmit = await focusRing(page);
    assert.ok(
      onSubmit.visible && onSubmit.contrast >= 3,
      `submit ${onSubmit.contrast}`,
    );
    await page.keyboard.press("Enter");
    // The confirmation takes focus; Escape cancels it and publishes nothing.
    const publish = page.getByRole("button", { name: /^Publish version/ });
    await publish.waitFor();
    await page.keyboard.press("Escape");
    await publish.waitFor({ state: "detached" });
    assert.equal(api.posted.approvals.length, 0, "Escape cancelled");
    await submit.waitFor();
    await page.waitForFunction(() =>
      /^Approve and publish version/.test(
        document.activeElement?.textContent ?? "",
      ),
    );
    await page.keyboard.press("Enter");
    await publish.waitFor();
    await tabTo(page, publish);
    await page.keyboard.press("Enter");
    await page.locator('[data-slot="design-impact-published"]').waitFor();
    assert.equal(api.posted.approvals.length, 1);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await run.finish();
  },
);

const refusedAsking = async (theme, query) => {
  const run = await open({ role: "admin", theme, viewport: DESKTOP });
  const { page } = run;
  await askingWays.suggest.answers(page, ROLES.admin.subject.id);
  await page.route("**/api/v1/proposals", (route) =>
    route.request().method() === "POST"
      ? answerJson(route, 403, {
          error: "You cannot submit this.",
          code: "forbidden",
          requestId: "request-1",
        })
      : route.fallback(),
  );
  await page.goto(
    page.url().replace("?", `?announce=suggest&source=${id(0x7e0)}&${query}`),
  );
  await page.waitForSelector("html[data-harness=ready]");
  await askingWays.suggest.press(page);
  await page.locator("#managed-proposal-error").waitFor();
  await page.waitForTimeout(300);
  return { run, page };
};
for (const theme of ["light", "dark"]) {
  await check(`text contrast is AA on the report, ${theme}`, async () => {
    for (const impact of ["ready", "major", "contrast", "capped"]) {
      const run = await open({ role: "admin", theme, impact });
      const { page } = run;
      await openReport(page);
      await page.locator('[data-slot="design-impact-report"]').waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual(
        await contrastProblems(page, "[role=dialog]"),
        [],
        impact,
      );
      await run.finish();
    }
  });
  await check(`text contrast is AA on a refusal, ${theme}`, async () => {
    for (const viewport of [DESKTOP, PHONE]) {
      const run = await open({
        role: "admin",
        theme,
        impact: "major",
        approve: "refused",
        viewport,
      });
      const { page } = run;
      await approveChosen(page);
      await approveAndConfirm(page);
      await page.getByText(/Nothing was published/).waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual(
        await contrastProblems(page, '[data-slot="managed-decision"]'),
        [],
        "the refusal in the Approve confirm",
      );
      await shot(page, `refusal-approve-${sizeOf(viewport)}-${theme}`);
      console.log(
        `# refusal in Approve's confirm, ${theme} ${sizeOf(viewport)}: ${await inkAgainstGround(
          page.locator('[data-slot="managed-decision"] [role="alert"] p'),
        )}:1`,
      );
      run.errors.length = 0; // the refused answer is this check's own
      await run.finish();
    }
    // The refusal in Suggest changes: the sentence that says why nothing was sent.
    // Publish to Public's own (its footer) needs the Public area's folders, which this page has not.
    for (const [name, query] of [["Suggest changes", ""]]) {
      const { run, page } = await refusedAsking(theme, query);
      assert.deepEqual(
        await contrastProblems(page, '[data-slot="managed-submit"]'),
        [],
        `the refusal in ${name}`,
      );
      await shot(page, `refusal-${name.split(" ")[0].toLowerCase()}-${theme}`);
      console.log(
        `# refusal in ${name}, ${theme}: ${await inkAgainstGround(page.locator("#managed-proposal-error"))}:1`,
      );
      run.errors.length = 0; // the refused answer is this check's own
      await run.finish();
    }
  });
  await check(`text contrast is AA in New draft, ${theme}`, async () => {
    const run = await open({ role: "admin", hash: listHash("themes"), theme });
    await newDraft(run.page).first().click();
    await run.page.locator('[data-slot="new-draft-version"]').waitFor();
    await run.page.waitForTimeout(300);
    assert.deepEqual(
      await contrastProblems(run.page, '[data-dialog="new-draft"]'),
      [],
    );
    await run.finish();
  });
}

await check("at 390 px nothing scrolls sideways, light and dark", async () => {
  for (const theme of ["light", "dark"])
    for (const impact of ["ready", "major", "contrast", "capped", "failed"]) {
      const run = await open({ role: "admin", impact, theme, viewport: PHONE });
      await openReport(run.page);
      await run.page.waitForTimeout(250);
      await noSideways(run.page, `${impact} ${theme}`);
      await nothingOverflows(run.page, `${impact} ${theme}`);
      await run.finish();
    }
});

await check("reduced motion removes the report's motion", async () => {
  const run = await open({
    role: "admin",
    impact: "hold",
    reducedMotion: "reduce",
  });
  const { page, api } = run;
  await openReport(page);
  const moving = await page.evaluate(
    () =>
      [...document.querySelectorAll('[data-slot="design-impact-loading"] *')]
        .map((node) => getComputedStyle(node))
        .filter(
          (style) =>
            style.animationName !== "none" &&
            parseFloat(style.animationDuration) > 0.05,
        ).length,
  );
  assert.equal(moving, 0, "no skeleton shimmer");
  api.release();
  await page.locator('[data-slot="design-impact-report"]').waitFor();
  await run.finish();
});

await browser.close();
await server.close();
if (failed) process.exit(1);
console.log("# design review browser: all checks passed");
