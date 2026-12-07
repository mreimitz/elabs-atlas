/**
 * DG-537: a placement of the approved version, without a browser. The hosted content runs over a
 * client that names every request, so a test sees which version was asked for.
 *
 * - Every kind shows the approved version, and no request for the latest one is made for it.
 * - A newer version that is not approved changes the live tile only (A5).
 * - Both placements of one source share its read; each version is read once (A4).
 * - Without an approved version the tile is its name; lost access drops both (A8).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createTileLoader } = await load("src/whiteboard/tiles/tile-loader.ts");
const { hostedTileContent } = await load(
  "src/whiteboard/tiles/tile-content.ts",
);
const { publishedSource } = await load(
  "src/whiteboard/tiles/tile-hosted-source.ts",
);
const { tileName, tileShape } = await load(
  "src/whiteboard/tiles/tile-model.ts",
);

const A = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222221";
const P2 = "22222222-2222-4222-8222-222222222222";
const MEDIA = "33333333-3333-4333-8333-333333333333";
const STORY = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const place = (resolution, part = null) => ({
  type: "placement",
  asset: A,
  part,
  resolution,
});
const live = place("live");
const approved = place("approved");
const refusal = () => Object.assign(new Error("not found"), { status: 404 });
const settle = async () => {
  for (let i = 0; i < 20; i += 1)
    await new Promise((done) => setImmediate(done));
};

/**
 * One source on a board: `head` is its latest version, `pub` its approved one. `texts` holds the
 * words of each version; what is drawn is named by them.
 */
function rig(kind, texts = {}) {
  const asked = [];
  const urls = new Map();
  let made = 0;
  const state = {
    title: "Latest title",
    head: "r1",
    pub: P1,
    access: "author",
    publishedGate: null,
    publishedRefused: false,
    headRefused: false,
    pictures: 200,
    images: false,
    /** Every picture waits for it, and fails with it. */
    pictureGate: null,
  };
  const textOf = (version) => texts[version] ?? `text of ${version}`;
  const snapshotOf = (version) => ({
    root: { yaml: textOf(version), revisionId: `rev-of-${version}` },
    components: [],
    catalog: [],
    assets: [],
  });
  const published = () => ({
    document: { title: `Title in ${state.pub}`, kind },
    publication: { id: state.pub },
    snapshot: snapshotOf(state.pub),
  });
  const client = {
    getRevision: async (_asset, revision) => {
      asked.push(`text ${revision}`);
      return { yaml: textOf(revision) };
    },
    getRevisionSnapshot: async (_asset, revision) => {
      asked.push(`snapshot ${revision}`);
      if (state.headRefused) throw refusal();
      return snapshotOf(revision);
    },
    revisionImages: async (_asset, revision) => {
      asked.push(`images ${revision}`);
      return state.images ? [{ id: MEDIA }] : [];
    },
    publicationImages: async (publication) => {
      asked.push(`images ${publication}`);
      const contentUrl = `/api/v1/publications/${publication}/assets/${MEDIA}/content`;
      return state.images ? [{ id: MEDIA, contentUrl }] : [];
    },
    documentReferences: async (_asset, revision, view) => {
      asked.push(`references ${revision} ${view}`);
      return { images: [] };
    },
    publicationReferences: async (publication, view) => {
      asked.push(`references ${publication} ${view}`);
      return { images: [] };
    },
    getPublishedDocument: async () => {
      asked.push("published");
      if (state.publishedGate) await state.publishedGate;
      if (state.publishedRefused || !state.pub) throw refusal();
      return published();
    },
  };
  const drawing = {
    diagram: async (figure, theme) => {
      await state.pictureGate;
      return { name: `${figure.yaml} ${theme}` };
    },
    chart: async (text, theme) => ({ name: `${text} ${theme}` }),
  };
  const loader = createTileLoader({
    read: async () => {
      asked.push("read");
      if (state.access === "none") throw refusal();
      if (state.access === "reader") return publishedSource(A, published());
      return {
        asset: A,
        title: state.title,
        kind,
        revisionId: state.head,
        publicationId: null,
        approvedId: state.pub,
        snapshot: null,
      };
    },
    refused: (error) => error?.status === 404,
    content: (source, part, tools) =>
      hostedTileContent(source, part, tools, {
        client,
        drawing: async () => drawing,
      }),
    boardImage: (media) => media,
    fetchBlob: async (address) => {
      asked.push(`fetch ${address}`);
      await state.pictureGate;
      if (state.pictures !== 200)
        throw Object.assign(new Error("none"), { status: state.pictures });
      return { name: address };
    },
    states: async () => [],
    createUrl: (blob) => {
      const url = `blob:${(made += 1)}`;
      urls.set(url, blob.name);
      return url;
    },
    revokeUrl: (url) => urls.delete(url),
    measure: async () => ({ width: 4, height: 3 }),
    later: (task) => task(),
    now: () => 0,
  });
  return {
    loader,
    state,
    asked,
    urls,
    starting: (word) => asked.filter((name) => name.startsWith(word)),
    async near(id, source, shape = 0) {
      loader.near(id, source, "near", shape);
      await settle();
    },
    async refresh() {
      loader.refresh();
      await settle();
    },
    /** What the tile's picture was drawn from. */
    drawn: (source, shape = 0) =>
      urls.get(loader.view(source, shape).body?.picture?.url),
  };
}

test("an approved diagram and chart are drawn from the approved version only", async () => {
  for (const kind of ["diagram", "chart"]) {
    const r = rig(kind);
    await r.near("p1", approved);
    assert.deepEqual(r.asked, ["read", "published"], kind);
    assert.equal(r.drawn(approved), `text of ${P1} light`, kind);
    r.loader.setTheme("dark");
    await settle();
    assert.equal(r.drawn(approved), `text of ${P1} dark`, kind);
  }
});

test("an approved document shows the title, words and sealed pictures of the approved version", async () => {
  const words = (image) => `# Plan\n\nMove the store first.\n\n${image}\n`;
  const own = rig("doc", { [P1]: words(`![Rack](asset:${MEDIA})`) });
  await own.near("p1", approved);
  const view = own.loader.view(approved);
  assert.equal(view.title, `Title in ${P1}`);
  assert.match(view.body.text, /Move the store first\./);
  assert.deepEqual(own.asked.slice(0, 2), ["read", "published"]);
  assert.equal(own.asked.length, 3);
  assert.ok(own.asked[2].includes(P1) && own.asked[2].includes(MEDIA));

  const linked = rig("doc", {
    [P1]: words(`![Flow](ws/${MEDIA})`),
  });
  await linked.near("p1", approved);
  assert.deepEqual(linked.asked, [
    "read",
    "published",
    `references ${P1} approved`,
  ]);
});

test("an approved image is read from its publication", async () => {
  const r = rig("image");
  await r.near("p1", approved);
  assert.deepEqual(r.asked, ["read", "published", `images ${P1}`]);
});

test("an approved story and scene ask for the picture of the publication, and sketch its text", async () => {
  const scene = place("approved", "sc-arch");
  const r = rig("story", { [P1]: STORY, r1: "# Nothing" });
  await r.near("p1", approved);
  await r.near("p2", scene);
  const fetched = r.starting("fetch");
  assert.equal(fetched.length, 2);
  for (const address of fetched) assert.doesNotMatch(address, /revision/);
  assert.equal(
    r.asked.length,
    4,
    "the story and its scene share both reads of the source",
  );
  assert.ok(r.loader.view(scene).scene);

  const plain = rig("story", { [P1]: STORY, r1: "# Nothing" });
  plain.state.pictures = 503;
  await plain.near("p2", scene);
  assert.equal(plain.loader.view(scene).body.kind, "scene");
});

test("a newer version that is not approved changes the live tile only; approving it changes the other", async () => {
  for (const kind of ["diagram", "chart"]) {
    const r = rig(kind);
    await r.near("p1", live);
    await r.near("p2", approved);
    assert.equal(r.drawn(live), "text of r1 light");
    assert.equal(r.drawn(approved), `text of ${P1} light`);
    const kept = r.loader.view(approved).body.picture.url;

    r.state.head = "r2";
    r.state.title = "Newer title";
    r.asked.length = 0;
    await r.refresh();
    assert.equal(r.drawn(live), "text of r2 light");
    assert.equal(r.loader.view(approved).body.picture.url, kept);
    assert.equal(r.loader.view(approved).title, `Title in ${P1}`);
    assert.ok(!r.asked.includes("published"), "nothing new is approved");

    r.state.pub = P2;
    const latest = r.loader.view(live).body.picture.url;
    await r.refresh();
    assert.equal(r.drawn(approved), `text of ${P2} light`);
    assert.equal(r.loader.view(live).body.picture.url, latest);
    assert.equal(r.urls.size, 2);
  }
});

test("while the approved version is on its way the tile shows nothing of the latest one", async () => {
  const r = rig("chart");
  const usual = tileShape(480, 320);
  let release;
  r.state.publishedGate = new Promise((done) => (release = done));
  await r.near("p1", live, usual);
  assert.equal(r.drawn(live, usual), "text of r1 light");
  await r.near("p2", approved, usual);
  for (const shape of [usual, 0]) {
    const view = r.loader.view(approved, shape);
    assert.equal(view.status, "loading");
    assert.equal("body" in view, false);
  }
  release();
  await settle();
  // A chart borrows a drawing of another shape from its own version only.
  for (const shape of [usual, 0]) {
    assert.equal(r.drawn(approved, shape), `text of ${P1} light`);
    assert.equal(r.drawn(live, shape), "text of r1 light");
  }
});

test("the same source placed several times in both versions: one read each", async () => {
  const r = rig("diagram");
  for (const [id, source] of [
    ["p1", live],
    ["p2", approved],
    ["p3", live],
    ["p4", approved],
  ])
    r.loader.near(id, source, "near");
  await settle();
  assert.deepEqual(r.asked.sort(), ["published", "read", "snapshot r1"]);
});

test("who reads the published version only has one content for both", async () => {
  const r = rig("diagram");
  r.state.access = "reader";
  await r.near("p1", live);
  await r.near("p2", approved);
  assert.deepEqual(r.asked, ["read"]);
  assert.equal(r.drawn(live), `text of ${P1} light`);
  assert.equal(r.loader.view(live).body, r.loader.view(approved).body);
  assert.equal(r.loader.hasApproved(live), true);
});

test("a reader of the published version becomes an author: the approved document keeps its title and words", async () => {
  const r = rig("doc", {
    [P1]: "# Plan\n\nApproved words.\n",
    r1: "# Plan\n\nLatest words.\n",
  });
  const seen = (source) => {
    const { status, title, body } = r.loader.view(source);
    return [status, title, /(Approved|Latest) words\./.exec(body?.text)?.[0]];
  };
  const before = ["ready", `Title in ${P1}`, "Approved words."];
  r.state.access = "reader";
  await r.near("p1", live);
  await r.near("p2", approved);
  assert.deepEqual(seen(live), before);
  assert.deepEqual(seen(approved), before);
  assert.deepEqual(r.asked, ["read"]);

  r.state.access = "author";
  r.asked.length = 0;
  await r.refresh();
  assert.deepEqual(seen(live), ["ready", "Latest title", "Latest words."]);
  assert.deepEqual(seen(approved), before);
  assert.deepEqual(
    r.asked,
    ["read", "text r1"],
    "only the latest is asked for",
  );
});

/** A reader of the published version with a live and an approved placement of an image or diagram. */
async function readerOf(kind) {
  const r = rig(kind);
  r.state.images = true;
  r.state.access = "reader";
  await r.near("p1", live);
  await r.near("p2", approved);
  return {
    ...r,
    /** Status, title and the version the picture is of. */
    seen(source) {
      const { status, title } = r.loader.view(source);
      const version = [P1, P2, "r1"].find((id) =>
        r.drawn(source)?.includes(id),
      );
      return [status, title, version];
    },
    /** Holds every picture back; the answer lets them come, or fail with an error. */
    hold() {
      let end;
      r.state.pictureGate = new Promise((done, fail) => {
        end = (error) => (error ? fail(error) : done());
      });
      return async (error) => {
        end(error);
        await settle();
        r.state.pictureGate = null;
      };
    },
  };
}

test("who reads the published version sees the title of the picture shown, until the next publication's is there", async () => {
  for (const kind of ["image", "diagram"])
    for (const fails of [false, true]) {
      const r = await readerOf(kind);
      const both = (expected, when) => {
        for (const source of [live, approved])
          assert.deepEqual(
            r.seen(source),
            expected,
            `${kind}, ${source.resolution}, ${when}`,
          );
      };
      const first = ["ready", `Title in ${P1}`, P1];
      both(first, "first");
      const requests = (pub) =>
        kind === "image"
          ? [
              "read",
              `images ${pub}`,
              `fetch /api/v1/publications/${pub}/assets/${MEDIA}/content`,
            ]
          : ["read"];
      assert.deepEqual(r.asked, requests(P1));

      r.state.pub = P2;
      r.asked.length = 0;
      const release = r.hold();
      await r.refresh();
      both(first, "the next one on its way");
      if (fails) {
        await release(new TypeError("Failed to fetch"));
        both(first, "the next one failed");
        r.asked.length = 0;
        await r.refresh();
      } else await release();
      both(["ready", `Title in ${P2}`, P2], "the next one there");
      assert.deepEqual(r.asked, requests(P2));
    }
});

test("a live image and diagram have the title of what is read, when access to the own state comes and goes", async () => {
  for (const kind of ["image", "diagram"]) {
    const r = await readerOf(kind);
    for (const [access, title, version] of [
      ["author", "Latest title", "r1"],
      ["reader", `Title in ${P1}`, P1],
    ]) {
      r.state.access = access;
      const release = r.hold();
      await r.refresh();
      assert.deepEqual(r.seen(live), ["loading", title, undefined], kind);
      await release();
      assert.deepEqual(r.seen(live), ["ready", title, version], kind);
      assert.deepEqual(r.seen(approved), ["ready", `Title in ${P1}`, P1], kind);
    }
  }
});

test("without an approved version the tile is its name, and the latest one is not asked for", async () => {
  const r = rig("diagram");
  r.state.pub = null;
  await r.near("p1", approved);
  assert.deepEqual(r.asked, ["read"]);
  const view = r.loader.view(approved);
  assert.deepEqual(view.body, { kind: "card" });
  assert.equal(tileName(view, approved), "Latest title · Approved version");
  assert.equal(r.loader.hasApproved(approved), false);

  // Approved later, and taken back again: what was held goes at once.
  r.state.pub = P1;
  await r.refresh();
  assert.equal(r.drawn(approved), `text of ${P1} light`);
  r.state.pub = null;
  await r.refresh();
  assert.deepEqual(r.loader.view(approved).body, { kind: "card" });
  assert.equal(r.urls.size, 0);
});

test("an approved version this person may not read is the name too", async () => {
  const r = rig("diagram");
  r.state.publishedRefused = true;
  await r.near("p1", approved);
  // The source is read again once, to tell this from lost access.
  assert.deepEqual(r.asked, ["read", "published", "read"]);
  assert.equal(r.loader.view(approved).status, "ready");
  assert.deepEqual(r.loader.view(approved).body, { kind: "card" });
});

test("a refused approved version is asked for once per refresh, and is its name until it is there", async () => {
  const r = rig("diagram");
  r.state.publishedRefused = true;
  await r.near("p1", live);
  await r.near("p2", approved);
  const name = r.loader.view(approved);
  assert.deepEqual(name.body, { kind: "card" });
  const seen = new Set();
  r.loader.subscribeAll(() => seen.add(r.loader.view(approved).body?.kind));
  r.asked.length = 0;
  await r.near("p2", approved);
  assert.deepEqual(r.asked, [], "a tile coming near does not ask");
  for (let refresh = 0; refresh < 2; refresh += 1) {
    r.asked.length = 0;
    await r.refresh();
    assert.deepEqual(r.asked, ["read", "published"]);
  }

  // The latest version is refused in the same refresh: the source is read once more for that, and
  // the approved version is not.
  r.state.head = "r2";
  r.state.headRefused = true;
  r.asked.length = 0;
  await r.refresh();
  assert.deepEqual(r.asked.sort(), [
    "published",
    "read",
    "read",
    "snapshot r2",
  ]);
  r.state.headRefused = false;

  let release;
  r.state.publishedGate = new Promise((done) => (release = done));
  r.state.publishedRefused = false;
  await r.refresh();
  assert.deepEqual(r.loader.view(approved).body, { kind: "card" });
  assert.ok(!seen.has(undefined), "never loading in between");
  release();
  await settle();
  assert.equal(r.drawn(approved), `text of ${P1} light`);
  assert.deepEqual([...seen], ["card", "picture"]);
});

test("a scene the approved story does not have yet is its name, never a missing item", async () => {
  const scene = (resolution) => place(resolution, "sc-new");
  const r = rig("story", { [P1]: STORY, r1: STORY });
  r.state.pictures = 404;
  await r.near("p1", scene("approved"));
  await r.near("p2", scene("live"));
  assert.equal(r.loader.view(scene("approved")).status, "ready");
  assert.deepEqual(r.loader.view(scene("approved")).body, { kind: "card" });
  assert.equal(r.loader.view(scene("live")).status, "missing");
});

test("a failed read of the approved version says so and can be tried again", async () => {
  const r = rig("diagram");
  let fail;
  r.state.publishedGate = new Promise((_done, reject) => (fail = reject));
  await r.near("p1", approved);
  fail(new TypeError("Failed to fetch"));
  await settle();
  assert.equal(r.loader.view(approved).status, "error");
  r.state.publishedGate = null;
  r.loader.retry(approved);
  await settle();
  assert.equal(r.drawn(approved), `text of ${P1} light`);
});

test("lost access drops the approved picture and the latest one", async () => {
  const r = rig("diagram");
  await r.near("p1", live);
  await r.near("p2", approved);
  assert.equal(r.urls.size, 2);
  r.state.access = "none";
  await r.refresh();
  for (const source of [live, approved]) {
    assert.deepEqual(r.loader.view(source), { status: "restricted" });
    assert.equal(
      tileName(r.loader.view(source), source),
      "You do not have access to this item.",
    );
  }
  assert.equal(r.urls.size, 0);
  assert.equal(r.loader.hasApproved(approved), false);
});

test("the mark is part of an approved tile's name, and of no other's", () => {
  const view = { status: "ready", kind: "diagram", title: "Flow", scene: null };
  assert.equal(tileName(view, live), "Flow");
  assert.equal(tileName(view, approved), "Flow · Approved version");
});
