/**
 * DG-226: the print page's plan (`src/story-player/print/print-plan.ts`), a pure function of the
 * session manifest: one route (the default unless `route` names another), in order, shared sections expanded, hidden scenes
 * (off the default route) excluded, slides at their last beat (fragments collapsed), native scenes
 * as static fallbacks, unreadable scenes as placeholders without a title, and the headings the
 * PDF's bookmarks come from.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { planPrintPages, finalBeat, headingLevels, lostSlide, PrintPlanError } =
  (
    await runnerImport(`${root}src/story-player/print/print-plan.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const STORY = "11111111-1111-4111-8111-111111111111";

const readable = (id, type, extra = {}) => ({
  id,
  status: "ok",
  type,
  title: `Title of ${id}`,
  capabilities: ["show"],
  documentId: STORY,
  revisionId: "rev-1",
  ...extra,
});

/** A story with every page kind, a hidden slide, a shared section and a second named route. */
function manifest() {
  return {
    story: STORY,
    title: "Print story",
    revisionId: "rev-1",
    resolvedAt: "2026-11-06T00:00:00.000Z",
    scenes: [
      readable("s-cover", "slide"),
      readable("s-build", "slide", { beats: 4 }),
      readable("s-hidden", "slide"),
      readable("s-arch", "diagram", { documentId: "doc-diagram" }),
      { id: "s-secret", status: "restricted", fallback: "Ask the owner." },
      readable("s-noshow", "image", { capabilities: [] }),
      readable("in-plat/s-one", "slide", {
        beats: 2,
        documentId: "doc-plat",
        fallback: "The platform story's own words.",
      }),
      readable("in-plat/in-inner/s-two", "demo", { documentId: "doc-inner" }),
      readable("in-plat/s-three", "video", { documentId: "doc-plat" }),
      readable("s-end", "document-excerpt"),
      readable("s-alt", "slide"),
    ],
    sections: [
      {
        id: "in-plat",
        status: "ok",
        title: "Platform",
        parent: null,
        scenes: ["in-plat/s-one", "in-plat/in-inner", "in-plat/s-three"],
        details: [],
        complete: null,
        documentId: "doc-plat",
        revisionId: "rev-p",
      },
      {
        id: "in-plat/in-inner",
        status: "ok",
        title: "Inner",
        parent: "in-plat",
        scenes: ["in-plat/in-inner/s-two"],
        details: [],
        complete: null,
        documentId: "doc-inner",
        revisionId: "rev-i",
      },
      { id: "in-gone", status: "withdrawn", fallback: "" },
    ],
    routes: [
      {
        id: "rt-short",
        title: "Short",
        default: false,
        stops: ["s-alt", "s-hidden", "s-cover"],
      },
      {
        id: "default",
        title: "",
        default: true,
        stops: [
          "s-cover",
          "s-build",
          "s-arch",
          "s-secret",
          "s-noshow",
          "in-plat",
          "in-gone",
          "s-end",
        ],
      },
    ],
    connections: [],
    diagnostics: [],
  };
}

const shape = (pages) =>
  pages.map((p) => [p.index, p.key, p.kind, p.title, p.sections]);

test("the default route only, in order, sections expanded, hidden and other routes left out", () => {
  const pages = planPrintPages(manifest());
  assert.deepEqual(shape(pages), [
    [0, "s-cover", "slide", "Title of s-cover", []],
    [1, "s-build", "slide", "Title of s-build", []],
    [2, "s-arch", "static-fallback", "Title of s-arch", []],
    [3, "s-secret", "placeholder", null, []],
    [4, "s-noshow", "placeholder", null, []],
    [5, "in-plat/s-one", "slide", "Title of in-plat/s-one", ["Platform"]],
    [
      6,
      "in-plat/in-inner/s-two",
      "static-fallback",
      "Title of in-plat/in-inner/s-two",
      ["Inner"],
    ],
    [7, "in-plat/s-three", "static-fallback", "Title of in-plat/s-three", []],
    [8, "in-gone", "placeholder", null, []],
    [9, "s-end", "static-fallback", "Title of s-end", []],
  ]);
  const keys = pages.map((p) => p.key);
  assert.ok(
    !keys.includes("s-hidden"),
    "a hidden slide is off the default route",
  );
  assert.ok(!keys.includes("s-alt"), "a named route's own stop is not printed");
  // Each section title's source story, in the same order.
  assert.deepEqual(
    pages.map((p) => p.sectionSources),
    [[], [], [], [], [], ["doc-plat"], ["doc-inner"], [], [], []],
  );
});

test("slides are drawn at their last beat: every fragment shows", () => {
  const pages = planPrintPages(manifest());
  const beat = (key) => pages.find((p) => p.key === key).beat;
  assert.equal(beat("s-cover"), 0, "one position: beat 0");
  assert.equal(beat("s-build"), 3, "four positions: beat 3");
  assert.equal(beat("in-plat/s-one"), 1);
  assert.equal(finalBeat(undefined), 0);
  assert.equal(finalBeat(1), 0);
  assert.equal(finalBeat(5), 4);
  assert.equal(finalBeat(Number.NaN), 0);
});

test("a placeholder page carries nothing of the unreadable source, only the author's fallback", () => {
  const pages = planPrintPages(manifest());
  const secret = pages.find((p) => p.key === "s-secret");
  assert.equal(secret.title, null);
  assert.equal("scene" in secret, false);
  assert.deepEqual(secret.placeholder, {
    id: "s-secret",
    status: "restricted",
    fallback: "Ask the owner.",
  });
  // A readable scene the manifest does not let the stage show is the same restricted card.
  const noshow = pages.find((p) => p.key === "s-noshow");
  assert.deepEqual(noshow.placeholder, {
    id: "s-noshow",
    status: "restricted",
    fallback: "",
  });
  assert.equal(noshow.title, null);
  // An unreadable section is one placeholder page, without its title either.
  const gone = pages.find((p) => p.key === "in-gone");
  assert.equal(gone.placeholder.status, "withdrawn");
  assert.deepEqual(gone.sections, []);
});

test("each key prints once, and a story without a default route has nothing to print", () => {
  const twice = manifest();
  twice.routes[1].stops = ["s-cover", "s-cover", "s-end"];
  assert.deepEqual(
    planPrintPages(twice).map((p) => p.key),
    ["s-cover", "s-end"],
  );
  const none = manifest();
  none.routes = none.routes.map((r) => ({ ...r, default: false }));
  assert.throws(
    () => planPrintPages(none),
    (error) =>
      error instanceof PrintPlanError && error.code === "no-default-route",
  );
});

test("a named route prints that route's stops, in its order; an unknown route has nothing to print (owner decision 2026-11-20)", () => {
  const pages = planPrintPages(manifest(), { route: "rt-short" });
  assert.deepEqual(
    pages.map((p) => [p.key, p.kind]),
    [
      ["s-alt", "slide"],
      ["s-hidden", "slide"],
      ["s-cover", "slide"],
    ],
  );
  assert.deepEqual(
    pages.map((p) => p.index),
    [0, 1, 2],
  );
  // Naming the default route gives the same pages as naming none.
  assert.deepEqual(
    planPrintPages(manifest(), { route: "default" }).map((p) => p.key),
    planPrintPages(manifest()).map((p) => p.key),
  );
  // A named route needs no default route.
  const routeless = manifest();
  routeless.routes = routeless.routes.map((r) => ({ ...r, default: false }));
  assert.deepEqual(
    planPrintPages(routeless, { route: "rt-short" }).map((p) => p.key),
    ["s-alt", "s-hidden", "s-cover"],
  );
  assert.throws(
    () => planPrintPages(manifest(), { route: "rt-nowhere" }),
    (error) =>
      error instanceof PrintPlanError && error.code === "unknown-route",
  );
});

test("heading levels make the outline a tree: sections by depth, a scene one below its section", () => {
  const pages = planPrintPages(manifest());
  const levels = Object.fromEntries(
    pages.map((p) => [p.key, headingLevels(p)]),
  );
  // Outside every section: the scene is a top-level h1, a sibling of the sections.
  assert.deepEqual(levels["s-cover"], { sections: [], title: 1 });
  assert.deepEqual(levels["s-secret"], { sections: [], title: 1 });
  // The outer section is an h1; its scenes h2.
  assert.deepEqual(levels["in-plat/s-one"], {
    sections: [{ title: "Platform", level: 1 }],
    title: 2,
  });
  // The nested section is an h2 under it; its scene an h3.
  assert.deepEqual(levels["in-plat/in-inner/s-two"], {
    sections: [{ title: "Inner", level: 2 }],
    title: 3,
  });
  // Back in the outer section after the nested one ends.
  assert.deepEqual(levels["in-plat/s-three"], { sections: [], title: 2 });
  // After the section ends: top level again, not nested under it.
  assert.deepEqual(levels["s-end"], { sections: [], title: 1 });
  assert.deepEqual(levels["in-gone"], { sections: [], title: 1 });

  // A page starting both sections names both, outer h1 then inner h2.
  const both = manifest();
  both.sections[0].scenes = ["in-plat/in-inner", "in-plat/s-one"];
  const first = planPrintPages(both).find(
    (p) => p.key === "in-plat/in-inner/s-two",
  );
  assert.deepEqual(headingLevels(first), {
    sections: [
      { title: "Platform", level: 1 },
      { title: "Inner", level: 2 },
    ],
    title: 3,
  });

  // Levels stop at h6.
  assert.deepEqual(
    headingLevels({ sections: ["Five", "Six", "Seven"], depth: 7, title: "x" }),
    {
      sections: [
        { title: "Five", level: 5 },
        { title: "Six", level: 6 },
        { title: "Seven", level: 6 },
      ],
      title: 6,
    },
  );
});

test("a slide whose read was refused prints with nothing of the refused story (acceptance 3)", () => {
  // A slide of the root story: untitled, the root author's fallback kept.
  const own = manifest();
  own.scenes[0] = { ...own.scenes[0], fallback: "Cover on request." };
  const cover = planPrintPages(own).find((p) => p.key === "s-cover");
  const lostCover = lostSlide(cover, STORY);
  assert.equal(lostCover.kind, "placeholder");
  assert.equal(lostCover.title, null);
  assert.equal("scene" in lostCover, false);
  assert.deepEqual(lostCover.placeholder, {
    id: "s-cover",
    status: "restricted",
    fallback: "Cover on request.",
  });

  // A slide of a linked story: its fallback and that story's section title are dropped.
  const one = planPrintPages(manifest()).find((p) => p.key === "in-plat/s-one");
  assert.deepEqual([one.sections, one.depth], [["Platform"], 1]);
  const lost = lostSlide(one, STORY);
  assert.deepEqual(lost.placeholder, {
    id: "in-plat/s-one",
    status: "restricted",
    fallback: "",
  });
  assert.deepEqual(lost.sections, []);
  assert.deepEqual(lost.sectionSources, []);
  assert.equal(lost.depth, 0);
  assert.equal(lost.title, null);
  assert.ok(
    !JSON.stringify(lost).includes("Platform") &&
      !JSON.stringify(lost).includes("platform story"),
    JSON.stringify(lost),
  );

  // A page starting two sections keeps the one from another story, at its own level.
  const both = manifest();
  both.sections[0].scenes = ["in-plat/in-inner", "in-plat/s-one"];
  const two = planPrintPages(both).find(
    (p) => p.key === "in-plat/in-inner/s-two",
  );
  const slideTwo = { ...two, kind: "slide", beat: 0 };
  const lostTwo = lostSlide(slideTwo, STORY);
  assert.deepEqual(lostTwo.sections, ["Platform"]);
  assert.deepEqual(lostTwo.sectionSources, ["doc-plat"]);
  assert.equal(lostTwo.depth, 1);
  assert.deepEqual(headingLevels(lostTwo).sections, [
    { title: "Platform", level: 1 },
  ]);
});
