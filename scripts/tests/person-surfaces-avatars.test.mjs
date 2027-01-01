/**
 * Owner rule 2026-10-27: wherever a person appears, the shared avatar stands beside the name. The
 * editing banner (who holds the lock, who asks to take over) and the compare header's version
 * pills (who wrote each version), mounted in jsdom. Nothing is fetched or written. Owner
 * decision 2026-10-29: the same person's avatar has one colour on all of them, the admin list's
 * and a comment card's too, and their comment marks draw in it.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { folder, managedSession } from "./helpers/managed-ui-fixtures.mjs";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Radix's popper measures its content, and the side bar asks for the window's width; jsdom does
// neither. Radix's layers dispatch a CustomEvent on the page's elements: jsdom's, not Node's own.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= (query) => ({
  media: query,
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.CustomEvent = window.CustomEvent;
// The banner's lock client asks the server on mount; an answer that never comes keeps the
// scripted lock below in place.
globalThis.fetch = () => new Promise(() => {});

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/person-surfaces-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

after(() => window.close());

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  return {
    host,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const dana = {
  id: "subject-dana",
  displayName: "Dana Reviewer",
  markerColor: 2,
};
const omar = { id: "subject-omar", displayName: "Omar Owner", markerColor: 0 };
const lock = (overrides) => ({
  documentId: "doc-1",
  holder: dana,
  mine: false,
  expiresAt: "2026-10-28T10:00:00Z",
  takeoverRequest: null,
  viewers: [],
  heartbeatSeconds: 10,
  expirySeconds: 120,
  ...overrides,
});

test("Editing banner: the lock holder's avatar stands beside 'is editing'", async () => {
  ui.presenceStore.set({
    locks: { "doc-1": lock({}) },
    asking: {},
    notice: {},
  });
  const view = await mount(h(ui.EditingBanner, { documentId: "doc-1" }));
  try {
    const banner = view.host.querySelector('[data-slot="editing-banner"]');
    assert.match(banner.textContent, /Dana Reviewer is editing/);
    const avatar = banner.querySelector('[data-slot="person-avatar"]');
    assert.ok(avatar, "the holder's avatar is in the banner");
    assert.match(avatar.textContent, /DR/);
  } finally {
    await view.unmount();
  }
});

test("Editing banner: a take-over request shows the asker's avatar", async () => {
  ui.presenceStore.set({
    locks: {
      "doc-1": lock({
        holder: omar,
        mine: true,
        takeoverRequest: {
          requestedBy: dana,
          requestedAt: "2026-10-28T09:59:00Z",
        },
      }),
    },
    asking: {},
    notice: {},
  });
  const view = await mount(h(ui.EditingBanner, { documentId: "doc-1" }));
  try {
    const banner = view.host.querySelector('[data-slot="editing-banner"]');
    assert.match(banner.textContent, /Dana Reviewer asks to take over/);
    const avatar = banner.querySelector('[data-slot="person-avatar"]');
    assert.ok(avatar, "the asker's avatar is in the banner");
    assert.match(avatar.textContent, /DR/);
  } finally {
    await view.unmount();
  }
});

const revision = (id, author) => ({
  id,
  documentId: "doc-1",
  parentRevisionId: null,
  restoredFromRevisionId: null,
  actorId: author?.id ?? "subject-x",
  createdAt: "2026-10-27T09:00:00Z",
  summary: `Summary ${id}`,
  yaml: "",
  contentHash: "h",
  schemaVersion: "1",
  valid: true,
  diagnostics: [],
  lineage: null,
  reviewBasePublicationId: null,
  ...(author ? { author } : {}),
});

test("Compare header: each version pill shows its author's avatar beside the name", async () => {
  const view = await mount(
    h(ui.CompareHeader, {
      before: revision("r1", dana),
      after: revision("r2", omar),
      headRevisionId: "r2",
      canRestore: false,
      busy: false,
      onSwap: () => {},
      onRestore: () => {},
    }),
  );
  try {
    const pills = [
      ...view.host.querySelectorAll('[data-slot="compare-version"]'),
    ];
    assert.equal(pills.length, 2);
    for (const [pill, initials, name] of [
      [pills[0], /DR/, /Dana Reviewer · Summary r1/],
      [pills[1], /OO/, /Omar Owner · Summary r2/],
    ]) {
      assert.match(pill.textContent, name);
      const avatar = pill.querySelector('[data-slot="person-avatar"]');
      assert.ok(avatar, "the author's avatar is in the pill");
      assert.match(avatar.textContent, initials);
    }
  } finally {
    await view.unmount();
  }
});

test("Compare header: a version without an author shows no avatar", async () => {
  const view = await mount(
    h(ui.CompareHeader, {
      before: revision("r1", null),
      after: revision("r2", null),
      headRevisionId: "r2",
      canRestore: false,
      busy: false,
      onSwap: () => {},
      onRestore: () => {},
    }),
  );
  try {
    assert.equal(
      view.host.querySelectorAll('[data-slot="person-avatar"]').length,
      0,
    );
  } finally {
    await view.unmount();
  }
});

// Owner decision 2026-10-29 ("one avatar colour everywhere"): a person's avatar has one colour,
// from a hash of their id, on every surface, and their comment marks draw in it. The stored
// marker index (Dana's is 2, Omar's 0) is not read.
test("one avatar colour: the same person has the same ink on every surface, and their marks match", async () => {
  ui.presenceStore.set({
    locks: { "doc-1": lock({}) },
    asking: {},
    notice: {},
  });
  const views = [
    await mount(h(ui.EditingBanner, { documentId: "doc-1" })),
    await mount(
      h(ui.CompareHeader, {
        before: revision("r1", dana),
        after: revision("r2", omar),
        headRevisionId: "r2",
        canRestore: false,
        busy: false,
        onSwap: () => {},
        onRestore: () => {},
      }),
    ),
    await mount(h(ui.PersonName, { user: dana, self: false })),
    await mount(
      h(ui.AuthorAvatar, {
        subjectId: dana.id,
        name: dana.displayName,
        resolved: false,
      }),
    ),
  ];
  try {
    const inkOf = (view, index = 0) =>
      view.host
        .querySelectorAll('[data-slot="person-avatar"]')
        [index]?.getAttribute("data-ink");
    const danaInk = ui.personInk(dana.id);
    const [banner, compare, admin, comment] = views;
    assert.equal(inkOf(banner), danaInk, "editing banner");
    assert.equal(inkOf(compare, 0), danaInk, "compare header");
    assert.equal(inkOf(admin), danaInk, "admin user list");
    assert.equal(inkOf(comment), danaInk, "comment card");
    assert.equal(
      ui.threadInk({ authorId: dana.id, status: "open" }),
      danaInk,
      "comment marks",
    );
    // Omar is another person, with his own id's ink, not his stored index's.
    assert.equal(inkOf(compare, 1), ui.personInk(omar.id));
    // Every surface washes the initials in that ink.
    for (const view of [banner, compare, admin, comment]) {
      const fallback = view.host.querySelector(
        '[data-slot="person-avatar"] [data-slot="avatar-fallback"]',
      );
      assert.ok(fallback, "initials are shown");
      assert.ok(
        fallback.getAttribute("style")?.includes(danaInk),
        `the initials take ${danaInk}`,
      );
    }
  } finally {
    for (const view of views) await view.unmount();
  }
});

test("one avatar colour: a resolved thread's author face turns pencil grey, as its marks do", async () => {
  const view = await mount(
    h(ui.AuthorAvatar, {
      subjectId: dana.id,
      name: dana.displayName,
      resolved: true,
    }),
  );
  try {
    assert.equal(
      view.host
        .querySelector('[data-slot="person-avatar"]')
        .getAttribute("data-ink"),
      ui.RESOLVED_INK,
    );
    assert.equal(
      ui.threadInk({ authorId: dana.id, status: "resolved" }),
      ui.RESOLVED_INK,
    );
  } finally {
    await view.unmount();
  }
});

// DG-664: every face is drawn in a named size. A face beside a written name is decoration.
const facesOf = (host) => [
  ...host.querySelectorAll('[data-slot="person-avatar"]'),
];
const sizesOf = (host) =>
  facesOf(host).map((face) => face.getAttribute("data-face-size"));
const noop = () => {};

test("DG-664: the compare header's faces are 16 px and decoration", async () => {
  const view = await mount(
    h(ui.CompareHeader, {
      before: revision("r1", dana),
      after: revision("r2", omar),
      headRevisionId: "r2",
      canRestore: false,
      busy: false,
      onSwap: noop,
      onRestore: noop,
    }),
  );
  try {
    assert.deepEqual(sizesOf(view.host), ["2xs", "2xs"]);
    for (const face of facesOf(view.host))
      assert.equal(face.getAttribute("aria-hidden"), "true");
  } finally {
    await view.unmount();
  }
});

const threadSummary = (status) => ({
  id: "t1",
  documentId: "doc-1",
  status,
  mode: "comment",
  anchor: { kind: "asset" },
  anchorLabel: "The whole diagram",
  anchorState: "current",
  createdBy: dana.id,
  createdAt: "2026-10-27T09:00:00Z",
  lastReadAt: "2026-10-27T09:00:00Z",
  author: dana,
  firstEntry: { body: "Is this right?" },
  entryCount: 3,
  participantIds: [dana.id, omar.id],
  participantCount: 2,
});

const card = (status, reading) =>
  h(ui.ThreadCard, {
    thread: threadSummary(status),
    number: 1,
    shownPublication: null,
    focused: false,
    reading,
  });

test("DG-664: a comment card draws its author at 32 px and the participants at 24 px; in the reader panel 24 and 20", async () => {
  for (const [reading, sizes] of [
    [false, ["md", "sm", "sm"]],
    [true, ["sm", "xs", "xs"]],
  ]) {
    const view = await mount(card("open", reading));
    try {
      assert.deepEqual(sizesOf(view.host), sizes, `reading ${reading}`);
    } finally {
      await view.unmount();
    }
  }
});

test("DG-664: a resolved card's author face is pencil grey", async () => {
  const view = await mount(card("resolved", false));
  try {
    assert.equal(
      facesOf(view.host)[0].getAttribute("data-ink"),
      ui.RESOLVED_INK,
    );
  } finally {
    await view.unmount();
  }
});

test("DG-664: a thread's participants are one face stack, named once by their group", async () => {
  ui.comments.store.set({
    ...ui.comments.store.get(),
    people: { [dana.id]: dana, [omar.id]: omar },
  });
  const view = await mount(
    h(ui.ParticipantStack, { ids: [dana.id, omar.id], total: 6 }),
  );
  try {
    const group = view.host.querySelector('[data-slot="comment-participants"]');
    assert.equal(group.getAttribute("role"), "group");
    assert.equal(
      group.getAttribute("aria-label"),
      "In this thread: Dana Reviewer, Omar Owner, +4 more",
    );
    const stack = group.querySelector('[data-slot="face-stack"]');
    assert.equal(stack.getAttribute("aria-hidden"), "true");
    assert.equal(
      stack.querySelector('[data-slot="face-stack-more"]').firstChild
        .textContent,
      "+4",
    );
    assert.deepEqual(sizesOf(view.host), ["sm", "sm"]);
  } finally {
    await view.unmount();
    ui.comments.store.set({ ...ui.comments.store.get(), people: {} });
  }
});

test("DG-664: a participant whose name is not loaded is counted in the group's name", async () => {
  ui.comments.store.set({
    ...ui.comments.store.get(),
    people: { [dana.id]: dana },
  });
  const view = await mount(
    h(ui.ParticipantStack, { ids: [dana.id, omar.id], total: 2 }),
  );
  try {
    assert.equal(
      view.host
        .querySelector('[data-slot="comment-participants"]')
        .getAttribute("aria-label"),
      "In this thread: Dana Reviewer, +1 more",
    );
  } finally {
    await view.unmount();
    ui.comments.store.set({ ...ui.comments.store.get(), people: {} });
  }
});

const markThread = (id, status, person = dana) => ({
  id,
  number: Number(id.slice(1)),
  authorId: person.id,
  authorName: person.displayName,
  firstLine: "Is this right?",
  createdAt: "2026-10-27T09:00:00Z",
  status,
});
const place = {
  x: 0,
  y: 0,
  height: 32,
  width: 100,
  focused: false,
  onFocus: noop,
};

test("DG-664: a comment chip's face is 24 px with a ring, grey once resolved", async () => {
  for (const [status, ink] of [
    ["open", ui.personInk(dana.id)],
    ["resolved", ui.RESOLVED_INK],
  ]) {
    const view = await mount(
      h(ui.CommentChip, {
        ...place,
        thread: markThread("t1", status),
        now: Date.parse("2026-10-27T10:00:00Z"),
        onOpen: noop,
      }),
    );
    try {
      const face = view.host.querySelector(
        '[data-slot="comment-chip-avatar"] [data-slot="person-avatar"]',
      );
      assert.equal(face.getAttribute("data-face-size"), "sm");
      assert.equal(face.getAttribute("data-ink"), ink);
      assert.equal(face.getAttribute("aria-hidden"), "true");
      assert.ok(face.querySelector('[data-slot="person-face-ring"]'));
      assert.equal(face.getAttribute("data-state"), null, "no state is known");
    } finally {
      await view.unmount();
    }
  }
});

test("DG-664: a comment cluster is a ringed face stack of three, with its own count", async () => {
  const view = await mount(
    h(ui.CommentCluster, {
      ...place,
      threads: [
        markThread("t1", "open"),
        markThread("t2", "resolved", omar),
        markThread("t3", "open", omar),
        markThread("t4", "open"),
      ],
      onOpenMany: noop,
    }),
  );
  try {
    const items = [
      ...view.host.querySelectorAll('[data-slot="face-stack-item"]'),
    ];
    assert.equal(items.length, 3);
    for (const item of items) assert.ok(item.hasAttribute("data-ringed"));
    assert.deepEqual(
      facesOf(view.host).map((face) => face.getAttribute("data-ink")),
      [ui.personInk(dana.id), ui.RESOLVED_INK, ui.personInk(omar.id)],
    );
    assert.equal(
      view.host.querySelectorAll('[data-slot="face-stack-more"]').length,
      0,
    );
    assert.equal(
      view.host.querySelector('[data-slot="comment-cluster-count"]')
        .textContent,
      "4",
    );
  } finally {
    await view.unmount();
  }
});

test("DG-664: a cluster of one thread is its chip's face alone, no stack", async () => {
  const view = await mount(
    h(ui.CommentCluster, {
      ...place,
      threads: [markThread("t1", "open")],
      onOpenMany: noop,
    }),
  );
  try {
    assert.equal(
      view.host.querySelectorAll('[data-slot="face-stack"]').length,
      0,
    );
    const faces = view.host.querySelectorAll(
      '[data-slot="comment-chip-avatar"] [data-slot="person-avatar"]',
    );
    assert.equal(faces.length, 1);
    assert.equal(faces[0].getAttribute("data-face-size"), "sm");
  } finally {
    await view.unmount();
  }
});

// DG-664: one face for every person, at six named sizes. The guard reads all of src.
const source = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** The face itself: the one place that draws a person on the library's avatar. */
const FACE = "src/managed/person-face.tsx";
/** Named exception: Settings' profile preview is the editor of the picture, not a face of it (it
 * previews a file that is not saved yet, beside the upload and remove actions). */
const PICTURE_EDITOR = "src/settings/profile-section.tsx";
const LIBRARY = "@elabs-ai/components-ui";
const RAW_AVATAR = /^Avatar(?:Group|Image|Fallback)?$/;

/** What one source file does that only the face may do. */
function faceBreaks(file, text) {
  const breaks = [];
  if (/PersonAvatar|LegacyPersonFace/.test(text))
    breaks.push("names the former component");
  // A stylesheet, a selector in a class name or an import of the former module.
  if (
    text.includes("person-avatar") &&
    file !== FACE &&
    file !== "src/index.css"
  )
    breaks.push("reaches for person-avatar");
  if (!/\.tsx?$/.test(file)) return breaks;

  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const faces = new Set(["PersonFace", "FaceStack"]);
  const library = [];
  for (const node of tree.statements) {
    if (
      !(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) ||
      !node.moduleSpecifier
    )
      continue;
    const bindings = node.importClause?.namedBindings ?? node.exportClause;
    const fromLibrary = node.moduleSpecifier.text.startsWith("@elabs-ai/");
    // A barrel would hand the avatar on under a local path.
    if (
      node.moduleSpecifier.text === LIBRARY &&
      ts.isExportDeclaration(node) &&
      !node.exportClause
    )
      breaks.push("passes the whole library on");
    for (const { name, propertyName } of bindings?.elements ?? []) {
      const imported = (propertyName ?? name).text;
      if (imported === "PersonFace" || imported === "FaceStack")
        faces.add(name.text);
      if (fromLibrary && RAW_AVATAR.test(imported)) library.push(imported);
    }
    // `import * as ui`: the members it reaches.
    if (fromLibrary && bindings?.name)
      for (const [, member] of text.matchAll(
        new RegExp(`\\b${bindings.name.text}\\.(Avatar\\w*)`, "g"),
      ))
        library.push(member);
  }
  for (const name of new Set(library))
    if (name === "AvatarGroup" || (file !== FACE && file !== PICTURE_EDITOR))
      breaks.push(`takes the library's ${name}`);

  const visit = (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      faces.has(node.tagName.getText().split(".").at(-1))
    )
      for (const attribute of node.attributes.properties) {
        const name = attribute.name?.getText();
        if (name === "className" || name === "style")
          breaks.push(`sizes a face with ${name}`);
      }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0]?.text === LIBRARY &&
      /\bAvatar(?:Group|Image|Fallback)?\b/.test(text)
    )
      breaks.push("loads the library's avatar late");
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return breaks;
}

test("DG-664: no person is drawn but by the face, at its own sizes", () => {
  const files = readdirSync(new URL("../../src/", import.meta.url), {
    recursive: true,
  })
    .filter((file) => /\.(?:tsx?|m?js|css)$/.test(file))
    .map((file) => `src/${file}`);
  // The two ways round the import check are caught.
  for (const text of [
    'export * from "@elabs-ai/components-ui";',
    'const { Avatar } = await import("@elabs-ai/components-ui");',
  ])
    assert.equal(faceBreaks("src/probe.ts", text).length, 1, text);
  // The scan reaches what it guards.
  assert.ok(files.includes(FACE) && files.includes(PICTURE_EDITOR));
  assert.ok(files.includes("src/managed/document-reader-panel.css"));
  assert.deepEqual(
    files.flatMap((file) =>
      faceBreaks(file, source(file)).map((what) => `${file}: ${what}`),
    ),
    [],
  );
});

test("issue #26: the owner's avatar opens their card on focus and on a tap, and Escape closes it", async () => {
  const view = await mount(
    h(ui.PersonButton, {
      person: { subjectId: dana.id, name: dana.displayName },
      size: "xs",
      place: "owner",
      line: "Shares this folder from their Personal area",
    }),
  );
  // Its name on focus, its card on a tap: one element (DG-665).
  const card = () => document.body.querySelector('[data-slot="person-pop"]');
  try {
    const trigger = view.host.querySelector('[data-slot="person-button"]');
    assert.equal(trigger.tagName, "BUTTON");
    assert.equal(trigger.getAttribute("aria-label"), "Owner: Dana Reviewer");
    assert.ok(trigger.querySelector('[data-slot="person-avatar"]'));
    assert.equal(card(), null, "closed until hovered or focused");
    // Keyboard focus opens it after the hover delay.
    await act(async () => {
      trigger.focus();
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    assert.ok(card(), "focus opens the card");
    // Portaled to the page, so the scrolling sidebar never clips it.
    assert.equal(view.host.contains(card()), false);
    assert.equal(
      card().querySelector('[data-slot="person-pop-name"]').textContent,
      "Dana Reviewer",
    );
    assert.match(
      card().textContent,
      /Shares this folder from their Personal area/,
    );
    assert.equal(
      card()
        .querySelector('[data-slot="person-avatar"]')
        .getAttribute("data-ink"),
      ui.personInk(dana.id),
    );
    await act(async () => {
      document.activeElement.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    assert.equal(card(), null, "Escape closes it");
    // A tap (no hover on a touch screen) opens it at once.
    await act(async () => trigger.click());
    assert.ok(card(), "a click opens the card");
  } finally {
    await view.unmount();
  }
});

/**
 * DG-665: the places that had the old card, and what each face is there. None stands inside another
 * control: the side bar's is beside its row's button, and the picker's and the chooser's trees have
 * a slot for controls of their own. The story studio's four are in story-studio-chooser.test.mjs.
 */
const OWNER_PLACES = {
  "src/managed/navigation.tsx": 1,
  "src/managed/reference-picker/reference-picker-dialog.tsx": 1,
  "src/story-studio/section-studio.tsx": 1,
  "src/story-studio/studio-chooser.tsx": 3,
};

test("DG-665: an owner's face is a button in the six places that had the old card", () => {
  for (const [file, uses] of Object.entries(OWNER_PLACES)) {
    assert.equal(source(file).split("<PersonButton").length - 1, uses, file);
    assert.equal(source(file).split('place="owner"').length - 1, uses, file);
  }
  const old = readdirSync(new URL("../../src/", import.meta.url), {
    recursive: true,
  })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) =>
      /PersonCard(?:Avatar|Details)\b/.test(source(`src/${file}`)),
    );
  assert.deepEqual(old, [], "the old card is gone");
});

/**
 * DG-665: every face that opens no card, by file: how many, and why. All others are `PersonButton`.
 * A control cannot hold another one, so a face inside a row, link, option or menu entry that opens
 * as a whole stays a picture; groups and product names are not people with a card.
 */
const PICTURES = {
  "src/comments/comment-composer.tsx": [
    2,
    "yourself above your own draft; a mention's option",
  ],
  "src/comments/comments-panel.tsx": [1, "inside Add comment"],
  "src/comments/marks/comment-chip.tsx": [2, "inside a mark's button"],
  "src/comments/thread-card.tsx": [
    3,
    "AuthorAvatar itself; the participants' pile and a listed comment, inside a card's button",
  ],
  "src/design/design-home.tsx": [
    3,
    "a system's owners and editors, inside its card; a waiting row's button",
  ],
  "src/explorer/explorer-browser.tsx": [2, "inside a row that opens"],
  "src/explorer/explorer-item-parts.tsx": [1, "inside a card that opens"],
  "src/explorer/explorer-panel.tsx": [1, "a team"],
  "src/managed/access-people.tsx": [2, "a group"],
  "src/managed/admin/common.tsx": [1, "no screen draws it today"],
  "src/managed/admin/handover-tab.tsx": [1, "the former owners' pile"],
  "src/managed/admin/users-table.tsx": [1, "inside a row that opens"],
  "src/managed/home/since-slot.tsx": [1, "the product's own row"],
  "src/managed/people-picker.tsx": [1, "inside an option"],
  "src/managed/project/project-card.tsx": [1, "inside a card that opens"],
  "src/managed/project/projects-board.tsx": [1, "a cell of the list"],
  "src/managed/tables/table-cell-editors.tsx": [1, "a cell, edited in place"],
  "src/presence/people-list.tsx": [1, "inside the list's own button"],
  "src/reviews/proposal-list.tsx": [1, "inside a row's link"],
  "src/shell/access-section.tsx": [1, "inside the account menu's button"],
  "src/shell/search-modal/result-row.tsx": [2, "inside a result"],
  "src/story-player/explore/story-board.tsx": [
    1,
    "the page knows the owner by name only",
  ],
};
/** The face, its pile and its card are made of plain faces. */
const PARTS = [
  FACE,
  "src/managed/person-face-stack.tsx",
  "src/managed/person-card.tsx",
];

test("DG-665: a face opens its card, except the listed ones", () => {
  const plain = {};
  for (const name of readdirSync(new URL("../../src/", import.meta.url), {
    recursive: true,
  })) {
    const file = `src/${name}`;
    if (!file.endsWith(".tsx") || PARTS.includes(file)) continue;
    const count = source(file).match(
      /<(?:PersonFace|FaceStack|AuthorAvatar)\b/g,
    )?.length;
    if (count) plain[file] = count;
  }
  assert.deepEqual(
    plain,
    Object.fromEntries(
      Object.entries(PICTURES).map(([file, [count]]) => [file, count]),
    ),
  );
});

test("DG-665: a design's version names the design's owner, not who published it", () => {
  const list = source("src/design/story-design-editor.tsx")
    .split("design.versions.map")[1]
    .split("</ol>")[0];
  assert.match(
    list,
    /person=\{entry\.by\}[\s\S]*?place="owner"\s+line="Owner"/,
  );
});

/** Clicks the one owner's face in `host` and reads its card. */
async function ownerCard(host) {
  const [face, ...more] = host.querySelectorAll('[data-slot="person-button"]');
  assert.equal(more.length, 0);
  assert.equal(
    Boolean(face.parentElement.closest("button, a, [role=option]")),
    false,
    "inside no other control",
  );
  await act(async () => face.click());
  const card = document.querySelector(
    '[data-slot="person-pop"][data-mode="card"]',
  );
  return [
    face.getAttribute("aria-label"),
    card.querySelector('[data-slot="person-pop-name"]').textContent,
    card.querySelector('[data-slot="person-pop-line"]').textContent,
    card.querySelectorAll("button").length,
  ];
}
const SHARED_LINES = [
  [false, "Owner · Shares this folder from their Personal area"],
  [true, "Owner · Shares their Personal area with you"],
];

test("DG-665: a shared folder's owner opens into a card in the side bar", async () => {
  ui.configureManaged({
    client: new Proxy({}, { get: () => () => new Promise(() => {}) }),
  });
  for (const [personal, line] of SHARED_LINES) {
    const shared = folder({
      name: personal ? "Personal" : "Deployment designs",
      ...(personal ? { accessMode: "restricted" } : {}),
      ownerDisplay: "Bea Author",
    });
    ui.managedNavStore.set({
      shared: { status: "ready", error: null, folders: [shared], cursor: null },
    });
    const view = await mount(
      h(
        ui.GateSessionProvider,
        { value: managedSession() },
        h(ui.SidebarProvider, null, h(ui.ManagedNavigation)),
      ),
    );
    try {
      assert.deepEqual(await ownerCard(view.host), [
        "Owner: Bea Author",
        "Bea Author",
        line,
        0,
      ]);
    } finally {
      await view.unmount();
    }
  }
});

test("DG-665: a shared folder's owner opens into a card in the reference picker", async () => {
  for (const [personal, line] of SHARED_LINES) {
    const { nodes } = ui.sectionRows(
      [
        {
          id: "shared",
          label: "Shared with me",
          nodes: [
            {
              id: "folder:1",
              label: "Deployment designs",
              owner: { subjectId: "o-1", name: "Bea Author", personal },
              children: [],
            },
          ],
        },
      ],
      null,
    );
    const view = await mount(
      h(ui.Tree, {
        nodes,
        selectionMode: "single",
        selectedIds: [],
        expandedIds: ["section:shared"],
      }),
    );
    try {
      assert.deepEqual(await ownerCard(view.host), [
        "Owner: Bea Author",
        "Bea Author",
        line,
        0,
      ]);
    } finally {
      await view.unmount();
    }
  }
});
