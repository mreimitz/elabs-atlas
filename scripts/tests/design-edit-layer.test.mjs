/**
 * DG-285 (RS-24 "Artwork editing"): the paged view's artwork bar under jsdom. Its exit says
 * what it ends (Finish artwork; the app's own exits stay Done), its guidance wraps instead of
 * being cut off, and a document picture with a position of its own offers Reset position, which
 * takes the directive's `x` and `y` out through the document's text path; Undo puts them back.
 * Dragging and the laid-out pages are the hosted proof's (`designChangesWalk`).
 *
 * DG-328 (RS-27 concept section 4.1): a page design's own pictures are never moved, removed,
 * undone or restored here, whatever the design state says; a person who may change document
 * designs reads "Design changes now go through Design." with a link to the design in Design,
 * and everyone else reads nothing of it.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after, afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let layer;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  React = await import("react");
  client = await import("react-dom/client");
  layer = (
    await runnerImport("virtual:design-edit-layer-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:design-edit-layer-test"
              ? "\0design-edit-layer-test"
              : null,
          load: (id) =>
            id === "\0design-edit-layer-test"
              ? [
                  `export * from "${root}src/managed/design-edit-layer.tsx";`,
                  `export { setCatalogSession } from "${root}src/catalog/catalog-source.ts";`,
                  `export { designOverrides } from "${root}src/catalog/design-overrides.ts";`,
                ].join("\n")
              : null,
        },
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    })
  ).module;
});

after(() => window?.close());
// A failed test leaves its layer mounted; unmount it so the next test (and the run) ends cleanly.
const mounted = new Set();
afterEach(() => {
  for (const unmount of mounted) unmount();
});

const TEXT = [
  "# Title",
  "",
  '::decoration{ref="design/swoosh" at="bottom-left" size="0.3"}',
  "",
  '::decoration{ref="design/swoosh" at="top-right" size="0.3" x="0.25" y="0.75"}',
  "",
].join("\n");
const STILL = TEXT.indexOf("::decoration");
const MOVED = TEXT.lastIndexOf("::decoration");

const WHITEPAPER = { id: "whitepaper", label: "Whitepaper" };
const DESIGN_DOC = "22222222-2222-4222-8222-222222222222";

async function mount({ design = null, designHome } = {}) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const sheets = document.createElement("div");
  sheets.innerHTML = `<div class="pagedjs_page"><div class="pagedjs_pagebox">
      <img class="atlas-page-art" data-src="design/swoosh" data-offset="${STILL}" alt="">
      <img class="atlas-page-art" data-src="design/swoosh" data-offset="${MOVED}" alt="">
      <img class="atlas-page-art" data-src="design/data-lines" data-rule="0" alt="">
    </div></div>`;
  document.body.append(sheets);
  const writes = [];
  const path = {
    current: TEXT,
    text: () => path.current,
    setText: (next) => {
      path.current = next;
      writes.push(next);
    },
  };
  const reactRoot = client.createRoot(host);
  const unmount = () => {
    if (!mounted.delete(unmount)) return;
    React.act(() => reactRoot.unmount());
    sheets.remove();
  };
  mounted.add(unmount);
  await React.act(async () =>
    reactRoot.render(
      React.createElement(layer.DesignEditLayer, {
        sheets: { current: sheets },
        design,
        ready: true,
        edit: { text: path.text, setText: path.setText },
        ...(designHome ? { designHome } : {}),
      }),
    ),
  );
  const bar = () => host.querySelector('[data-slot="design-edit-layer"]');
  const button = (name) =>
    Array.from(bar().querySelectorAll("button")).find(
      (b) => b.textContent.trim() === name,
    ) ?? null;
  const pictures = sheets.querySelectorAll("img");
  const pick = (picture) =>
    React.act(async () => {
      picture.dispatchEvent(
        new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
  const click = (el) => React.act(async () => el.click());
  return {
    bar,
    button,
    pick,
    click,
    path,
    writes,
    still: pictures[0],
    moved: pictures[1],
    ruled: pictures[2],
    unmount,
  };
}

test("the artwork bar ends with Finish artwork and its guidance wraps", async () => {
  const m = await mount();
  await m.click(m.button("Edit artwork"));
  assert.equal(m.bar().getAttribute("data-editing"), "true");
  assert.ok(m.button("Finish artwork"), "the exit says what it finishes");
  assert.equal(
    m.button("Done") === null,
    true,
    "no second Done beside the app's own",
  );
  const hint = m.bar().querySelector('[data-slot="design-edit-hint"]');
  assert.ok(
    !hint.className.includes("truncate"),
    "the guidance is not cut off",
  );
  assert.match(hint.getAttribute("title"), /Pictures placed in this document/);
  await m.click(m.button("Finish artwork"));
  assert.equal(m.bar().getAttribute("data-editing"), "false");
  assert.ok(m.button("Edit artwork"));
  assert.deepEqual(m.writes, [], "finishing writes nothing");
  m.unmount();
});

test("Reset position shows only for a document picture with a position of its own", async () => {
  const m = await mount();
  await m.click(m.button("Edit artwork"));
  assert.equal(m.button("Reset position") === null, true, "nothing selected");
  await m.pick(m.still);
  assert.match(m.bar().textContent, /\(this document\)/);
  assert.equal(m.button("Reset position") === null, true, "never moved");
  await m.pick(m.moved);
  const reset = m.button("Reset position");
  assert.ok(reset, "a moved picture offers it");
  assert.equal(reset.getAttribute("data-design-action"), "reset");
  m.unmount();
});

test("Reset position takes x and y out of the directive, and Undo puts them back", async () => {
  const m = await mount();
  await m.click(m.button("Edit artwork"));
  await m.pick(m.moved);
  await m.click(m.button("Reset position"));
  assert.equal(m.writes.length, 1, "one write");
  assert.equal(
    m.path.current,
    TEXT.replace(' x="0.25" y="0.75"', ""),
    "only the position goes",
  );
  assert.equal(
    m.button("Reset position") === null,
    true,
    "the selection is dropped",
  );
  const undo = m.button("Undo");
  assert.equal(undo.disabled, false);
  await m.click(undo);
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.equal(m.path.current, TEXT, "Undo brings the position back");
  m.unmount();
});

/** Lets the layer's pending reads (the design home lookup) settle. */
const settle = () =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, 0)));

test("DG-328: a person who may change document designs reads where design changes go, with a link; anyone else, or a failed read, reads nothing about Design", async () => {
  const asked = [];
  // The read answers when the test says, as a network would.
  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  const m = await mount({
    design: WHITEPAPER,
    designHome: async (name) => {
      asked.push(name);
      await answered;
      return { documentId: DESIGN_DOC };
    },
  });
  assert.deepEqual(asked, [], "nothing is read before artwork editing opens");
  await m.click(m.button("Edit artwork"));
  // A polite live region is there before the read answers, so the sentence is announced.
  const region = m.bar().querySelector('[data-slot="design-edit-home-status"]');
  assert.ok(region, "the live region is there from the start");
  assert.equal(region.getAttribute("role"), "status");
  assert.equal(region.getAttribute("aria-live"), "polite");
  assert.equal(region.textContent, "", "empty until the read answers");
  answer();
  await settle();
  assert.deepEqual(asked, ["whitepaper"]);
  const home = m.bar().querySelector('[data-slot="design-edit-home"]');
  assert.ok(home, "the sentence shows");
  assert.equal(
    home.closest('[role="status"]') === region,
    true,
    "inside the live region",
  );
  assert.match(home.textContent, /^Design changes now go through Design\. /);
  const link = home.querySelector("a");
  assert.equal(link.textContent, "Open the Whitepaper design");
  assert.equal(link.getAttribute("href"), `#m/design/documents/${DESIGN_DOC}`);
  m.unmount();

  // A design Design does not list: the link opens the Document designs section.
  const unlisted = await mount({
    design: WHITEPAPER,
    designHome: async () => ({ documentId: null }),
  });
  await unlisted.click(unlisted.button("Edit artwork"));
  await settle();
  assert.equal(
    unlisted
      .bar()
      .querySelector('[data-slot="design-edit-home"] a')
      .getAttribute("href"),
    "#m/design/documents",
  );
  unlisted.unmount();

  // Anyone else reads nothing about Design, and a failed read shows nothing.
  for (const designHome of [
    async () => null,
    async () => {
      throw new Error("offline");
    },
  ]) {
    const other = await mount({ design: WHITEPAPER, designHome });
    await other.click(other.button("Edit artwork"));
    await settle();
    assert.equal(
      other.bar().querySelector('[data-slot="design-edit-home"]') === null,
      true,
      "no sentence",
    );
    assert.doesNotMatch(other.bar().textContent, /go through Design/);
    assert.equal(other.bar().querySelector("a") === null, true, "no link");
    other.unmount();
  }
});

test(
  "DG-328: a design picture is never moved, removed, undone or restored, even where the design state says editable; one message says where changes go; a document picture is still removed through the text, and Undo brings it back",
  { timeout: 20000 },
  async () => {
    // The design state as an administrator read it before DG-323: editable, a stored layout to
    // undo and restore. The layer still writes nothing of the design.
    const sent = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      sent.push(`${init.method ?? "GET"} ${String(url)}`);
      // Every answer waits for a timer, as a network does, so a refresh loop cannot starve them;
      // a state already held answers 304.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (init.headers?.["If-None-Match"] === '"state-1"')
        return new Response(null, { status: 304 });
      const body = String(url).endsWith("/api/auth/csrf")
        ? { token: "t" }
        : {
            pieces: [],
            layouts: {
              whitepaper: {
                placements: [
                  {
                    on: "cover",
                    art: "design/data-lines",
                    at: "top",
                    size: 0.5,
                    bleed: false,
                  },
                ],
                changedAt: "2026-10-26T10:00:00.000Z",
                canUndo: true,
              },
            },
            added: [],
            retired: [],
            editable: true,
          };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"state-1"' },
      });
    };
    layer.setCatalogSession(true);
    try {
      // An earlier test settled the state as local mode's; read it as hosted now.
      await layer.designOverrides.refresh();
      assert.equal(layer.designOverrides.state.editable, true, "the old state");
      // A person who may change the design reads the sentence, and the press adds no second
      // message; anyone else gets the press's alert.
      for (const [mayChange, designHome] of [
        [true, async () => ({ documentId: DESIGN_DOC })],
        [false, async () => null],
      ]) {
        sent.length = 0;
        const m = await mount({
          design: { ...WHITEPAPER, placements: [] },
          designHome,
        });
        await m.click(m.button("Edit artwork"));
        assert.equal(
          m.button("Restore original") === null,
          true,
          "no Restore original",
        );
        assert.equal(m.button("Undo").disabled, true, "nothing to undo");
        await settle();
        // Pressing and dragging a design picture moves nothing and answers where changes go.
        await React.act(async () => {
          for (const [type, x] of [
            ["pointerdown", 10],
            ["pointermove", 60],
            ["pointerup", 60],
          ])
            m.ruled.dispatchEvent(
              new window.MouseEvent(type, {
                bubbles: true,
                button: 0,
                clientX: x,
                clientY: 10,
              }),
            );
        });
        await settle();
        const alert = m.bar().querySelector('[role="alert"]');
        const sentence = m
          .bar()
          .querySelector('[data-slot="design-edit-home"]');
        if (mayChange) {
          assert.equal(alert === null, true, "one message: no alert beside it");
          assert.match(
            sentence?.textContent ?? "",
            /^Design changes now go through Design\. /,
          );
        } else {
          assert.equal(sentence === null, true, "no sentence");
          assert.equal(
            alert?.textContent,
            "Design changes now go through Design",
          );
        }
        assert.equal(m.ruled.hasAttribute("data-design-selected"), false);
        assert.equal(
          m.button("Remove picture").disabled,
          true,
          "nothing selected",
        );
        await React.act(async () => {
          window.dispatchEvent(
            new window.KeyboardEvent("keydown", {
              key: "Delete",
              bubbles: true,
            }),
          );
        });
        await settle();
        assert.ok(m.ruled.isConnected, "the design picture stays");
        assert.deepEqual(
          sent.filter((line) => !line.startsWith("GET ")),
          [],
          "no design write is sent",
        );
        assert.deepEqual(m.writes, [], "the document's text is untouched");
        assert.equal(m.button("Undo").disabled, true, "still nothing to undo");
        m.unmount();
      }
    } finally {
      layer.setCatalogSession(false);
      globalThis.fetch = realFetch;
    }

    // A document picture is still removed through the text, and Undo brings it back.
    const m = await mount({ design: WHITEPAPER, designHome: async () => null });
    await m.click(m.button("Edit artwork"));
    await m.pick(m.still);
    await m.click(m.button("Remove picture"));
    assert.equal(m.writes.length, 1, "one write");
    assert.doesNotMatch(
      m.path.current,
      /at="bottom-left"/,
      "its directive goes",
    );
    assert.match(
      m.path.current,
      /at="top-right" size="0\.3" x="0\.25"/,
      "the other stays",
    );
    assert.equal(m.still.isConnected, false);
    await m.click(m.button("Undo"));
    await settle();
    assert.equal(m.path.current, TEXT);
    m.unmount();
  },
);
