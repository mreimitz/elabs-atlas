/**
 * DG-294 shared section cards (src/story-studio/card-preview.ts `sectionFace`): a linked
 * instance's card shows its source as this session resolves it, the source's title and scene
 * count, or "Content unavailable" (restricted, a lock) / "Source unavailable" (withdrawn, an
 * unlink glyph) with nothing of the section's copied local title. Imports only the card and
 * model modules, so reverting card-preview.ts fails it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const {
  readStudio,
  CONTENT_UNAVAILABLE,
  plainDiagnostic,
  proposalSentence,
  titleOf,
  withShownNames,
} = await server.ssrLoadModule("/src/story-studio/studio-model.ts");
const { sectionFace, linkedStateTitles } = await server.ssrLoadModule(
  "/src/story-studio/card-preview.ts",
);
const { stopRows } = await server.ssrLoadModule(
  "/src/story-studio/route-model.ts",
);
const { exitTitle } = await server.ssrLoadModule(
  "/src/story-studio/section-model.ts",
);

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const inserted = readStudio(
  read("tests/fixtures/stories/edits/section-inserted.md"),
);
const section = inserted.story.sections.find((s) => s.id === "in-gov");
const scenes = readStudio(
  read("tests/fixtures/stories/reuse-governance-library.md"),
).story.scenes.filter((s) => ["s-why", "s-how"].includes(s.id));

test("an available source names the card by its current title and count", () => {
  const face = sectionFace(inserted, section, 0, {
    state: "available",
    title: "Governance (renamed at source)",
    scenes,
  });
  assert.equal(face.title, "Governance (renamed at source)");
  assert.equal(face.caption, "2 stops");
  assert.equal(face.ownership, "shared");
});

test("a restricted source: Content unavailable, a lock, nothing of the section", () => {
  const face = sectionFace(inserted, section, 2, { state: "restricted" });
  assert.equal(face.title, CONTENT_UNAVAILABLE);
  assert.equal(face.caption, "");
  assert.equal(face.restricted, true);
  assert.deepEqual(face.preview, { kind: "unavailable" });
  assert.doesNotMatch(JSON.stringify(face), /Governance/);
});

test("a withdrawn source: Source unavailable, not a lock, nothing of the section", () => {
  const face = sectionFace(inserted, section, 2, { state: "unavailable" });
  assert.equal(face.title, "Source unavailable");
  assert.equal(face.caption, "");
  assert.equal(face.restricted, false);
  assert.deepEqual(face.preview, { kind: "source-unavailable" });
  assert.doesNotMatch(JSON.stringify(face), /Governance/);
});

test("linkedStateTitles names each shared section as its card does: the source's current title, or its state", () => {
  const brief = () =>
    readStudio(read("tests/fixtures/stories/edits/section-brief-inserted.md"));
  const view = (state) => () =>
    state === "available"
      ? { state, title: "Customer brief, current", scenes: [] }
      : { state };
  // The instance holds no title of its own: it reads its source's, whatever that is now.
  assert.deepEqual(
    [...linkedStateTitles(brief(), view("available"))],
    [["in-brief", "Customer brief, current"]],
  );
  assert.deepEqual(
    [...linkedStateTitles(brief(), view("restricted"))],
    [["in-brief", CONTENT_UNAVAILABLE]],
  );
  assert.deepEqual(
    [...linkedStateTitles(brief(), view("unavailable"))],
    [["in-brief", "Source unavailable"]],
  );
  assert.deepEqual([...linkedStateTitles(brief(), () => null)], []);
});

test("a restricted shared section is named by its state in route rows and validation sentences", () => {
  const read0 = readStudio(
    read("tests/fixtures/stories/edits/section-brief-inserted.md"),
  );
  const model = withShownNames(
    read0,
    linkedStateTitles(read0, () => ({ state: "restricted" })),
  );
  const rows = stopRows(model, "rt-main");
  assert.equal(
    rows.find((r) => r.id === "in-brief")?.title,
    CONTENT_UNAVAILABLE,
  );
  const said = plainDiagnostic(model, {
    code: "L-404",
    severity: "error",
    message: "loop",
    sceneId: "in-brief",
  });
  assert.match(said, new RegExp(CONTENT_UNAVAILABLE));
  assert.doesNotMatch(said, /Customer brief/);
});

test("a withdrawn shared section is named by its state in route rows, change and validation sentences", () => {
  const read0 = readStudio(
    read("tests/fixtures/stories/edits/section-brief-inserted.md"),
  );
  const before = titleOf(read0, "in-brief");
  const model = withShownNames(
    read0,
    linkedStateTitles(read0, () => ({ state: "unavailable" })),
  );
  // The names ride on a new model; the one read from the text is left as it was.
  assert.notEqual(model, read0);
  assert.equal(titleOf(read0, "in-brief"), before);
  assert.equal(read0.shown, undefined);
  const rows = stopRows(model, "rt-main");
  assert.equal(
    rows.find((r) => r.id === "in-brief")?.title,
    "Source unavailable",
  );
  const said = plainDiagnostic(model, {
    code: "L-404",
    severity: "error",
    message: "loop",
    sceneId: "in-brief",
  });
  assert.match(said, /Source unavailable/);
  assert.doesNotMatch(said, /Customer brief/);
  // A change next to the instance names it by its state too.
  const move = proposalSentence(
    model,
    [{ op: "moveStop", route: "rt-main", stop: "s-close", to: 2 }],
    "Moved.",
  );
  assert.match(
    move,
    /between “Between the sections” and “Source unavailable”\.$/,
  );
  assert.doesNotMatch(move, /Customer brief/);
});

test("a restricted shared section next to a change is named Content unavailable, never by a title", () => {
  const read0 = readStudio(
    read("tests/fixtures/stories/edits/section-brief-inserted.md"),
  );
  const model = withShownNames(
    read0,
    linkedStateTitles(read0, () => ({ state: "restricted" })),
  );
  const move = proposalSentence(
    model,
    [{ op: "moveStop", route: "rt-main", stop: "in-brief", to: 1 }],
    "Moved.",
  );
  assert.match(move, /^Move “Content unavailable” from stop 3 to stop 2 /);
  assert.doesNotMatch(move, /Customer brief/);
});

test("an exit's name reads as words", () => {
  assert.equal(exitTitle("deep-dive"), "Deep dive");
  assert.equal(exitTitle("deep"), "Deep");
});
