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
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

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
    assert.equal(view.host.querySelector('[data-slot="person-avatar"]'), null);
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

test("issue #26: the owner's avatar opens their card on focus and on a tap, and Escape closes it", async () => {
  // Radix's popper measures its content; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Radix's layer dispatches a CustomEvent on the document: jsdom's, not Node's own.
  const nodeCustomEvent = globalThis.CustomEvent;
  globalThis.CustomEvent = window.CustomEvent;
  after(() => {
    globalThis.CustomEvent = nodeCustomEvent;
  });
  const view = await mount(
    h(ui.PersonCardAvatar, {
      person: { subjectId: dana.id, name: dana.displayName },
      detail: "Shares this folder from their Personal area",
      label: "Owner: Dana Reviewer",
    }),
  );
  const card = () =>
    document.body.querySelector('[data-slot="person-card-content"]');
  try {
    const trigger = view.host.querySelector(
      '[data-slot="person-card-trigger"]',
    );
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
      card().querySelector('[data-slot="person-card-name"]').textContent,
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
