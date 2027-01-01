/**
 * DG-665: the card's places in the explorer, project, product, design, home, reader, table and
 * search areas: which face opens a card, what its line says, that no card here offers an action,
 * that no face button sits inside a control, and that the faces that stay pictures are no button.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  SUBJECT,
  OTHER,
  documentBody,
  folder,
  managedSession,
  page,
  respond,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
window.matchMedia = (query) => ({
  media: query,
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView = function () {};
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
for (const key of ["Event", "CustomEvent", "KeyboardEvent", "MouseEvent"])
  globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = () => new Promise(() => {});

const { runnerImport } = await import("vite");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/person-card-areas-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const { act, createElement: h, createRoot } = ui;
after(() => window.close());

const CONTROLS =
  'button, a[href], label, summary, [role="button"], [role="link"], [role="option"], [role="menuitem"], [role="tab"]';
const ADA = { id: uuid(8101), name: "Ada Byron" };
const inProviders = (element) =>
  h(
    ui.TooltipProvider,
    null,
    h(ui.GateSessionProvider, { value: managedSession() }, element),
  );

async function wait(ms = 10) {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
}
async function until(check, what) {
  for (let tries = 0; tries < 100; tries += 1) {
    if (check()) return;
    await wait();
  }
  assert.fail(`timed out waiting for ${what}`);
}
async function shown(element, look) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () => reactRoot.render(inProviders(element)));
    return await look(host);
  } finally {
    await act(async () => reactRoot.unmount());
    document.body.replaceChildren();
  }
}

const buttons = (within) => [
  ...within.querySelectorAll('[data-slot="person-button"]'),
];
const faces = (within) => [
  ...within.querySelectorAll('[data-slot="person-avatar"]'),
];

/** Opens a face's card: its place, its line and how many actions it offers. No control holds it. */
async function card(button) {
  assert.equal(button.tagName, "BUTTON");
  assert.equal(
    Boolean(button.parentElement.closest(CONTROLS)),
    false,
    `a control holds the face of ${button.getAttribute("aria-label")}`,
  );
  await act(async () => button.click());
  await until(
    () => document.querySelector('[data-slot="person-pop-line"]'),
    "the card",
  );
  const read = {
    place: button.dataset.place,
    line: document.querySelector('[data-slot="person-pop-line"]').textContent,
    actions: document.querySelectorAll(
      '[data-slot="person-pop-actions"] button',
    ).length,
  };
  await act(async () =>
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await until(
    () => !document.querySelector('[data-slot="person-pop-line"]'),
    "the card to close",
  );
  return read;
}
async function cards(within) {
  const read = [];
  for (const button of buttons(within)) read.push(await card(button));
  return read;
}
const owner = (line) => ({ place: "owner", line, actions: 0 });
const other = (line) => ({ place: "other", line, actions: 0 });

/** A picture, not a button, with the name in words beside it. */
function decoration(within, name) {
  assert.equal(buttons(within).length, 0);
  assert.ok(faces(within).length > 0, "no face is drawn");
  assert.ok(within.textContent.includes(name), `the name ${name} is not text`);
}

test("the reading page's strip and hero: the owner's face opens the card", async () => {
  await shown(
    h(ui.TrustStrip, {
      facts: {
        owner: ADA,
        updatedAt: "2026-10-25T10:00:00Z",
      },
      frontMatter: null,
      words: 200,
    }),
    async (host) => assert.deepEqual(await cards(host), [owner("Owner")]),
  );
  await shown(
    h(ui.DocumentHero, {
      position: "top",
      variant: "plain",
      align: "start",
      title: "Title",
      byline: [ADA.name],
      avatar: { subjectId: ADA.id, name: ADA.name },
      links: [],
    }),
    async (host) => assert.deepEqual(await cards(host), [owner("Owner")]),
  );
});

const person = { id: ADA.id, name: ADA.name };
const inDesign = (element, data = ui.FIXTURE_DESIGN_DATA) =>
  h(
    ui.DesignDataProvider,
    { value: data },
    h(
      ui.DesignViewProvider,
      {
        value: {
          state: "filled",
          navigate: () => {},
          phone: false,
          canEdit: true,
        },
      },
      element,
    ),
  );

test("the design area's people: each face's place and line", async () => {
  await shown(
    h(ui.PersonLine, { person, place: "history", line: "Published this" }),
    async (host) =>
      assert.deepEqual(await cards(host), [
        { place: "history", line: "Published this", actions: 0 },
      ]),
  );
  await shown(
    h(ui.PersonName, { person, line: "Published version 3" }),
    async (host) =>
      assert.deepEqual(await cards(host), [other("Published version 3")]),
  );
  const owners = ui.FIXTURE_DESIGN_DATA.owners;
  assert.ok(owners.length > 0);
  const lines = owners.map(({ scope }) => owner(`Owner · ${scope}`));
  for (const element of [
    h(ui.DesignOwners, { data: ui.FIXTURE_DESIGN_DATA }),
    inDesign(h(ui.RestrictedNotice)),
  ])
    await shown(element, async (host) =>
      assert.deepEqual(await cards(host), lines),
    );
});

test("artwork's Added by face opens the card", async () => {
  const ground = { url: "", shown: false };
  const piece = {
    id: "cover-a",
    label: "Cover",
    kind: "cover",
    format: "svg",
    description: null,
    anchor: { position: null, bleed: false },
    colours: null,
    grounds: { light: ground, dark: ground },
    usage: null,
    author: person,
    download: { url: "/cover-a.svg", filename: "cover-a.svg" },
  };
  await shown(inDesign(h(ui.ArtworkDetail, { piece })), async (host) =>
    assert.deepEqual(await cards(host), [other("Added this artwork")]),
  );
});

test("a system's owners: pictures where the card opens whole, cards in the hero and list", async () => {
  const many = [1, 2, 3, 4].map((n) => ({
    id: uuid(8200 + n),
    name: `Owner ${n}`,
  }));
  await shown(
    h(ui.OwnerFaces, { owners: many, label: null, cards: true }),
    async (host) => {
      assert.deepEqual(await cards(host), Array(3).fill(owner("Owner")));
      // Nothing lies over the faces; the fourth is a count, named for assistive technology.
      assert.equal(
        host.querySelectorAll("[data-system-owner-names]").length,
        0,
      );
      assert.equal(
        host.querySelector("[data-system-owner-more]").textContent,
        "+1",
      );
      assert.match(host.querySelector(".sr-only").textContent, /Owner 4/);
    },
  );
  // A label that counts them makes the "+1" a repetition.
  await shown(
    h(ui.OwnerFaces, { owners: many, label: "4 owners", cards: true }),
    (host) =>
      assert.equal(host.querySelectorAll("[data-system-owner-more]").length, 0),
  );
  await shown(h(ui.OwnerFaces, { owners: many, label: null }), (host) => {
    assert.equal(buttons(host).length, 0);
    assert.equal(faces(host)[0].getAttribute("aria-label"), "Owner 1");
  });
  await shown(inDesign(h(ui.DesignHome)), async (host) => {
    const grid = [...host.querySelectorAll("[data-design-system]")];
    assert.ok(grid.length > 0);
    for (const one of grid) assert.equal(buttons(one).length, 0);

    const waiting = host.querySelector('[data-list="proposals"]');
    const [first] = ui.FIXTURE_DESIGN_DATA.proposals;
    decoration(waiting, first.by.name);

    const panel = host.querySelector('[data-panel="design-owners"]');
    assert.deepEqual(
      await cards(panel),
      ui.FIXTURE_DESIGN_DATA.owners.map(({ scope }) =>
        owner(`Owner · ${scope}`),
      ),
    );

    const list = host.querySelector('button[aria-label*="ist"]');
    await act(async () => list.click());
    const rows = host.querySelector('[data-list="systems"]');
    const inRows = await cards(rows);
    assert.ok(inRows.length > 0);
    assert.deepEqual(inRows, Array(inRows.length).fill(owner("Owner")));
  });
});

test("projects: cards on the page and in the dialog, pictures in the list and a table's cell", async () => {
  await shown(
    h(ui.ProjectByline, {
      owner: { id: ADA.id, displayName: ADA.name },
      stage: null,
      followerCount: 2,
      updatedAt: undefined,
    }),
    async (host) => assert.deepEqual(await cards(host), [owner("Owner")]),
  );
  await shown(
    h(ui.ProjectPeople, {
      documentId: uuid(8301),
      folderId: uuid(8302),
      owner: { id: ADA.id, displayName: ADA.name },
      contributors: [
        { id: uuid(8303), displayName: "Jana S", since: "2026-09-12" },
      ],
      applications: [
        {
          id: uuid(8304),
          projectDocumentId: uuid(8301),
          applicant: { id: uuid(8305), displayName: "Pierre L" },
          note: "Yes",
          createdAt: "2026-10-25T10:00:00Z",
          status: "open",
          decidedBy: null,
          decidedAt: null,
          comment: null,
        },
      ],
      followerCount: 14,
      etag: '"1"',
      open: false,
      onResolved() {},
      onChanged() {},
    }),
    async (host) => {
      const read = await cards(host);
      assert.equal(read.length, 3);
      assert.ok(read.every((one) => one.place === "other" && !one.actions));
      const lines = read.map((one) => one.line);
      // Each line is the one written on the row; on the card it starts with a capital.
      const written = host.textContent.toLowerCase();
      for (const line of lines.filter(Boolean))
        assert.ok(written.includes(line.toLowerCase()), line);
      assert.match(lines.join("|"), /^Applied /);
      assert.match(lines.join("|"), /since /);
    },
  );
  await shown(
    h(ui.ProjectPersonDialog, {
      open: true,
      onOpenChange() {},
      title: "Transfer",
      description: "Choose",
      submit: "Transfer",
      folderId: uuid(8302),
      candidates: [
        { id: ADA.id, displayName: ADA.name, role: "Contributor" },
        { id: uuid(8306), displayName: "Mira K", role: "Co-owner" },
      ],
      exclude: [],
      onSubmit: async () => {},
    }),
    async () => {
      const dialog = document.querySelector('[role="dialog"]');
      assert.deepEqual(await cards(dialog), [
        other("Contributor"),
        other("Co-owner"),
      ]);
    },
  );
  // The list and a table's person cell keep pictures: the name is text beside the face.
  await shown(
    h(ui.ProjectList, {
      cards: [
        {
          documentId: uuid(8401),
          name: "Atlas",
          slug: "atlas",
          type: "software",
          stage: "building",
          owner: { id: ADA.id, displayName: ADA.name },
          tags: [],
          lastRelease: null,
          lastActivityAt: "2026-10-25T10:00:00Z",
          draft: false,
        },
      ],
    }),
    (host) => decoration(host.querySelector("tbody"), ADA.name),
  );
  await shown(
    h(ui.CellView, {
      column: { id: "c1", name: "Lead", type: "person" },
      raw: ADA.id,
      personName: () => ADA.name,
    }),
    (host) => decoration(host, ADA.name),
  );
});

test("a project handed over: a contributor who is also co-owner is named as both", async () => {
  const both = { id: uuid(8311), displayName: "Jana S" };
  const plain = { id: uuid(8312), displayName: "Mira K" };
  const shelf = folder({ name: "Project", ownerIds: [SUBJECT] });
  ui.configureManaged({
    client: ui.createManagedClient(async (url) => {
      if (url === `/api/v1/folders/${shelf.id}`)
        return respond(200, shelf, { ETag: '"p"' });
      if (url === `/api/v1/folders/${shelf.id}/grants`)
        return respond(
          200,
          page([
            grant(
              { role: "folder-owner" },
              {
                type: "user",
                subjectId: both.id,
                displayName: both.displayName,
              },
            ),
          ]),
          { ETag: '"p"' },
        );
      return respond(200, page([]));
    }),
  });
  await shown(
    h(ui.ProjectPeople, {
      documentId: uuid(8301),
      folderId: shelf.id,
      owner: { id: SUBJECT, displayName: "Dana Example" },
      contributors: [both, plain].map((p) => ({ ...p, since: "2026-09-12" })),
      applications: [],
      followerCount: 0,
      etag: '"1"',
      open: true,
      onResolved() {},
      onChanged() {},
    }),
    async (host) => {
      const transfer = () =>
        host.querySelector('[data-slot="project-transfer"]');
      await until(
        () => transfer() && /co-owner/.test(host.textContent),
        "the grants",
      );
      await act(async () => transfer().click());
      await until(
        () => document.querySelector('[role="dialog"]'),
        "the transfer dialog",
      );
      assert.deepEqual(await cards(document.querySelector('[role="dialog"]')), [
        other("Contributor · Co-owner"),
        other("Contributor"),
      ]);
    },
  );
});

test("a design's newer version: its author proposed it, whoever approved it", async () => {
  const entry = (createdAt) => ({
    version: "2.1.0",
    look: {},
    publication: {
      id: uuid(8501),
      number: 2,
      createdAt,
      author: { id: ADA.id, displayName: ADA.name },
    },
  });
  await shown(
    h(ui.NewerVersion, { entry: entry("2026-10-25T10:00:00Z") }),
    async (host) => {
      const [read] = await cards(host);
      assert.equal(read.place, "history");
      assert.match(read.line, /^Proposed this version · published .*2026/);
    },
  );
  await shown(h(ui.NewerVersion, { entry: entry("soon") }), async (host) =>
    assert.equal((await cards(host))[0].line, "Proposed this version"),
  );
});

test("the product page and its editor: owner, and people under their category", async () => {
  await shown(
    h(ui.ProductByline, {
      resolved: {
        document: { owner: { id: ADA.id, displayName: ADA.name } },
      },
    }),
    async (host) => assert.deepEqual(await cards(host), [owner("Owner")]),
  );
  const people = [["product-manager", [{ id: ADA.id, displayName: ADA.name }]]];
  await shown(h(ui.ProductPeople, { product: { people } }), async (host) => {
    const label = host.querySelector("dt").textContent;
    assert.deepEqual(await cards(host), [other(label)]);
  });
  await shown(
    h(ui.PeopleEditor, {
      editing: {
        draft: { people: [["product-manager", [ADA.id]]] },
        write() {},
      },
      people,
    }),
    async (host) => {
      const [read] = await cards(host);
      assert.equal(read.place, "other");
      assert.equal(read.actions, 0);
      assert.ok(host.textContent.includes(read.line), read.line);
    },
  );
});

test("Since your last visit: a person's row opens their card, the product's row does not", async () => {
  const value = {
    since: "2026-10-01T00:00:00Z",
    items: [
      {
        kind: "document-shared",
        at: "2026-10-25T10:00:00Z",
        actor: { id: ADA.id, displayName: ADA.name },
        target: { type: "document", id: uuid(8501), title: "Plan" },
      },
      {
        kind: "document-shared",
        at: "2026-10-25T10:00:00Z",
        actor: null,
        target: { type: "document", id: uuid(8502), title: "Map" },
      },
    ],
  };
  const state = { status: "ready", value, error: null, timedOut: false };
  const home = {
    now: Date.parse("2026-10-26T10:00:00Z"),
    slots: {
      since: {
        store: { subscribe: () => () => {}, get: () => state },
        retry() {},
      },
    },
  };
  await shown(h(ui.SinceSlot, { home }), async (host) => {
    const [mine, theirs] = host.querySelectorAll(
      '[data-slot="home-since-row"]',
    );
    const line = mine.lastElementChild.lastElementChild.textContent;
    assert.deepEqual(await cards(mine), [other(line)]);
    assert.equal(buttons(theirs).length, 0);
    assert.equal(faces(theirs).length, 1);
  });
});

const actions = new Proxy({}, { get: () => () => {} });
const preview = (row) =>
  h(ui.ResultPreview, {
    row,
    part: 0,
    onPart() {},
    path: "Shared",
    actions,
    copied: null,
  });

test("the search preview: the owner's and a comment author's card, outside any option", async () => {
  const hit = {
    id: "doc-1",
    title: "Hybrid",
    kind: "doc",
    source: "publication",
    titleRanges: [],
    matches: [],
    parts: [],
    owner: { id: ADA.id, displayName: ADA.name },
  };
  await shown(preview({ type: "hit", key: "k", hit }), async (host) =>
    assert.deepEqual(await cards(host), [owner("Owner")]),
  );
  ui.configureManaged({
    client: ui.createManagedClient(async () => new Promise(() => {})),
  });
  const comment = {
    threadId: uuid(8601),
    entryId: uuid(8602),
    documentId: uuid(8603),
    documentTitle: "Hybrid",
    kind: "doc",
    anchor: null,
    status: "open",
    snippet: "Look here",
    snippetRanges: [],
    author: { id: ADA.id, displayName: ADA.name },
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-27T10:00:00.000Z",
  };
  await shown(preview({ type: "comment", key: "c", comment }), async (host) => {
    const [read, ...rest] = await cards(host);
    assert.equal(rest.length, 0);
    assert.equal(read.place, "comment");
    // The day it was written, not the later one it was edited.
    assert.match(read.line, /^Wrote this · .*20/);
    assert.doesNotMatch(read.line, /27/);
    // The preview has no reply control, so the card has none either.
    assert.equal(read.actions, 0);
  });
});

test("the explorer's details: owner, contributors, a group, and who saved what", async () => {
  let team = folder({ name: "Team", ownerIds: [SUBJECT] });
  const held = (type, subjectId, displayName) =>
    grant({ role: "folder-owner" }, { type, subjectId, displayName });
  let owners = [held("user", OTHER, "Bea Author")];
  const serve = () => {
    ui.configureManaged({
      client: ui.createManagedClient(async (url) => {
        if (url === "/api/auth/csrf") return respond(200, { token: "t" });
        if (url === `/api/v1/folders/${team.id}`)
          return respond(200, team, { ETag: '"p"' });
        if (url === `/api/v1/folders/${team.id}/grants`)
          return respond(200, page(owners), { ETag: '"p"' });
        return respond(200, page([]));
      }),
    });
    const state = ui.managedNavStore.get();
    ui.managedNavStore.set({
      index: { ...state.index, status: "ready", folders: [team] },
      public: { status: "ready", area: { status: "absent" }, error: null },
    });
  };
  serve();
  ui.explorerStore.set({ open: true, folderId: team.id, selection: null });
  await shown(
    h(ui.SidebarProvider, null, h(ui.ExplorerPanel, { folder: team })),
    async (host) => {
      // The owners come first, the access list a moment later.
      await until(() => buttons(host).length === 2, "the owner and the access");
      assert.deepEqual(await cards(host), [
        owner("Owner"),
        { place: "access", line: "Co-owner", actions: 0 },
      ]);
    },
  );
  owners = [held("group", null, "Platform Team")];
  team = folder({ name: "Squad", ownerIds: [SUBJECT] });
  serve();
  ui.explorerStore.set({ open: true, folderId: team.id, selection: null });
  await shown(
    h(ui.SidebarProvider, null, h(ui.ExplorerPanel, { folder: team })),
    async (host) => {
      await until(
        () => host.querySelector('[data-kind="team"]'),
        "the group's face",
      );
      decoration(host, "Platform Team");
    },
  );
});

test("the explorer's document details: owner, contributor and who saved each version", async () => {
  const shelf = folder({ name: "Shelf", ownerIds: [SUBJECT] });
  const draft = documentBody({ folderId: shelf.id, title: "Draft" });
  const saved = (actorId) => revision({ documentId: draft.id, actorId });
  ui.configureManaged({
    client: ui.createManagedClient(async (url) => {
      if (url === "/api/auth/csrf") return respond(200, { token: "t" });
      if (String(url).startsWith(`/api/v1/documents/${draft.id}/revisions`))
        return respond(200, page([saved(SUBJECT), saved(OTHER)]));
      return respond(200, page([]));
    }),
  });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    index: { ...state.index, status: "ready", folders: [shelf] },
    public: { status: "ready", area: { status: "absent" }, error: null },
    documents: {
      [shelf.id]: {
        status: "ready",
        error: null,
        items: [draft],
        cursors: { mine: null, "shared-drafts": null, library: null },
      },
    },
  });
  ui.explorerStore.set({ open: true, folderId: shelf.id, selection: draft.id });
  await shown(
    h(ui.SidebarProvider, null, h(ui.ExplorerPanel, { folder: shelf })),
    async (host) => {
      const section = (id) =>
        host.querySelector(`[data-detail-section="${id}"]`);
      await until(
        () => buttons(section("history") ?? host).length > 1,
        "the versions",
      );
      const people = await cards(section("people"));
      assert.deepEqual(people[0], owner("Owner"));
      assert.deepEqual(people.slice(1), [other("Contributor · 1 version")]);
      // The row says "You"; the card and its button carry the name.
      const [mine] = buttons(section("history"));
      assert.ok(mine.getAttribute("aria-label").includes("Dana Example"));
      assert.match(section("history").textContent, /You/);
      const versions = await cards(section("history"));
      assert.equal(versions.length, 2);
      for (const one of versions) {
        assert.equal(one.place, "history");
        assert.match(one.line, /^Version from \S/);
        // The section has no Compare, so the card has none either.
        assert.equal(one.actions, 0);
      }
    },
  );
});
