// The hosted section library the story map reads shared sections through. A card waits while its
// source is pending and asks nothing, so opening a story that already links a section has to start
// the read itself: found in the hosted app after a reload, where the card stayed "no title, 0 scenes".
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "section-library-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0section-library-css" : null),
  load: (id) => (id === "\0section-library-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());

const { createHostedSectionLibrary } = await server.ssrLoadModule(
  "/src/managed/story-section-library.ts",
);

const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
const LINK = `ws/${SOURCE_ID}#sec-brief`;

const HOST = `---
kind: customer-pitch
template: corporate
title: "Host"
customer: "Acme"
story:
  sections:
    - id: sec-linked
      link: ${LINK}
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, sec-linked]
---

--- {#s-open layout=cover}
# Host
`;

const SOURCE = `---
kind: customer-pitch
template: corporate
title: "Source"
customer: "Acme"
story:
  sections:
    - id: sec-brief
      title: "Customer brief"
      scenes: [s-who]
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [sec-brief]
---

--- {#s-who layout=cover}
# Who the customer is
`;

const notFound = () =>
  Object.assign(new Error("not found"), {
    status: 404,
    name: "ManagedApiError",
  });

/** A settled turn: the library's reads are promise chains over these answers. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function libraryOver(getPublishedDocument) {
  const changes = { count: 0 };
  const library = createHostedSectionLibrary({
    storyId: "22222222-2222-4222-8222-222222222222",
    reads: {
      getPublishedDocument,
      getDocument: () => Promise.reject(notFound()),
      getRevision: () => Promise.reject(notFound()),
      listLibrary: () => Promise.resolve({ items: [], nextCursor: null }),
    },
    onChange: () => {
      changes.count += 1;
    },
  });
  return { library, changes };
}

const published = () =>
  Promise.resolve({
    snapshot: { root: { yaml: SOURCE } },
    document: {
      title: "Source",
      owner: { id: "o-1", displayName: "Ana Author" },
    },
  });

test("opening a story that already links a section reads its source without anyone asking", async () => {
  const { library, changes } = libraryOver(published);
  assert.equal(library.pending(LINK), true);
  library.update(HOST, null);
  await settle();
  assert.equal(library.pending(LINK), false);
  assert.ok(changes.count >= 1, "the map is told the answer arrived");
  const source = library.sourceOf(LINK);
  assert.equal(source.state, "available");
  assert.equal(source.entry.title, "Customer brief");
  assert.equal(source.entry.owner.name, "Ana Author");
});

test("a source this person may not read settles as restricted and names nothing", async () => {
  const { library } = libraryOver(() => Promise.reject(notFound()));
  library.update(HOST, null);
  await settle();
  assert.equal(library.pending(LINK), false);
  assert.deepEqual(library.sourceOf(LINK), { state: "restricted" });
});

test("the manifest's answer for an instance wins over the read", async () => {
  const { library } = libraryOver(published);
  library.update(HOST, {
    sections: [{ id: "sec-linked", status: "withdrawn" }],
  });
  await settle();
  assert.deepEqual(library.sourceOf(LINK), { state: "unavailable" });
  library.update(HOST, {
    sections: [{ id: "sec-linked", status: "restricted" }],
  });
  assert.deepEqual(library.sourceOf(LINK), { state: "restricted" });
});

test("one source read per document, however often the text changes", async () => {
  let reads = 0;
  const { library } = libraryOver(() => {
    reads += 1;
    return published();
  });
  library.update(HOST, null);
  library.update(`${HOST}\nMore.\n`, null);
  await settle();
  library.update(`${HOST}\nMore still.\n`, null);
  await settle();
  assert.equal(reads, 1);
});

// The picker: the unsearched list is bounded and says so; a query reaches any story the person
// may read, through the hosted search, keeping the read bound.
const SELF = "22222222-2222-4222-8222-222222222222";
const storyId = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
const sectionTitle = (n) => `Section Número ${n}`;
const storyText = (n) => SOURCE.replace("Customer brief", sectionTitle(n));

/** A library of `count` published stories; `search` answers the hosted search. */
function pickerOver({ count, search = () => [], cursors = false, reads = {} }) {
  const seen = { published: [], searches: [], lists: 0 };
  const ids = Array.from({ length: count }, (_, i) => storyId(i + 1));
  const library = createHostedSectionLibrary({
    storyId: SELF,
    reads: {
      getPublishedDocument: (id) => {
        seen.published.push(id);
        return Promise.resolve({
          snapshot: { root: { yaml: storyText(ids.indexOf(id) + 1) } },
          document: { title: `Story ${id}` },
        });
      },
      getDocument: () => Promise.reject(notFound()),
      getRevision: () => Promise.reject(notFound()),
      listLibrary: () => {
        seen.lists += 1;
        return Promise.resolve({
          items: ids.map((id) => ({ id, kind: "story", title: id })),
          nextCursor: cursors ? "more" : null,
        });
      },
      searchDocuments: async ({ query }) => {
        seen.searches.push(query);
        const answer = await search(query, ids);
        return Array.isArray(answer)
          ? { items: answer, comments: [], nextCursor: null }
          : answer;
      },
      ...reads,
    },
    onChange: () => {},
  });
  return { library, seen, ids };
}
const signal = () => new AbortController().signal;
const titles = (found) => found.sections.map((s) => s.title);

test("the unsearched picker reads at most 12 stories and says when there were more", async () => {
  const { library, seen } = pickerOver({ count: 20 });
  const found = await library.findSections("", signal());
  assert.equal(found.sections.length, 12);
  assert.equal(found.cut, "list");
  assert.equal(seen.published.length, 12);
  assert.equal(seen.searches.length, 0, "no query, no search");
});

test("exactly 12 stories with no further page is the whole list, not a cut one", async () => {
  const exact = pickerOver({ count: 12 });
  assert.equal((await exact.library.findSections("", signal())).cut, null);
  const more = pickerOver({ count: 12, cursors: true });
  assert.equal((await more.library.findSections("", signal())).cut, "list");
});

test("the picker lists sections by title, numbers in order, not in read order (P6)", async () => {
  const ids = Array.from({ length: 12 }, (_, i) => storyId(i + 1));
  const { library } = pickerOver({
    count: 12,
    reads: {
      // The library answers newest first, so the stories read 12, 11, ... 1.
      listLibrary: () =>
        Promise.resolve({
          items: [...ids]
            .reverse()
            .map((id) => ({ id, kind: "story", title: id })),
          nextCursor: null,
        }),
    },
  });
  const found = titles(await library.findSections("", signal()));
  assert.deepEqual(
    found,
    Array.from({ length: 12 }, (_, i) => sectionTitle(i + 1)),
  );
});

test("a section's exact name stands first, then names that begin with what was typed", async () => {
  const { library } = pickerOver({
    count: 14,
    search: (_query, all) => [
      { id: all[10], kind: "story", title: "T" },
      { id: all[0], kind: "story", title: "T" },
    ],
  });
  const asked = sectionTitle(1);
  const found = titles(await library.findSections(asked, signal()));
  assert.equal(found[0], asked);
  assert.ok(found.includes(sectionTitle(11)), "the wider match stays listed");
});

test("a section in the 13th story is found by its name, through the hosted search", async () => {
  const { library, seen, ids } = pickerOver({
    count: 20,
    search: (query, all) =>
      query === sectionTitle(13)
        ? [{ id: all[12], kind: "story", title: "T" }]
        : [],
  });
  const unsearched = await library.findSections("", signal());
  assert.ok(!titles(unsearched).includes(sectionTitle(13)));
  const before = seen.published.length;
  const found = await library.findSections(sectionTitle(13), signal());
  assert.deepEqual(titles(found), [sectionTitle(13)]);
  assert.equal(found.cut, null, "the search answered in full");
  assert.deepEqual(seen.published.slice(before), [ids[12]], "one more read");
});

test("a query matching more stories than the bound reads 12 and says so", async () => {
  const { library, seen } = pickerOver({
    count: 40,
    search: (_, all) =>
      all.slice(20).map((id) => ({ id, kind: "story", title: "T" })),
  });
  const found = await library.findSections("Section", signal());
  assert.equal(found.cut, "search");
  // The listed 12 and at most 12 the search brought: the bound holds per query.
  assert.equal(seen.published.length, 24);
  assert.ok(titles(found).includes(sectionTitle(21)));
});

test("a section's exact name is read first, however many wider matches the search answers before it", async () => {
  // The search answers in document order: here twenty stories whose section only holds the
  // typed words come before the one named exactly that, and the bound reads 12.
  const asked = sectionTitle(40);
  const { library } = pickerOver({
    count: 40,
    search: (_, all) =>
      all.slice(12).map((id, at) => ({
        id,
        kind: "story",
        title: `Story ${id}`,
        titleMatch: false,
        matches: [
          {
            field: "boxTitle",
            text: sectionTitle(at + 13),
            ranges: [],
          },
        ],
      })),
  });
  const found = await library.findSections(asked, signal());
  assert.equal(found.cut, "search", "more stories matched than were read");
  assert.equal(titles(found)[0], asked);
});

test("a search that stopped at its page cap says the answer may be short", async () => {
  const { library } = pickerOver({
    count: 2,
    search: (_, all) => ({
      items: [{ id: all[0], kind: "story", title: "T" }],
      comments: [],
      nextCursor: "again",
    }),
  });
  assert.equal((await library.findSections("Section", signal())).cut, "search");
});

test("search hits that are not stories, and this story itself, are not read", async () => {
  const { library, seen } = pickerOver({
    count: 1,
    search: (_, all) => [
      { id: SELF, kind: "story", title: "Me" },
      {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        kind: "diagram",
        title: "D",
      },
      { id: all[0], kind: "story", title: "T" },
    ],
  });
  await library.findSections("Section", signal());
  assert.ok(!seen.published.includes(SELF));
  assert.ok(!seen.published.includes("dddddddd-dddd-4ddd-8ddd-dddddddddddd"));
});

test("a draft the search finds is not offered: only a published section can be linked", async () => {
  const draft = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const { library } = pickerOver({
    count: 0,
    search: () => [{ id: draft, kind: "story", title: "Draft" }],
    reads: {
      getPublishedDocument: () => Promise.reject(notFound()),
      getDocument: () =>
        Promise.resolve({
          value: { title: "Draft", headRevisionId: "r-1" },
        }),
      getRevision: () => Promise.resolve({ yaml: storyText(1) }),
    },
  });
  assert.deepEqual(titles(await library.findSections("Section", signal())), []);
});

test("words match in any order, without regard to case or accents", async () => {
  const { library } = pickerOver({ count: 3 });
  assert.deepEqual(titles(await library.findSections("2 NUMERO", signal())), [
    sectionTitle(2),
  ]);
});

test("a failed search fails the picker, so it offers a retry instead of a short list", async () => {
  const { library } = pickerOver({
    count: 2,
    search: () => Promise.reject(new Error("server down")),
  });
  await assert.rejects(
    library.findSections("Section", signal()),
    /server down/,
  );
});

// DG-294 "Used by": the open story's consumers, narrowed to one section; a reader (403) or an
// unknown story (404) sees nothing; one read serves every section the author selects.
const CONSUMER_A = "33333333-3333-4333-8333-333333333333";
const CONSUMER_B = "44444444-4444-4444-8444-444444444444";
const CONSUMERS = {
  items: [
    {
      documentId: CONSUMER_A,
      title: "Pitch A",
      instanceCount: 3,
      exits: ["deep", "done"],
      sections: [
        { sectionId: "sec-brief", instanceCount: 2, exits: ["deep", "done"] },
        { sectionId: "sec-other", instanceCount: 1, exits: [] },
      ],
    },
    {
      documentId: CONSUMER_B,
      title: "Pitch B",
      instanceCount: 1,
      exits: [],
      sections: [{ sectionId: "sec-other", instanceCount: 1, exits: [] }],
    },
  ],
  unreadable: 2,
  capped: false,
};

function usedByOver(getStoryConsumers) {
  const asked = [];
  const library = createHostedSectionLibrary({
    storyId: SELF,
    reads: {
      getPublishedDocument: () => Promise.reject(notFound()),
      getDocument: () => Promise.reject(notFound()),
      getRevision: () => Promise.reject(notFound()),
      listLibrary: () => Promise.resolve({ items: [], nextCursor: null }),
      getStoryConsumers: (id) => {
        asked.push(id);
        return getStoryConsumers(id);
      },
    },
    onChange: () => {},
  });
  return { library, asked };
}

test("Used by lists the stories using one section, with its own count and exits, and counts the rest", async () => {
  const { library, asked } = usedByOver(() => Promise.resolve(CONSUMERS));
  assert.deepEqual(await library.usedBy("sec-brief", signal()), {
    consumers: [
      {
        documentId: CONSUMER_A,
        title: "Pitch A",
        href: `#m/doc/${CONSUMER_A}`,
        instanceCount: 2,
        exits: ["deep", "done"],
      },
    ],
    unreadable: 2,
    capped: false,
  });
  const other = await library.usedBy("sec-other", signal());
  assert.deepEqual(
    other.consumers.map((c) => [c.title, c.instanceCount]),
    [
      ["Pitch A", 1],
      ["Pitch B", 1],
    ],
  );
  assert.deepEqual((await library.usedBy("sec-none", signal())).consumers, []);
  assert.deepEqual(asked, [SELF], "one read serves every section");
});

test("Used by shows nothing to a reader or for an unknown story, and asks again after a failure", async () => {
  const refusal = (status) =>
    Object.assign(new Error("refused"), { status, name: "ManagedApiError" });
  for (const status of [403, 404]) {
    const { library } = usedByOver(() => Promise.reject(refusal(status)));
    assert.equal(await library.usedBy("sec-brief", signal()), null, status);
  }
  let calls = 0;
  const { library } = usedByOver(() => {
    calls += 1;
    return calls === 1
      ? Promise.reject(refusal(500))
      : Promise.resolve(CONSUMERS);
  });
  await assert.rejects(library.usedBy("sec-brief", signal()));
  assert.equal(
    (await library.usedBy("sec-brief", signal())).consumers.length,
    1,
  );
  assert.equal(calls, 2);
});

// DG-613 "From another story": the stories a person may read, each with the routes and scenes an
// instance may link live (owner decision C: no sharing first), read through the picker's reads.
const SCENE_LINK = `ws/${SOURCE_ID}#s-who`;
const ROUTE_LINK = `ws/${SOURCE_ID}#rt-main`;
const partsOf = (found) =>
  found.stories.map((story) => ({
    title: story.title,
    owner: story.owner?.name,
    parts: story.parts.map((p) => [p.part, p.title, p.link]),
  }));

function storyPicker(getPublishedDocument = published) {
  return createHostedSectionLibrary({
    storyId: SELF,
    reads: {
      getPublishedDocument,
      getDocument: () => Promise.reject(notFound()),
      getRevision: () => Promise.reject(notFound()),
      listLibrary: () =>
        Promise.resolve({
          items: [{ id: SOURCE_ID, kind: "story", title: "Source" }],
          nextCursor: null,
        }),
      searchDocuments: async () => ({
        items: [{ id: SOURCE_ID, kind: "story", title: "Source" }],
        comments: [],
        nextCursor: null,
      }),
    },
    onChange: () => {},
  });
}

test("DG-613: a story lists its routes, the main one first, then its scenes, each with the one exit done", async () => {
  const library = storyPicker();
  const found = await library.findStoryParts("", signal());
  assert.deepEqual(partsOf(found), [
    {
      title: "Source",
      owner: "Ana Author",
      parts: [
        ["route", "Main", ROUTE_LINK],
        ["scene", "Who the customer is", SCENE_LINK],
      ],
    },
  ]);
  assert.equal(found.cut, null);
  const [route, scene] = found.stories[0].parts;
  assert.deepEqual(route.exits, ["done"]);
  assert.deepEqual(route.inputs, []);
  assert.equal(route.story, "Source");
  // The route plays its owned section's scenes, as the resolver expands it.
  assert.deepEqual(
    route.scenes.map((s) => [s.id, s.title]),
    [["s-who", "Who the customer is"]],
  );
  assert.deepEqual(
    scene.scenes.map((s) => s.id),
    ["s-who"],
  );
  // The sections picker still lists sections only.
  const sections = await library.findSections("", signal());
  assert.deepEqual(
    sections.sections.map((s) => s.link),
    [LINK],
  );
});

test("DG-613: a query keeps the parts that match; a story whose title matches keeps them all", async () => {
  const library = storyPicker();
  assert.deepEqual(
    partsOf(await library.findStoryParts("customer", signal()))[0].parts.map(
      ([part]) => part,
    ),
    ["scene"],
  );
  assert.deepEqual(
    partsOf(await library.findStoryParts("source", signal()))[0].parts.map(
      ([part]) => part,
    ),
    ["route", "scene"],
  );
  assert.deepEqual(
    (await library.findStoryParts("no such words", signal())).stories,
    [],
  );
});

test("DG-613: a story this person may not read, or only a draft of, lists nothing", async () => {
  const refused = storyPicker(() => Promise.reject(notFound()));
  assert.deepEqual((await refused.findStoryParts("", signal())).stories, []);
});

test("DG-613: an instance of a scene or a route reads its source like a section's, naming the story", async () => {
  const library = storyPicker();
  const host = HOST.replace(LINK, SCENE_LINK).replace(
    "    - id: sec-linked\n",
    `    - id: sec-route\n      link: ${ROUTE_LINK}\n    - id: sec-linked\n`,
  );
  library.update(host, null);
  await settle();
  const scene = library.sourceOf(SCENE_LINK);
  assert.equal(scene.state, "available");
  assert.equal(scene.entry.part, "scene");
  assert.equal(scene.entry.title, "Who the customer is");
  assert.equal(scene.entry.story, "Source");
  const route = library.sourceOf(ROUTE_LINK);
  assert.equal(route.state, "available");
  assert.equal(route.entry.part, "route");
  assert.equal(route.entry.scenes.length, 1);
  assert.deepEqual(library.sourceOf(`ws/${SOURCE_ID}#s-none`), {
    state: "unavailable",
  });
});
