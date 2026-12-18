import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  RenderJobError,
  renderReadScope,
} from "../../server/managed/render-jobs.mjs";
import {
  DESIGN_PICTURE_PAGES,
  createStoryExports,
  designPicturePageUrl,
} from "../../server/managed/story-exports.mjs";

// DG-552 part 2: a design draft's sample drawn in that draft by the render service. Fake preview,
// manifests, references, grants and service; the real export planning, grant manifest and cache.

const fixture = JSON.parse(
  await readFile(
    new URL(
      "../../tests/fixtures/story-player/print-plan-parity.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const STORY = fixture.manifest.story;
const STORY_PUB = fixture.manifest.publicationId;
const ORIGIN = "https://atlas.example.test";
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(32, 1)]);

const DRAFT = "d0000000-0000-4000-8000-000000000001";
const DESIGN = "d0000000-0000-4000-8000-000000000002";
const DIAGRAM = "d0000000-0000-4000-8000-000000000003";
const DIAGRAM_PUB = "d0000000-0000-4000-8000-000000000004";
const DOC = "d0000000-0000-4000-8000-000000000005";
const DOC_REV = "d0000000-0000-4000-8000-000000000006";
const EMBED_PUB = "d0000000-0000-4000-8000-000000000007";
const INNER_DOC = "d0000000-0000-4000-8000-000000000008";
const INNER_REV = "d0000000-0000-4000-8000-000000000009";
const IMAGE_DOC = "d0000000-0000-4000-8000-00000000000a";
const IMAGE_REV = "d0000000-0000-4000-8000-00000000000b";
const TEMPLATE_PUB = "d0000000-0000-4000-8000-00000000000c";
const EMBED_REV = "d0000000-0000-4000-8000-00000000000d";
const IMAGE_ASSET = "d0000000-0000-4000-8000-00000000000e";
const ART = "a".repeat(64);
const STORY_ART = "b".repeat(64);

const person = () => ({ id: randomUUID(), objectId: randomUUID() });

const sample = (kind, documentId, version) => ({
  kind,
  documentId,
  title: `A ${kind}`,
  publicationId: null,
  follows: true,
  ...version,
});

/** The draft's preview: one design, its theme, and the samples `samples` lists. */
function previewOf({
  kind = "theme",
  contract = null,
  colour = "#123456",
  samples,
}) {
  return {
    documentId: DRAFT,
    package: null,
    advice: null,
    designs: [
      {
        kind,
        name: "proposed",
        documentId: DESIGN,
        manifest: { name: "proposed", colour },
        theme: "t1",
        contract,
        samples,
      },
    ],
    themes: [
      {
        id: "t1",
        publicationId: null,
        theme: {
          name: "proposed",
          colors: { accent: colour },
          artwork: { mark: { image: `sha256:${ART}` }, gone: null },
        },
      },
    ],
    omitted: 0,
    chosenSamples: [],
    maySetSamples: true,
  };
}

const DIAGRAM_SAMPLE = sample("diagram", DIAGRAM, {
  publicationId: DIAGRAM_PUB,
  revisionId: randomUUID(),
});
const DOC_SAMPLE = sample("doc", DOC, { revisionId: DOC_REV });
const STORY_SAMPLE = sample("story", STORY, {
  publicationId: STORY_PUB,
  revisionId: fixture.manifest.revisionId,
});

/** A document's live references: an embed, an include with one of its own, and an image. */
const docReferences = () => ({
  view: "live",
  documentId: DOC,
  revisionId: DOC_REV,
  publicationId: null,
  embeds: [
    {
      directive: 0,
      name: "diagram",
      reference: "ws/one",
      status: "published",
      target: {
        documentId: DIAGRAM,
        kind: "diagram",
        title: "One",
        revisionId: EMBED_REV,
        publicationId: EMBED_PUB,
      },
    },
    {
      directive: 1,
      name: "include",
      reference: "ws/inner",
      status: "draft",
      target: {
        documentId: INNER_DOC,
        kind: "doc",
        title: "Inner",
        revisionId: INNER_REV,
        publicationId: null,
      },
      embeds: [
        {
          directive: 0,
          name: "diagram",
          reference: "ws/hidden",
          status: "restricted",
        },
      ],
    },
  ],
  images: [
    {
      reference: "ws/picture",
      status: "draft",
      target: {
        documentId: IMAGE_DOC,
        kind: "image",
        title: "Picture",
        revisionId: IMAGE_REV,
        publicationId: null,
      },
      image: { assetId: IMAGE_ASSET },
    },
  ],
});

function setup({
  preview = () => previewOf({ samples: [DIAGRAM_SAMPLE] }),
  answer,
  references = {},
} = {}) {
  const previewReads = [];
  const referenceReads = [];
  const manifestReads = [];
  const minted = [];
  const ended = [];
  const jobs = [];
  const logs = [];
  const exports = createStoryExports({
    manifests: {
      manifest: async ({ actor, documentId, view, revisionId }) => {
        manifestReads.push({ actor: actor.id, documentId, view, revisionId });
        if (documentId !== STORY) throw new StoreError("not-found");
        return {
          ...structuredClone(fixture.manifest),
          template: {
            name: "corporate",
            version: "1.0.0",
            publicationId: TEMPLATE_PUB,
          },
        };
      },
    },
    presentationContracts: {
      contract: async () => ({
        publicationId: TEMPLATE_PUB,
        theme: {
          effective: { artwork: { mark: { image: `sha256:${STORY_ART}` } } },
        },
      }),
    },
    draftPreviews: {
      draftPreview: async ({ actor, documentId }) => {
        previewReads.push({ actor: actor.id, documentId });
        return preview(previewReads.length);
      },
    },
    references: {
      revisionReferences: async (input) => {
        referenceReads.push(input);
        return docReferences();
      },
      publicationReferences: async (input) => {
        referenceReads.push(input);
        return { ...docReferences(), publicationId: input.publicationId };
      },
      ...references,
    },
    renderGrants: {
      origin: ORIGIN,
      mint: ({ jobId, actor, manifest, revisionId }) => {
        minted.push({ actor: actor.id, manifest, revisionId });
        return { grant: `grant-${jobId}`, expiresAt: Date.now() + 60_000 };
      },
      end: (jobId) => ended.push(jobId),
    },
    renderService: {
      run: async (job) => {
        jobs.push(job);
        if (answer) return answer(job, jobs.length);
        if (job.kind === "pdf") return { pdf: PDF, pageCount: 1 };
        return {
          pages: [
            {
              index: 0,
              scene: "figure",
              kind: "slide",
              png: Buffer.from(`png-${jobs.length}`),
              width: job.width,
              height: Math.round((job.width * 9) / 16),
            },
          ],
        };
      },
    },
    logger: (entry) => logs.push(entry),
  });
  return {
    exports,
    previewReads,
    referenceReads,
    manifestReads,
    minted,
    ended,
    jobs,
    logs,
  };
}

const ask = (actor, extra = {}) => ({
  actor,
  draftId: DRAFT,
  designId: DESIGN,
  sampleId: DIAGRAM,
  theme: "light",
  ...extra,
});

const failsWith = (code, status) => (error) => {
  assert.ok(error instanceof RenderJobError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.status, status);
  return true;
};

test("a diagram sample: the draft's page, a grant for exactly the sample, the draft and its artwork; kept", async () => {
  const s = setup();
  const actor = person();
  const first = await s.exports.designPicture(ask(actor, { width: 960 }));
  assert.equal(first.hit, false);
  assert.equal(first.pages.length, 1);
  assert.equal(s.jobs.length, 1);
  assert.equal(
    s.jobs[0].pageUrl,
    designPicturePageUrl({
      draftId: DRAFT,
      designId: DESIGN,
      sampleId: DIAGRAM,
      theme: "light",
    }),
  );
  assert.equal(s.jobs[0].kind, "png");
  assert.equal(s.jobs[0].width, 960);
  assert.deepEqual(renderReadScope(s.minted[0].manifest), {
    story: DIAGRAM,
    publications: [DIAGRAM_PUB],
    revisions: [],
    artwork: [ART],
    designDraft: DRAFT,
  });
  assert.equal(s.minted[0].revisionId, undefined);
  assert.deepEqual(s.ended.length, 1);
  // Read before drawing and again after it, as the person.
  assert.deepEqual(
    s.previewReads.map((read) => read.actor),
    [actor.id, actor.id],
  );
  assert.equal(s.referenceReads.length, 0, "a diagram reads no references");

  const again = await s.exports.designPicture(ask(actor, { width: 960 }));
  assert.equal(again.hit, true);
  assert.equal(s.jobs.length, 1, "kept: no second job");
  assert.equal(s.previewReads.length, 3, "a kept picture is read again first");

  await s.exports.designPicture(ask(actor, { width: 960, theme: "dark" }));
  await s.exports.designPicture(ask(person(), { width: 960 }));
  assert.equal(s.jobs.length, 3, "another scheme or person is its own job");
  assert.match(s.jobs[1].pageUrl, /&theme=dark$/);
  assert.equal(s.logs.at(-1).event, "design-picture");
  assert.equal(s.logs.at(-1).outcome, "ok");
});

test("a document sample: its references read live as the person; the grant reads what they resolve", async () => {
  const s = setup({
    preview: () =>
      previewOf({ kind: "document-design", samples: [DOC_SAMPLE] }),
    answer: (job) =>
      job.kind === "pdf"
        ? { pdf: PDF, pageCount: 42 }
        : {
            pages: [0, 1].map((index) => ({
              index,
              scene: "document",
              kind: "slide",
              png: Buffer.from(`page-${index}`),
              width: job.width,
              height: 100,
            })),
          },
  });
  const actor = person();
  const pictures = await s.exports.designPicture(
    ask(actor, { sampleId: DOC, width: 640 }),
  );
  assert.equal(pictures.pages.length, 2);
  assert.deepEqual(s.referenceReads[0], {
    actor,
    documentId: DOC,
    revisionId: DOC_REV,
    view: "live",
  });
  assert.deepEqual(renderReadScope(s.minted[0].manifest), {
    story: DOC,
    publications: [EMBED_PUB],
    revisions: [
      `${DOC}/${DOC_REV}`,
      `${IMAGE_DOC}/${IMAGE_REV}`,
      `${INNER_DOC}/${INNER_REV}`,
    ].sort(),
    artwork: [ART],
    references: [`${DOC}/${DOC_REV}`],
    designDraft: DRAFT,
  });

  // A PDF of every page, no record, never kept.
  const pdf = await s.exports.designPicture(
    ask(actor, { sampleId: DOC, kind: "pdf" }),
  );
  assert.equal(pdf.pageCount, 42);
  assert.equal(pdf.pdf, PDF);
  assert.equal(pdf.filename, "a-doc-proposed.pdf");
  assert.equal(s.jobs.at(-1).kind, "pdf");
  assert.equal(s.jobs.at(-1).width, undefined);
  await s.exports.designPicture(ask(actor, { sampleId: DOC, kind: "pdf" }));
  assert.equal(s.jobs.length, 3, "a PDF is drawn each time");
});

test("a document sample read through its publication reads published targets only", async () => {
  const PUB = randomUUID();
  const s = setup({
    preview: () =>
      previewOf({
        kind: "document-design",
        samples: [{ ...DOC_SAMPLE, publicationId: PUB }],
      }),
    answer: (job) => ({
      pages: [
        {
          index: 0,
          scene: "document",
          kind: "slide",
          png: Buffer.from("p"),
          width: job.width,
          height: 1,
        },
      ],
    }),
  });
  await s.exports.designPicture(ask(person(), { sampleId: DOC }));
  assert.deepEqual(s.referenceReads[0].publicationId, PUB);
  const scope = renderReadScope(s.minted[0].manifest);
  assert.deepEqual(scope.publications, [EMBED_PUB, PUB].sort());
  assert.deepEqual(scope.revisions, []);
  assert.deepEqual(scope.references, [PUB]);
});

test("a story sample: its plan read as the person; the draft's artwork joins its own design's", async () => {
  const contract = { kinds: [] };
  const s = setup({
    preview: () =>
      previewOf({ kind: "story-template", contract, samples: [STORY_SAMPLE] }),
    answer: (job) => ({
      pages: fixture.pages.map((page, index) => ({
        index,
        scene: page.key,
        kind: page.kind,
        png: Buffer.from(`s-${index}`),
        width: job.width,
        height: 1,
      })),
    }),
  });
  const actor = person();
  const pictures = await s.exports.designPicture(
    ask(actor, { sampleId: STORY }),
  );
  assert.equal(pictures.pages.length, fixture.pages.length);
  assert.ok(fixture.pages.length <= DESIGN_PICTURE_PAGES);
  assert.deepEqual(s.manifestReads[0], {
    actor: actor.id,
    documentId: STORY,
    view: "publication-live",
    revisionId: undefined,
  });
  const scope = renderReadScope(s.minted[0].manifest);
  assert.equal(scope.designDraft, DRAFT);
  assert.deepEqual(scope.artwork, [ART, STORY_ART].sort());
  assert.ok(scope.publications.includes(STORY_PUB));
  assert.ok(scope.publications.includes(TEMPLATE_PUB));

  // A story never published is drawn as the revision the preview names, under a revision grant.
  const head = sample("story", STORY, {
    revisionId: fixture.manifest.revisionId,
  });
  const draft = setup({
    preview: () =>
      previewOf({ kind: "story-template", contract, samples: [head] }),
    answer: (job) => ({
      pages: fixture.pages.map((page, index) => ({
        index,
        scene: page.key,
        kind: page.kind,
        png: Buffer.from(`s-${index}`),
        width: job.width,
        height: 1,
      })),
    }),
  });
  await draft.exports.designPicture(ask(actor, { sampleId: STORY }));
  assert.equal(draft.manifestReads[0].view, "revision-live");
  assert.equal(draft.manifestReads[0].revisionId, fixture.manifest.revisionId);
  assert.equal(draft.minted[0].revisionId, fixture.manifest.revisionId);
});

test("refused: no preview, an unlisted design or sample, a story design without a contract, a key", async () => {
  const refused = setup({
    preview: () => {
      throw new StoreError("not-found");
    },
  });
  await assert.rejects(
    refused.exports.designPicture(ask(person())),
    failsWith("not-found", 404),
  );
  const s = setup();
  await assert.rejects(
    s.exports.designPicture(ask(person(), { designId: randomUUID() })),
    failsWith("not-found", 404),
  );
  await assert.rejects(
    s.exports.designPicture(ask(person(), { sampleId: DOC })),
    failsWith("not-found", 404),
  );
  const story = setup({
    preview: () =>
      previewOf({ kind: "story-template", samples: [STORY_SAMPLE] }),
  });
  await assert.rejects(
    story.exports.designPicture(ask(person(), { sampleId: STORY })),
    failsWith("not-found", 404),
  );
  const key = { ...person(), credential: { kind: "api-key" } };
  await assert.rejects(
    s.exports.designPicture(ask(key)),
    failsWith("not-found", 404),
  );
  assert.equal(s.previewReads.length, 2, "a key is refused before any read");
  assert.equal(
    (await s.exports.designPicture(ask(key, { apiKey: true }))).hit,
    false,
  );
  assert.equal(refused.jobs.length + story.jobs.length, 0);
  assert.equal(s.jobs.length, 1);
});

test("invalid requests are 400 before any read", async () => {
  const s = setup();
  for (const extra of [
    { draftId: DRAFT.toUpperCase() },
    { designId: "nope" },
    { sampleId: undefined },
    { theme: "sepia" },
    { kind: "svg" },
    { width: 100 },
    { width: 4000 },
    { width: 640.5 },
  ]) {
    await assert.rejects(
      s.exports.designPicture(ask(person(), extra)),
      failsWith("invalid-request", 400),
      JSON.stringify(extra),
    );
  }
  assert.equal(s.previewReads.length, 0);
});

test("a draft changed or access lost while drawing sends nothing and keeps nothing", async () => {
  const changed = setup({
    preview: (read) =>
      previewOf({
        samples: [DIAGRAM_SAMPLE],
        colour: read === 2 ? "#654321" : "#123456",
      }),
  });
  const actor = person();
  await assert.rejects(
    changed.exports.designPicture(ask(actor)),
    (error) =>
      error instanceof StoreError && error.code === "export-parts-changed",
  );
  await changed.exports.designPicture(ask(actor));
  assert.equal(changed.jobs.length, 2, "nothing was kept from the first job");

  // A document whose references resolve otherwise once drawn (a part withdrawn meanwhile).
  let referenceReads = 0;
  const moved = setup({
    preview: () =>
      previewOf({ kind: "document-design", samples: [DOC_SAMPLE] }),
    references: {
      revisionReferences: async () => {
        referenceReads += 1;
        const answer = docReferences();
        if (referenceReads === 2) answer.embeds[0].status = "restricted";
        return answer;
      },
    },
    answer: (job) => ({
      pages: [
        {
          index: 0,
          scene: "document",
          kind: "slide",
          png: Buffer.from("d"),
          width: job.width,
          height: 1,
        },
      ],
    }),
  });
  await assert.rejects(
    moved.exports.designPicture(ask(person(), { sampleId: DOC })),
    (error) =>
      error instanceof StoreError && error.code === "export-parts-changed",
  );

  const lost = setup({
    preview: (read) => {
      if (read === 2) throw new StoreError("not-found");
      return previewOf({ samples: [DIAGRAM_SAMPLE] });
    },
  });
  await assert.rejects(
    lost.exports.designPicture(ask(person())),
    failsWith("not-found", 404),
  );
});

test("concurrent asks share one job; a service answering other pages is render-failed", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const s = setup({
    answer: async (job) => {
      await gate;
      return {
        pages: [
          {
            index: 0,
            scene: "figure",
            kind: "slide",
            png: Buffer.from("one"),
            width: job.width,
            height: 1,
          },
        ],
      };
    },
  });
  const actor = person();
  const both = Promise.all([
    s.exports.designPicture(ask(actor)),
    s.exports.designPicture(ask(actor)),
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  const [one, two] = await both;
  assert.equal(s.jobs.length, 1);
  assert.equal(one.pages, two.pages);

  const wrong = setup({
    answer: (job) => ({
      pages: [
        {
          index: 0,
          scene: "document",
          kind: "slide",
          png: Buffer.from("x"),
          width: job.width,
          height: 1,
        },
      ],
    }),
  });
  await assert.rejects(
    wrong.exports.designPicture(ask(person())),
    failsWith("render-failed", 500),
  );
  const tooMany = setup({
    preview: () =>
      previewOf({ kind: "document-design", samples: [DOC_SAMPLE] }),
    answer: (job) => ({
      pages: Array.from({ length: DESIGN_PICTURE_PAGES + 1 }, (_, index) => ({
        index,
        scene: "document",
        kind: "slide",
        png: Buffer.from("x"),
        width: job.width,
        height: 1,
      })),
    }),
  });
  await assert.rejects(
    tooMany.exports.designPicture(ask(person(), { sampleId: DOC })),
    failsWith("render-failed", 500),
  );
});
