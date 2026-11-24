/**
 * DG-228 D4 harness fixtures: the server answers the template UI reads, built from the pilot
 * story and the workspace template. Plain data, shared by the harness page (main.tsx) and the
 * browser test (scripts/tests/story-template-browser.mjs), which first checks every answer
 * against the contract (`managedValidator`).
 *
 * The template versions the page compares (`corporateAt100`, `corporateTest110`) are the core
 * samples (tests/fixtures/presentation-contract/corporate-sample-versions.mjs), so the case runs
 * under every pack; only the pilot story comes from the active pack's checks.
 */

export const id = (n) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const STORY = id(1);
export const LINKED = id(2);
export const TEMPLATE = id(3);
export const PUB_10 = id(10);
export const PUB_11 = id(11);
export const PROPOSAL = id(20);
export const REVIEW_A = id(21);
export const REVIEW_B = id(22);
export const AT = "2026-11-07T09:30:00.000Z";
export const LONG_TITLE =
  "A quarterly review for the board whose title goes on long enough to need truncating in every list it appears in";

const pin = (text, version) =>
  text.replace(
    /^template: (.*)$/m,
    `template: $1\ntemplate-version: ${version}`,
  );

/** The story: the pilot pinned to 1.0.0 with a shared section from a second story. */
export function storyText(pilotText) {
  const routeStops = [...pilotText.matchAll(/^--- \{#([\w-]+)/gm)]
    .map((m) => m[1])
    .filter((s) => !/appendix|reason|cost|estate|paths/.test(s));
  return pin(
    pilotText.replace(
      /^title: .*$/m,
      (line) =>
        `${line}\nstory:\n  sections:\n    - link: ws/${LINKED}#se-gov\n      id: in-governance\n      title: "Governance"\n      exits: {}\n  routes:\n    - title: Pitch\n      id: rt-pitch\n      default: true\n      stops: [${[...routeStops, "in-governance"].join(", ")}]`,
    ),
    "1.0.0",
  );
}

/** The shared section's story: the pilot's opening slides, pinned to 1.1.0. */
export function linkedText(pilotText) {
  const end = pilotText.indexOf("--- {#s-layer");
  return pin(pilotText.slice(0, end), "1.1.0");
}

/** A story of 20 slides (the pilot and five more) for the inbox's migration list. */
export function longStoryText(pilotText) {
  const extra = Array.from(
    { length: 5 },
    (_, i) =>
      `--- {#s-extra-${i + 1} layout=title-content}\n# ${i === 0 ? LONG_TITLE : `Extra slide ${i + 1}`}\n\nBody.\n`,
  ).join("\n");
  return `${pilotText}\n${extra}`;
}

const ref = (version, publicationId, publicationNumber) => ({
  version,
  publicationId,
  publicationNumber,
  publishedAt: AT,
});
const change = {
  version: "1.1.0",
  publicationId: PUB_11,
  publishedAt: AT,
  step: "minor",
  summary:
    "The cover's title sits lower to leave room for a two-line subtitle on every opening slide.",
};

/** GET /stories/{id}/template for the story (pinned 1.0.0) and the linked one (pinned 1.1.0). */
export const panels = {
  [STORY]: {
    documentId: STORY,
    template: "corporate",
    templateDocument: { documentId: TEMPLATE, title: "Corporate slides" },
    mode: "pinned",
    resolved: ref("1.0.0", PUB_10, 1),
    latest: ref("1.1.0", PUB_11, 2),
    step: "minor",
    changes: [change],
    migration: null,
  },
  [LINKED]: {
    documentId: LINKED,
    template: "corporate",
    templateDocument: { documentId: TEMPLATE, title: "Corporate slides" },
    mode: "pinned",
    resolved: ref("1.1.0", PUB_11, 2),
    latest: ref("1.1.0", PUB_11, 2),
    step: null,
    changes: [],
    migration: null,
  },
};

const problem = (message) => ({
  severity: "error",
  message,
  stage: "template",
});

/** The migration's problems: the story as a whole, then each of its 20 slides. */
export function migrationDetail(pilotText) {
  const slides = [
    ...longStoryText(pilotText).matchAll(/^--- \{#([\w-]+)/gm),
  ].map((m) => m[1]);
  const groups = [
    {
      slide: null,
      diagnostics: [
        problem("Kind customer-pitch was removed from the template."),
      ],
    },
    ...slides.map((slide, i) => ({
      slide,
      diagnostics: Array.from({ length: (i % 3) + 1 }, (_, n) =>
        problem(
          n === 0
            ? `Layout ${i % 2 ? "title-content" : "cover"} has no region body in 2.0.0; its text would not show.`
            : `Region title is longer than the ${40 + n} characters the new layout allows.`,
        ),
      ),
    })),
  ];
  const shown = groups.reduce((sum, g) => sum + g.diagnostics.length, 0);
  return {
    documentId: STORY,
    revisionId: id(30),
    publicationId: id(31),
    template: "corporate",
    version: "2.0.0",
    previousVersion: "1.1.0",
    createdAt: AT,
    valid: false,
    diagnosticTotal: shown + 60,
    slides: groups,
  };
}

/** The inbox: a newer version and a major migration for one story, and one for another. */
export function inboxEntries(pilotText) {
  const detail = migrationDetail(pilotText);
  const template = {
    kind: "story-template",
    documentId: TEMPLATE,
    title: "Corporate slides",
    name: "corporate",
    version: "1.1.0",
    step: "minor",
    publicationId: PUB_11,
    publicationNumber: 2,
  };
  return [
    {
      id: id(40),
      event: "template-migration",
      createdAt: AT,
      read: false,
      document: { documentId: STORY, title: LONG_TITLE },
      template: {
        ...template,
        version: "2.0.0",
        step: "major",
        publicationId: detail.publicationId,
        publicationNumber: 3,
      },
      migration: {
        valid: false,
        diagnosticTotal: detail.diagnosticTotal,
        slides: 20,
      },
    },
    {
      id: id(41),
      event: "template-published",
      createdAt: "2026-11-06T09:30:00.000Z",
      read: false,
      document: { documentId: STORY, title: LONG_TITLE },
      template,
    },
    {
      id: id(42),
      event: "template-published",
      createdAt: "2026-11-05T09:30:00.000Z",
      read: true,
      document: { documentId: LINKED, title: "Governance in practice" },
      template,
    },
  ];
}

/**
 * GET /proposals/{id}/template-review: the author chose three stories; the reviewer may not
 * read one, so the answer holds two (the left-out one is not replaced).
 */
export function proposalReview() {
  const cover = (message) => ({
    slide: "s-cover",
    diagnostics: [problem(message)],
  });
  return {
    proposalId: PROPOSAL,
    template: "corporate",
    currentVersion: "1.0.0",
    proposedVersion: "1.1.0",
    step: "minor",
    chosen: true,
    stories: [
      {
        documentId: REVIEW_A,
        revisionId: id(23),
        title: LONG_TITLE,
        pinned: false,
        current: { valid: true, diagnosticTotal: 0, slides: [] },
        proposed: {
          valid: false,
          diagnosticTotal: 1,
          slides: [
            cover(
              "Region title is longer than the 60 characters the cover allows.",
            ),
          ],
        },
      },
      {
        documentId: REVIEW_B,
        revisionId: id(24),
        title: "Governance in practice",
        pinned: true,
        current: { valid: true, diagnosticTotal: 0, slides: [] },
        proposed: { valid: true, diagnosticTotal: 0, slides: [] },
      },
    ],
  };
}
