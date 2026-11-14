/**
 * DG-289: the hosted scene sources' text cache. One fetch is shared by every scene of a
 * revision, so one scene's abort must not fail another scene's load, and a failed fetch must
 * not stay cached.
 *
 * "A rejected shared fetch leaves the cache" is a regression guard for the `raceAbort` path (a
 * rejection reaches the caller through the race while the shared read drops its cache entry), not
 * fail-without-fix proof for any one change.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createHostedSceneSources } = (
  await runnerImport(`${root}src/story-player/page/scene-sources.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const scene = { documentId: "doc-1", revisionId: "rev-1", id: "a" };

function client(fetchOnce) {
  const calls = [];
  return {
    calls,
    getRevision(documentId, revisionId, signal) {
      calls.push({ documentId, revisionId, signal });
      return fetchOnce(calls.length);
    },
    getPublicationSnapshot() {
      throw new Error("not used");
    },
  };
}

test("one caller's abort does not reject another caller of the same revision", async () => {
  let release;
  const fake = client(
    () => new Promise((resolve) => (release = () => resolve({ yaml: "y: 1" }))),
  );
  const sources = createHostedSceneSources({ client: fake });
  const first = new AbortController();
  const a = sources.canvas(scene, first.signal);
  const b = sources.canvas({ ...scene, id: "b" }, new AbortController().signal);
  first.abort(new Error("evicted"));
  await assert.rejects(a, /evicted/);
  release();
  assert.equal((await b).source, "y: 1");
  assert.equal(fake.calls.length, 1, "one shared fetch");
  assert.equal(
    fake.calls[0].signal,
    undefined,
    "the shared fetch has no caller's signal",
  );
});

test("a rejected shared fetch leaves the cache, so a retry fetches again", async () => {
  const fake = client((n) =>
    n === 1
      ? Promise.reject(new Error("down"))
      : Promise.resolve({ yaml: "ok" }),
  );
  const sources = createHostedSceneSources({ client: fake });
  await assert.rejects(sources.canvas(scene), /down/);
  await new Promise((done) => setTimeout(done, 0));
  assert.equal((await sources.canvas(scene)).source, "ok");
  assert.equal(fake.calls.length, 2);
});

test("a caller that has already aborted starts no shared fetch", async () => {
  const fake = client(() => Promise.resolve({ yaml: "y: 1" }));
  const sources = createHostedSceneSources({ client: fake });
  const gone = new AbortController();
  gone.abort(new Error("left"));
  await assert.rejects(sources.canvas(scene, gone.signal), /left/);
  assert.equal(fake.calls.length, 0, "no fetch for an aborted caller");
  assert.equal((await sources.canvas(scene)).source, "y: 1");
  assert.equal(fake.calls.length, 1);
});

test("a refused story contract read carries its status, so a lost access is told from a failure (DG-226)", async () => {
  const story = "---\ntemplate: corporate\n---\n# Slide\n";
  const fake = client(() => Promise.resolve({ yaml: story }));
  const statusOf = async (status) => {
    const sources = createHostedSceneSources({
      client: fake,
      fetch: async () => new Response("{}", { status }),
    });
    const error = await sources
      .slide({ ...scene, type: "slide", id: "s-1" })
      .then(
        () => null,
        (e) => e,
      );
    assert.ok(error, `the slide read fails on a ${status}`);
    return error.status;
  };
  assert.equal(await statusOf(403), 403);
  assert.equal(await statusOf(404), 404);
  assert.equal(await statusOf(500), 500);
});

test("presenter grouping reads the same fixed root revision and shares its text cache", async () => {
  const yaml = "---\nkind: story\n---\n--- {#a}\n# Opening\n\nBody\n";
  const fake = client(() => Promise.resolve({ yaml }));
  const sources = createHostedSceneSources({ client: fake });
  await sources.prepare({
    story: "doc-1",
    revisionId: "rev-1",
    scenes: [],
    sections: [],
  });
  const structure = await sources.structure();
  assert.equal(structure.story.scenes[0].id, "a");
  await sources.canvas(scene);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].documentId, "doc-1");
  assert.equal(fake.calls[0].revisionId, "rev-1");
});

test("presenter grouping propagates refused fixed source access without a latest-source fallback", async () => {
  const fake = client(() =>
    Promise.reject(Object.assign(new Error("refused"), { status: 403 })),
  );
  const sources = createHostedSceneSources({ client: fake });
  await sources.prepare({
    story: "doc-1",
    revisionId: "rev-1",
    scenes: [],
    sections: [],
  });
  await assert.rejects(sources.structure(), /refused/);
  assert.equal(fake.calls.length, 1);
});

test("presenter slide schematics include only readable root slides and omit notes", async () => {
  const yaml =
    "---\nkind: story\n---\n--- {#a}\n# Opening visual\n\nBody\n\n::notes\nSecret talk track\n::\n\n--- {#hidden}\n# Restricted visual\n\n--- {#removed}\n# Removed visual\n\n--- {#linked}\n# Wrong root visual\n";
  const fake = client(() => Promise.resolve({ yaml }));
  const sources = createHostedSceneSources({ client: fake });
  await sources.prepare({
    story: "doc-1",
    revisionId: "rev-1",
    sections: [],
    scenes: [
      { ...scene, type: "slide", status: "ok" },
      { id: "hidden", status: "restricted", fallback: "" },
      {
        ...scene,
        id: "in-one/linked",
        type: "slide",
        status: "ok",
        documentId: "linked-doc",
      },
    ],
  });
  const { slides } = await sources.structure();
  assert.deepEqual(
    slides.map((slide) => slide.attributes.id),
    ["a"],
  );
  assert.equal(slides[0].title.text, "Opening visual");
  assert.equal(slides[0].notes, null);
  assert.doesNotMatch(
    JSON.stringify(slides),
    /Secret talk track|Restricted visual|Removed visual|Wrong root visual/,
  );
  assert.equal(fake.calls.length, 1);
});
