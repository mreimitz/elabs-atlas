/**
 * DG-605: the Artwork page's detail drawer, mounted. A card opens the drawer. On a wide screen
 * the drawer docks beside the page (a plain panel with no Escape of its own), so it is an app
 * layer: Escape closes it through the shell's layer stack (keymap.ts offers every Escape to the
 * app layers first), as Escape closes the details panel. On a narrow screen it is a sheet that
 * closes itself on Escape, and the layer leaves that key to it.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/design-system-artwork-escape.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { artworkPart } from "../../server/managed/design-system-artwork-logos.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);
const { SystemArtworkPage } = await load("src/design/system-artwork-page.tsx");
const { popTopLayer } = await load("src/shell/layer-stack.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const part = artworkPart({
  artwork: {
    arcs: {
      image: `sha256:${"c".repeat(64)}`,
      format: "svg",
      kind: "element",
      tone: "any",
    },
  },
});

const escape = () => ({
  key: "Escape",
  defaultPrevented: false,
  preventDefault() {},
});

/** Draws the page `width` pixels wide, opens the card's drawer and hands `check` the host. */
async function withOpenDrawer(width, check) {
  const before = window.innerWidth;
  window.innerWidth = width;
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  try {
    await act(async () =>
      mounted.render(
        h(
          ThemeProvider,
          null,
          h(TooltipProvider, null, h(SystemArtworkPage, { part })),
        ),
      ),
    );
    assert.equal(detail(), null, "no drawer before a card is chosen");
    const card = host.querySelector('[data-artwork-card="arcs"]');
    assert.ok(card, "the card is drawn");
    await act(async () => card.click());
    assert.ok(detail(), "the card opens its detail");
    await check(host);
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
    window.innerWidth = before;
  }
}

const detail = () => document.querySelector("[data-artwork-detail]");

test("a wide screen: Escape closes the docked Artwork detail drawer", async () => {
  await withOpenDrawer(1440, async () => {
    assert.equal(
      document.querySelector('[data-slot="side-dock"][role="dialog"]'),
      null,
      "the drawer docks beside the page",
    );
    let taken = false;
    await act(async () => {
      taken = popTopLayer(escape());
    });
    assert.equal(taken, true, "the open drawer takes Escape");
    assert.equal(detail(), null, "Escape closes the drawer");
    assert.equal(popTopLayer(escape()), false, "closed: no layer left");
  });
});

test("a narrow screen: the drawer is a sheet, and its own Escape is left to it", async () => {
  await withOpenDrawer(900, async () => {
    assert.ok(
      document.querySelector('[data-slot="side-dock"][role="dialog"]'),
      "the drawer opens as a sheet",
    );
    assert.equal(
      popTopLayer(escape()),
      false,
      "an open sheet owns Escape; the layer beneath does not also close",
    );
  });
});
