/**
 * Owner report 2026-11-25: a diagram scene printed only its title and one sentence. The print
 * page's figure source (`src/story-player/print/print-figure.ts`) draws a diagram or
 * illustration scene's part and reads its story's step titles, without the diagram store the
 * print page never binds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { printFigure, drawsFigure } = (
  await runnerImport(`${root}src/story-player/print/print-figure.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const scene = (type, extra = {}) => ({
  id: "s-1",
  status: "ok",
  type,
  title: "first-edition Engine anatomy",
  capabilities: ["show"],
  documentId: "doc-1",
  revisionId: "rev-1",
  ...extra,
});

/** Fake figure renderer: records requests; `refuse` lists lenses it cannot draw. */
function deps({
  refuse = [],
  story = ["Load", "Query", "Render"],
  storyFails = false,
} = {}) {
  const calls = { render: [], story: [], held: 0, released: 0 };
  return {
    calls,
    render: async (request) => {
      calls.render.push(request);
      if (refuse.includes(request.lens))
        throw new Error(`no ${request.lens} lens`);
      return { url: `blob:${request.lens}`, width: 800, height: 450 };
    },
    story: async (part) => {
      calls.story.push(part);
      if (storyFails) throw new Error("unreadable");
      return {
        steps: story.map((title, i) => ({
          number: i + 1,
          title,
          callouts: [],
        })),
      };
    },
    hold: () => {
      calls.held++;
      return () => calls.released++;
    },
  };
}

test("a diagram scene gives its drawn part and its story's step titles", async () => {
  const d = deps();
  const figure = await printFigure(
    scene("diagram", { publicationId: "pub-1" }),
    "technical",
    d,
  );
  assert.equal(figure.imageUrl, "blob:technical");
  assert.deepEqual(figure.steps, ["Load", "Query", "Render"]);
  const part = {
    documentId: "doc-1",
    revisionId: "rev-1",
    publicationId: "pub-1",
  };
  assert.deepEqual(d.calls.render, [
    { part, lens: "technical", theme: "light" },
  ]);
  assert.deepEqual(d.calls.story, [part]);
  assert.equal(d.calls.held, 1);
  figure.release();
  assert.equal(d.calls.released, 1);
});

test("a revision's part is drawn when the scene names no publication", async () => {
  const d = deps();
  await printFigure(scene("illustration"), "technical", d);
  assert.equal(d.calls.render[0].part.publicationId, null);
});

test("a part with no visual lens is drawn in its technical one", async () => {
  const d = deps({ refuse: ["visual"] });
  const figure = await printFigure(scene("diagram"), "visual", d);
  assert.deepEqual(
    d.calls.render.map((r) => r.lens),
    ["visual", "technical"],
  );
  assert.equal(figure.imageUrl, "blob:technical");
});

test("a part that cannot be drawn still lists its steps; one without a story lists none", async () => {
  const undrawn = await printFigure(
    scene("diagram"),
    "technical",
    deps({ refuse: ["technical"] }),
  );
  assert.equal(undrawn.imageUrl, null);
  assert.deepEqual(undrawn.steps, ["Load", "Query", "Render"]);
  const d = deps({ storyFails: true });
  const unstoried = await printFigure(scene("diagram"), "technical", d);
  assert.equal(unstoried.imageUrl, "blob:technical");
  assert.deepEqual(unstoried.steps, []);
});

test("blank step titles are left out", async () => {
  const figure = await printFigure(
    scene("diagram"),
    "technical",
    deps({ story: ["One", "  ", "Two "] }),
  );
  assert.deepEqual(figure.steps, ["One", "Two"]);
});

test("an abort is not swallowed", async () => {
  const abort = new AbortController();
  abort.abort();
  const d = deps();
  d.render = async () => {
    throw new DOMException("cancelled", "AbortError");
  };
  await assert.rejects(
    printFigure(scene("diagram"), "technical", d, abort.signal),
    {
      name: "AbortError",
    },
  );
});

test("only diagrams and illustrations are drawn", async () => {
  for (const type of ["slide", "image", "document-excerpt", "demo", "video"]) {
    assert.equal(drawsFigure({ type }), false, type);
    assert.equal(
      await printFigure(scene(type), "technical", deps()),
      null,
      type,
    );
  }
});
