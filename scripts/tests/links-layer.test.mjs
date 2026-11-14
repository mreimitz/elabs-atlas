/**
 * DG-283: the shared link layer drawn in jsdom, with a fake hosted client and a mocked
 * `/api/v1/link-info` (the server endpoint is built separately).
 *
 * - Acceptance 1 (layer part): a plain click on a full-address and on a hash-route Atlas link
 *   navigates in this window.
 * - Acceptance 2: an outside link opens a new tab with `rel="noopener noreferrer"`, `href` as
 *   authored.
 * - Acceptance 4: globe on outside links, the asset-type icon on Atlas links, the generic Atlas
 *   icon while unknown or unavailable; decorative, so the accessible name is unchanged.
 * - Acceptance 5: hover and keyboard focus open the card; Escape closes it; Atlas cards show
 *   title, type, folder and summary; missing and unreadable targets draw the identical card;
 *   outside cards show the fetched details, a skeleton while loading, site and address on failure.
 * - Acceptance 6: Tab reaches Preview and Open; Open is a click; Preview opens the large modal
 *   (Atlas asset read-only, outside page in a sandboxed frame or the refusal with "Open in new
 *   browser tab").
 * - DG-318: a product's Preview is its product page, only read; `#m/projects` is the Projects
 *   board, only read (no drag, no Follow); a refused page with fetched details shows them in
 *   the brand link card above the reason, and with none keeps the message.
 */
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { ORIGIN, links, server, window } from "./helpers/links-dom.mjs";
import {
  documentBody,
  folder,
  managedSession,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const {
  AtlasAwareLink,
  renderAtlasLinkPreview,
  LinkIcon,
  LinkPreviewDialog,
  classifyLink,
  FRAME_SANDBOX,
  LINK_LABELS,
  ManagedApiError,
  configureManaged,
  clearAtlasTargetCache,
  clearLinkInfoCache,
  GateSessionProvider,
} = links;

const payments = folder({ name: "Payments" });
const diagramId = uuid(7001);
const docId = uuid(7002);
const refusedId = uuid(7003);
const missingId = uuid(7004);
/** A document whose read never answers: its icon stays the generic one. */
const pendingId = uuid(7005);
const productId = uuid(7006);
const ownerId = uuid(7007);
const projectCardId = uuid(7008);
const documents = new Map([
  [
    diagramId,
    {
      document: documentBody({
        id: diagramId,
        folderId: payments.id,
        title: "Checkout flow",
        kind: "diagram",
      }),
      yaml: 'diagram: "1"\ntitle: "Checkout"\ndescription: "How a basket becomes an order."\nnodes: []\n',
    },
  ],
  [
    docId,
    {
      document: documentBody({
        id: docId,
        folderId: payments.id,
        title: "Runbook",
        kind: "doc",
      }),
      yaml: `---\ntitle: Runbook\nsubtitle: What to do when payments stop.\n---\n\n# Runbook\n\nRestart the **worker** first. See [the checkout](#m/doc/${diagramId}).\n`,
    },
  ],
  [
    productId,
    {
      document: documentBody({
        id: productId,
        folderId: payments.id,
        title: "Payments Gateway",
        kind: "product",
      }),
      yaml: 'product: "1"\nname: "Payments Gateway"\n',
    },
  ],
]);
/** The product file the server resolves for `productId` (`getProduct`). */
const resolvedProduct = () => ({
  document: {
    ...documents.get(productId).document,
    owner: { id: ownerId, displayName: "Ada Lovelace" },
    updatedAt: "2026-11-01T09:00:00.000Z",
  },
  etag: '"4"',
  revisionId: uuid(7009),
  publicationId: null,
  product: {
    name: "Payments Gateway",
    slug: "payments-gateway",
    summary: "Takes card payments for every shop.",
    catalog: null,
    iconCatalog: null,
    defaults: {
      icon: null,
      illustration: null,
      documentation: null,
      presentation: null,
    },
    gallery: [],
    children: [],
    parent: null,
    people: [],
    attributes: [],
  },
  diagnostics: [],
});
/** One card on the Projects board, as a member sees it (may move it, follows it). */
const projectCard = () => ({
  folderId: uuid(7010),
  documentId: projectCardId,
  name: "Checkout rebuild",
  slug: "checkout-rebuild",
  type: "software",
  stage: "building",
  summary: "A new checkout for every shop.",
  iconDocumentId: null,
  coverDocumentId: null,
  owner: { id: ownerId, displayName: "Ada Lovelace" },
  contributorCount: 0,
  followerCount: 1,
  tags: [],
  products: [],
  lastRelease: null,
  lastActivityAt: "2026-11-01T09:00:00.000Z",
  draft: false,
  publicationId: null,
  etag: '"5"',
  permissions: { setStage: true },
  following: true,
});
const reads = [];
const client = {
  async getDocument(id) {
    reads.push(id);
    if (id === pendingId) return new Promise(() => {});
    if (id === refusedId)
      throw new ManagedApiError(403, "forbidden", "You may not read this.");
    const entry = documents.get(id);
    if (!entry) throw new ManagedApiError(404, "not-found", "Not found.");
    return { value: entry.document, etag: '"4"' };
  },
  async getPublishedDocument() {
    throw new ManagedApiError(404, "not-found", "Not found.");
  },
  async getRevision(id, revisionId) {
    const entry = documents.get(id);
    return revision({ id: revisionId, documentId: id, yaml: entry.yaml });
  },
  async getRevisionSnapshot() {
    throw new ManagedApiError(404, "not-found", "Not found.");
  },
  async getFolder(id) {
    if (id !== payments.id)
      throw new ManagedApiError(404, "not-found", "Not found.");
    return { value: payments, etag: '"1"' };
  },
  async getProduct(id) {
    reads.push(`product:${id}`);
    if (id !== productId)
      throw new ManagedApiError(404, "not-found", "Not found.");
    return resolvedProduct();
  },
  async getProductTagged(id) {
    return { value: await this.getProduct(id), etag: '"1"' };
  },
  async productUses() {
    return { items: [], nextCursor: null, counts: null };
  },
  async listProjects() {
    reads.push("projects");
    return { items: [projectCard()], nextCursor: null };
  },
};
configureManaged({ client });

/** The mocked server endpoint: `answers` by outside address; anything else is a 429. */
let answers = new Map();
const fetchCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = new URL(String(input), ORIGIN);
  fetchCalls.push(url);
  assert.equal(url.pathname, "/api/v1/link-info");
  const answer = answers.get(url.searchParams.get("url"));
  if (answer === "pending") return new Promise(() => {});
  if (!answer)
    return new Response(JSON.stringify({ code: "rate-limited" }), {
      status: 429,
    });
  return new Response(JSON.stringify(answer), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};
after(async () => {
  globalThis.fetch = realFetch;
  await server.close();
});

let mounted = null;
async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  mounted = { root, container };
  return container;
}
beforeEach(() => {
  clearAtlasTargetCache();
  clearLinkInfoCache();
  answers = new Map();
  fetchCalls.length = 0;
  reads.length = 0;
  window.location.hash = "";
});
afterEach(async () => {
  if (!mounted) return;
  await act(async () => mounted.root.unmount());
  mounted.container.remove();
  mounted = null;
  document.body.innerHTML = "";
});

const settle = async (rounds = 4) => {
  for (let i = 0; i < rounds; i += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
};
/** Waits (in act) until `check` returns something truthy. */
async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    const value = check();
    if (value) return value;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  assert.fail(`timed out waiting for ${what}`);
}
const fire = (element, type, init = {}) =>
  act(async () => {
    const Ctor = type.startsWith("key")
      ? window.KeyboardEvent
      : window.MouseEvent;
    element.dispatchEvent(
      new Ctor(type, { bubbles: true, cancelable: true, ...init }),
    );
  });
const card = () => document.querySelector('[data-slot="link-hover-card"]');
const link = (scope = document) => scope.querySelector("a[data-link-kind], a");
/** The accessible name a screen reader gives the link: its text, the icon is hidden. */
function accessibleName(element) {
  const walk = (node) =>
    node.nodeType === 3
      ? node.textContent
      : node.getAttribute?.("aria-hidden") === "true"
        ? ""
        : [...node.childNodes].map(walk).join("");
  return element.getAttribute("aria-label") ?? walk(element).trim();
}
const drawLink = (href, text, props = {}) =>
  mount(
    h(
      AtlasAwareLink,
      { href, cardOpenDelay: 0, cardCloseDelay: 0, ...props },
      text,
    ),
  );

test("a plain click on a full-address or a hash-route Atlas link navigates in this window", async () => {
  for (const href of [`${ORIGIN}/#m/doc/${diagramId}`, `#m/doc/${diagramId}`]) {
    window.location.hash = "#home";
    const container = await drawLink(href, "Checkout flow");
    const anchor = link(container);
    assert.equal(
      anchor.getAttribute("href"),
      href,
      "the authored address is kept",
    );
    assert.equal(anchor.hasAttribute("target"), false);
    await fire(anchor, "click", { button: 0 });
    // jsdom follows a same-page hash change in a task, as the browser does.
    await until(
      () => window.location.hash === `#m/doc/${diagramId}`,
      `the hash of ${href}`,
    );
    assert.equal(window.location.pathname, "/");
    await act(async () => mounted.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

test("a Ctrl/Cmd click on an Atlas link is left to the browser", async () => {
  const container = await drawLink(`${ORIGIN}/`, "Home");
  const anchor = link(container);
  for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
    let prevented = null;
    const watch = (event) => {
      prevented = event.defaultPrevented;
      // jsdom would follow the link; the browser opens a tab here instead.
      event.preventDefault();
    };
    window.addEventListener("click", watch);
    await fire(anchor, "click", { button: 0, ...init });
    window.removeEventListener("click", watch);
    assert.equal(prevented, false, JSON.stringify(init));
  }
});

test("an outside link opens a new tab with noopener noreferrer and its authored address", async () => {
  const href = "https://www.example.com/guide?x=1#part";
  answers.set(href, { url: href, domain: "example.com", frameable: true });
  const container = await drawLink(href, "The guide");
  const anchor = link(container);
  assert.equal(anchor.getAttribute("href"), href);
  assert.equal(anchor.getAttribute("target"), "_blank");
  assert.equal(anchor.getAttribute("rel"), "noopener noreferrer");
});

test("a plain link is the unchanged ProseLink: no icon, no card", async () => {
  const container = await drawLink("mailto:team@example.com", "Mail us");
  const anchor = link(container);
  assert.equal(anchor.querySelector('[data-slot="link-icon"]'), null);
  await fire(anchor, "pointerover");
  await settle();
  assert.equal(card(), null);
});

test("icons: globe outside, the asset-type icon on Atlas links, generic while unknown or unavailable", async () => {
  const container = await mount(
    h(
      "p",
      null,
      h(AtlasAwareLink, { href: "https://example.com" }, "Outside"),
      " ",
      h(AtlasAwareLink, { href: `#m/doc/${diagramId}` }, "Diagram"),
      " ",
      h(AtlasAwareLink, { href: `#m/doc/${docId}` }, "Doc"),
      " ",
      h(AtlasAwareLink, { href: `#m/doc/${missingId}` }, "Missing"),
      " ",
      h(AtlasAwareLink, { href: `#m/doc/${refusedId}` }, "Refused"),
      " ",
      h(AtlasAwareLink, { href: "#settings" }, "Settings"),
      " ",
      h(AtlasAwareLink, { href: `#m/doc/${pendingId}` }, "Pending"),
    ),
  );
  const anchors = [...container.querySelectorAll("a")];
  const icon = (anchor) => anchor.querySelector('[data-slot="link-icon"]');
  await until(
    () =>
      icon(anchors[1]).dataset.linkIcon === "asset" &&
      icon(anchors[2]).dataset.linkIcon === "asset",
    "the asset icons",
  );
  await settle();
  const classes = anchors.map((anchor) => icon(anchor).getAttribute("class"));
  assert.match(classes[0], /lucide-globe/);
  assert.match(classes[1], /lucide-file-box/, "a diagram's icon");
  assert.match(classes[2], /lucide-notebook-text/, "a document's icon");
  // Missing, unreadable, a page that is no asset, and a read that has not answered yet.
  for (const index of [3, 4, 5, 6]) {
    assert.equal(icon(anchors[index]).dataset.linkIcon, "atlas");
    assert.match(classes[index], /lucide-file(?!-)/, "the generic Atlas icon");
  }
  // Missing and unreadable look the same.
  assert.equal(classes[3], classes[4]);
  for (const anchor of anchors) {
    assert.equal(icon(anchor).getAttribute("aria-hidden"), "true");
  }
  assert.deepEqual(anchors.map(accessibleName), [
    "Outside",
    "Diagram",
    "Doc",
    "Missing",
    "Refused",
    "Settings",
    "Pending",
  ]);
  // Each document is read once, however many icons ask.
  assert.equal(reads.filter((id) => id === diagramId).length, 1);
});

test("hover opens an Atlas card with title, type, folder and summary; leaving closes it", async () => {
  const container = await drawLink(`#m/doc/${diagramId}`, "Checkout flow");
  const anchor = link(container);
  await fire(anchor, "pointerover");
  const ready = await until(
    () => card()?.querySelector('[data-link-card="atlas"][data-state="ready"]'),
    "the Atlas card",
  );
  const text = (slot) =>
    ready.querySelector(`[data-slot="${slot}"]`)?.textContent;
  assert.equal(text("link-card-title"), "Checkout flow");
  assert.equal(text("link-card-type"), "Diagram");
  assert.equal(text("link-card-folder"), "Payments");
  assert.equal(text("link-card-summary"), "How a basket becomes an order.");
  assert.match(
    ready.querySelector('[data-slot="link-card-icon"]').getAttribute("class"),
    /lucide-file-box/,
  );
  await fire(anchor, "pointerout");
  await until(() => card() === null, "the card to close");
});

test("a Markdown document's card shows its front-matter subtitle as the summary", async () => {
  const container = await drawLink(`#m/doc/${docId}`, "Runbook");
  await fire(link(container), "pointerover");
  const ready = await until(
    () => card()?.querySelector('[data-link-card="atlas"][data-state="ready"]'),
    "the Atlas card",
  );
  assert.equal(
    ready.querySelector('[data-slot="link-card-summary"]').textContent,
    "What to do when payments stop.",
  );
  assert.equal(
    ready.querySelector('[data-slot="link-card-type"]').textContent,
    "Document",
  );
});

test("a missing and an unreadable target draw the identical unavailable card", async () => {
  const markup = [];
  for (const id of [missingId, refusedId]) {
    const container = await drawLink(`#m/doc/${id}`, "Somewhere");
    await fire(link(container), "pointerover");
    const unavailable = await until(
      () =>
        card()?.querySelector(
          '[data-link-card="atlas"][data-state="unavailable"]',
        ),
      "the unavailable card",
    );
    assert.match(unavailable.textContent, /Not available/);
    assert.match(
      unavailable.textContent,
      /does not exist or you do not have access/,
    );
    markup.push(unavailable.outerHTML);
    await act(async () => mounted.root.unmount());
    mounted.container.remove();
    mounted = null;
    await settle();
  }
  assert.equal(markup[0], markup[1]);
});

test("outside cards: skeleton while loading, fetched details when ready, site and address on failure", async () => {
  const pending = "https://slow.example.com/";
  answers.set(pending, "pending");
  let container = await drawLink(pending, "Slow");
  await fire(link(container), "pointerover");
  const loading = await until(
    () =>
      card()?.querySelector('[data-link-card="outside"][data-state="loading"]'),
    "the skeleton",
  );
  assert.ok(
    loading.querySelector('[data-slot="skeleton"], [aria-busy="true"]') ||
      loading.getAttribute("aria-busy") === "true",
  );
  await act(async () => mounted.root.unmount());
  mounted.container.remove();
  mounted = null;

  const ready = "https://www.example.com/post";
  answers.set(ready, {
    url: ready,
    domain: "example.com",
    title: "A post",
    description: "What the post is about.",
    image: "https://www.example.com/og.png",
    siteName: "Example Blog",
    frameable: true,
  });
  container = await drawLink(ready, "Post");
  await fire(link(container), "pointerover");
  const shown = await until(
    () =>
      card()?.querySelector('[data-link-card="outside"][data-state="ready"]'),
    "the outside card",
  );
  assert.match(shown.textContent, /A post/);
  assert.match(shown.textContent, /What the post is about\./);
  assert.match(shown.textContent, /Example Blog/);
  assert.equal(
    shown.querySelector("img")?.getAttribute("src"),
    "https://www.example.com/og.png",
  );
  assert.equal(fetchCalls.at(-1).searchParams.get("url"), ready);
  await act(async () => mounted.root.unmount());
  mounted.container.remove();
  mounted = null;

  const refused = "https://www.refused.example.org/a/b";
  container = await drawLink(refused, "Refused");
  await fire(link(container), "pointerover");
  const failed = await until(
    () =>
      card()?.querySelector('[data-link-card="outside"][data-state="failed"]'),
    "the fallback card",
  );
  assert.match(failed.textContent, /refused\.example\.org/);
  assert.match(failed.textContent, new RegExp(refused.replaceAll(".", "\\.")));
});

test("keyboard: focus opens the card, Tab walks Preview and Open, Escape closes and returns to the link", async () => {
  const before = document.createElement("button");
  before.textContent = "Before";
  document.body.append(before);
  const container = await mount(
    h(
      "div",
      null,
      h(
        AtlasAwareLink,
        { href: `#m/doc/${diagramId}`, cardOpenDelay: 0, cardCloseDelay: 0 },
        "Checkout flow",
      ),
      h("button", { type: "button" }, "After"),
    ),
  );
  const anchor = link(container);
  const afterButton = container.querySelector("button");
  await act(async () => anchor.focus());
  await until(() => card(), "the card on focus");
  assert.equal(
    document.activeElement,
    anchor,
    "opening the card keeps focus on the link",
  );

  await fire(anchor, "keydown", { key: "Tab" });
  const preview = card().querySelector('[data-slot="link-preview"]');
  const open = card().querySelector('[data-slot="link-open"]');
  assert.equal(
    document.activeElement,
    preview,
    "Tab moves into the card's Preview",
  );
  assert.equal(preview.textContent, LINK_LABELS.preview);
  assert.equal(preview.getAttribute("aria-label"), "Preview Checkout flow");
  assert.equal(open.textContent, LINK_LABELS.open);

  // Shift+Tab from Preview goes back to the link with the card still open.
  await fire(preview, "keydown", { key: "Tab", shiftKey: true });
  assert.equal(document.activeElement, anchor);
  assert.ok(card());
  await fire(anchor, "keydown", { key: "Tab" });
  await act(async () => open.focus());
  assert.equal(document.activeElement, open);
  // Tab from Open (the last) closes the card and moves on past the link.
  await fire(open, "keydown", { key: "Tab" });
  await until(() => card() === null, "the card to close");
  assert.equal(document.activeElement, afterButton);

  // Escape closes the card; from inside it, focus goes back to the link without reopening it.
  await act(async () => anchor.focus());
  await until(() => card(), "the card again");
  await fire(anchor, "keydown", { key: "Tab" });
  await fire(document.activeElement, "keydown", { key: "Escape" });
  await until(() => card() === null, "Escape to close the card");
  assert.equal(document.activeElement, anchor);
  await settle();
  assert.equal(card(), null, "returning focus does not reopen the card");
  before.remove();
});

test("Open in the card is the same as clicking the link", async () => {
  window.location.hash = "#home";
  const container = await drawLink(
    `${ORIGIN}/#m/doc/${diagramId}`,
    "Checkout flow",
  );
  await fire(link(container), "pointerover");
  const open = await until(
    () => card()?.querySelector('[data-slot="link-open"]'),
    "Open",
  );
  assert.equal(open.tagName, "A");
  assert.equal(open.getAttribute("href"), `${ORIGIN}/#m/doc/${diagramId}`);
  assert.equal(open.hasAttribute("target"), false);
  await fire(open, "click", { button: 0 });
  await until(
    () => window.location.hash === `#m/doc/${diagramId}`,
    "the hash after Open",
  );
  await until(() => card() === null, "the card to close after Open");

  // An outside link's Open is a new tab, like the link.
  const href = "https://example.com/x";
  answers.set(href, { url: href, domain: "example.com", frameable: true });
  await act(async () => mounted.root.unmount());
  mounted.container.remove();
  const outside = await drawLink(href, "X");
  await fire(link(outside), "pointerover");
  const openOutside = await until(
    () => card()?.querySelector('[data-slot="link-open"]'),
    "Open",
  );
  assert.equal(openOutside.getAttribute("target"), "_blank");
  assert.equal(openOutside.getAttribute("rel"), "noopener noreferrer");
  assert.equal(openOutside.getAttribute("href"), href);
});

test("Preview opens the large modal with the Atlas document read-only, and closing returns to the link", async () => {
  // The modal loads its asset view on demand; transform that graph first so the wait below is
  // for the document, not for Vite.
  await server.ssrLoadModule(
    new URL("../../src/links/atlas-asset-preview.tsx", import.meta.url)
      .pathname,
  );
  const container = await drawLink(`#m/doc/${docId}`, "Runbook");
  const anchor = link(container);
  await fire(anchor, "pointerover");
  const preview = await until(
    () => card()?.querySelector('[data-slot="link-preview"]'),
    "Preview",
  );
  await fire(preview, "click", { button: 0 });
  const dialog = await until(
    () => document.querySelector('[data-link-preview="atlas"]'),
    "the Preview modal",
  );
  assert.equal(card(), null, "the card closes when the modal opens");
  const body = await until(
    () => dialog.querySelector('[data-slot="link-preview-asset"]'),
    "the read-only document",
  );
  await until(() => /Restart the/.test(body.textContent), "the document text");
  assert.equal(
    body.querySelector("textarea, [contenteditable='true'], input"),
    null,
    "read-only",
  );
  assert.match(dialog.textContent, /Runbook/);
  const open = dialog.querySelector('[data-slot="link-open"]');
  assert.equal(open.getAttribute("href"), `#m/doc/${docId}`);
  assert.equal(open.getAttribute("aria-label"), "Open Runbook");

  await fire(document.activeElement ?? dialog, "keydown", { key: "Escape" });
  await until(
    () => document.querySelector('[data-link-preview="atlas"]') === null,
    "the modal to close",
  );
  await until(
    () => document.activeElement === anchor,
    "focus back on the link",
  );
  await settle();
  assert.equal(card(), null);
});

test("the outside Preview embeds the page in a sandbox without top navigation", async () => {
  const href = "https://example.com/embed";
  answers.set(href, {
    url: href,
    domain: "example.com",
    title: "Embeddable",
    frameable: true,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(href, window.location),
      onClose() {},
    }),
  );
  const frame = await until(
    () => document.querySelector('[data-slot="link-preview-frame"]'),
    "the frame",
  );
  assert.equal(frame.getAttribute("src"), href);
  assert.equal(frame.getAttribute("sandbox"), FRAME_SANDBOX);
  assert.doesNotMatch(frame.getAttribute("sandbox"), /allow-top-navigation/);
  assert.equal(frame.getAttribute("referrerpolicy"), "no-referrer");
  assert.match(
    document.querySelector('[data-link-preview="outside"]').textContent,
    /Embeddable/,
  );
});

test("a site that refuses framing shows the message and Open in new browser tab", async () => {
  const href = "https://refuses.example.com/";
  answers.set(href, {
    url: href,
    domain: "refuses.example.com",
    frameable: false,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(href, window.location),
      onClose() {},
    }),
  );
  const refused = await until(
    () => document.querySelector('[data-slot="link-preview-refused"]'),
    "the refusal",
  );
  assert.equal(
    document.querySelector('[data-slot="link-preview-frame"]'),
    null,
  );
  assert.match(refused.textContent, /does not allow previews/);
  const open = refused.querySelector('[data-slot="link-open"]');
  assert.equal(open.textContent, "Open in new browser tab");
  assert.equal(open.getAttribute("target"), "_blank");
  assert.equal(open.getAttribute("rel"), "noopener noreferrer");
  assert.equal(open.getAttribute("href"), href);
});

test("a page that never loads in the frame falls back to Open in new browser tab", async () => {
  const href = "https://unknown.example.com/";
  answers.set(href, {
    url: href,
    domain: "unknown.example.com",
    frameable: null,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(href, window.location),
      onClose() {},
      frameTimeoutMs: 20,
    }),
  );
  await until(
    () => document.querySelector('[data-slot="link-preview-frame"]'),
    "the frame first",
  );
  const refused = await until(
    () => document.querySelector('[data-slot="link-preview-refused"]'),
    "the timeout fallback",
  );
  assert.match(refused.textContent, /did not load/);
  assert.equal(
    refused.querySelector('[data-slot="link-open"]').textContent,
    "Open in new browser tab",
  );
});

/** Opens the Preview modal of the Atlas link `href` from its card (`wrap`: around the link). */
async function openAtlasPreview(href, text, wrap = (link) => link) {
  await server.ssrLoadModule(
    new URL("../../src/links/atlas-asset-preview.tsx", import.meta.url)
      .pathname,
  );
  const container = await mount(
    wrap(
      h(AtlasAwareLink, { href, cardOpenDelay: 0, cardCloseDelay: 0 }, text),
    ),
  );
  await fire(link(container), "pointerover");
  const preview = await until(
    () => card()?.querySelector('[data-slot="link-preview"]'),
    "Preview",
  );
  await fire(preview, "click", { button: 0 });
  return until(
    () => document.querySelector('[data-link-preview="atlas"]'),
    "the Preview modal",
  );
}

test("the Atlas Preview shows a document as the reading view does: no History heading, date, provenance or box", async () => {
  const dialog = await openAtlasPreview(`#m/doc/${docId}`, "Runbook");
  const asset = await until(
    () => dialog.querySelector('[data-slot="managed-revision-preview"]'),
    "the document",
  );
  await until(() => /Restart the/.test(asset.textContent), "the document text");
  assert.equal(asset.dataset.bare, "", "the bare form");
  assert.equal(asset.getAttribute("aria-label"), "Preview of Runbook");
  assert.equal(dialog.querySelector('[data-slot="preview-provenance"]'), null);
  assert.doesNotMatch(dialog.textContent, /Shown as rendered Markdown/);
  assert.equal(dialog.querySelector("h4"), null, "no second title");
  assert.equal(
    dialog.querySelector('[data-slot="link-preview-asset"] .h-80'),
    null,
    "no fixed-height box",
  );
  assert.equal(
    dialog.querySelector('[data-slot="link-preview-asset"] [role="region"]'),
    null,
    "no frame inside the modal's pane",
  );
});

test("following an Atlas link inside the Atlas Preview closes the Preview", async () => {
  // The app turns the layer on at start (main.tsx); without it the previewed body's hash link is
  // an in-page anchor.
  const { provideLinkLayer } = await server.ssrLoadModule(
    new URL("../../src/interaction/surface-link.tsx", import.meta.url).pathname,
  );
  provideLinkLayer(AtlasAwareLink);
  try {
    window.location.hash = "#home";
    const dialog = await openAtlasPreview(`#m/doc/${docId}`, "Runbook");
    const inner = await until(
      () =>
        dialog.querySelector(
          '[data-slot="link-preview-asset"] a[data-link-kind="atlas"]',
        ),
      "the Atlas link in the previewed document",
    );
    assert.equal(inner.getAttribute("href"), `#m/doc/${diagramId}`);
    await fire(inner, "click", { button: 0 });
    await until(
      () => window.location.hash === `#m/doc/${diagramId}`,
      "the target address",
    );
    await until(
      () => document.querySelector('[data-link-preview="atlas"]') === null,
      "the Preview closed",
    );
  } finally {
    provideLinkLayer(null);
  }
});

test("the Atlas Preview draws a diagram filling the pane, without the reproduction wording", async () => {
  // jsdom has no theme provider, so the canvas inside falls back to the preview's own "could not
  // be drawn" message; this checks the frame the modal gives the diagram and the words around it.
  const dialog = await openAtlasPreview(`#m/doc/${diagramId}`, "Checkout");
  const asset = await until(
    () =>
      dialog.querySelector(
        '[data-slot="managed-revision-preview"]:not([data-resolution="loading"])',
      ),
    "the diagram",
  );
  assert.equal(asset.dataset.bare, "");
  assert.match(asset.getAttribute("class"), /\bh-full\b/);
  assert.doesNotMatch(asset.getAttribute("class"), /\bborder\b/);
  assert.equal(dialog.querySelector('[data-slot="preview-provenance"]'), null);
  assert.doesNotMatch(
    dialog.textContent,
    /Rebuilt from this version|saved dependency list/,
  );
  assert.equal(dialog.querySelector("h4"), null);
});

test("a refused page offers Open in new browser tab once, in the middle of the pane; the header has it only while the page is tried", async () => {
  const refusedHref = "https://refuses.example.com/once";
  const framedHref = "https://frames.example.com/";
  answers.set(refusedHref, {
    url: refusedHref,
    domain: "refuses.example.com",
    frameable: false,
  });
  answers.set(framedHref, {
    url: framedHref,
    domain: "frames.example.com",
    frameable: true,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(refusedHref, window.location),
      onClose() {},
    }),
  );
  const refused = await until(
    () => document.querySelector('[data-slot="link-preview-refused"]'),
    "the refusal",
  );
  const dialog = document.querySelector('[data-link-preview="outside"]');
  assert.equal(
    dialog.querySelectorAll('[data-slot="link-open"]').length,
    1,
    "one Open in new browser tab",
  );
  assert.ok(refused.querySelector('[data-slot="link-open"]'), "in the body");
  assert.ok(refused.querySelector("svg.lucide-globe"), "with a globe");
  assert.match(refused.getAttribute("class"), /place-items-center/);
  await act(async () => mounted.root.unmount());
  mounted.container.remove();
  mounted = null;

  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(framedHref, window.location),
      onClose() {},
    }),
  );
  await until(
    () => document.querySelector('[data-slot="link-preview-frame"]'),
    "the frame",
  );
  const opens = document.querySelectorAll(
    '[data-link-preview="outside"] [data-slot="link-open"]',
  );
  assert.equal(opens.length, 1, "the header's Open while the page is shown");
  assert.equal(opens[0].textContent, "Open", "short, as on the card");
  assert.equal(opens[0].getAttribute("aria-label"), "Open frames.example.com");
  assert.equal(opens[0].getAttribute("target"), "_blank");
  const frame = document.querySelector('[data-slot="link-preview-frame"]');
  assert.doesNotMatch(frame.getAttribute("class"), /\bborder\b|rounded/);
  const view = document.querySelector('[data-slot="expand-dialog-view"]');
  assert.match(view.getAttribute("class"), /\bp-0\b/, "edge to edge");
  assert.doesNotMatch(view.getAttribute("class"), /\bp-4\b/);
});

test("inside the popover the card is no second card: no border, shadow or background of its own", async () => {
  const href = "https://example.com/flat";
  answers.set(href, { url: href, domain: "example.com", title: "Flat" });
  for (const [address, text, ready] of [
    [
      `#m/doc/${diagramId}`,
      "Checkout",
      '[data-link-card="atlas"][data-state="ready"]',
    ],
    [href, "Flat", '[data-link-card="outside"][data-state="ready"]'],
  ]) {
    const container = await drawLink(address, text);
    await fire(link(container), "pointerover");
    const inner = await until(() => card()?.querySelector(ready), text);
    const classes = inner.getAttribute("class").split(/\s+/);
    for (const chrome of ["border", "shadow-sm", "bg-card", "rounded-lg"])
      assert.ok(!classes.includes(chrome), `${text}: no ${chrome}`);
    assert.ok(classes.includes("border-0"), `${text}: border removed`);
    const rule = card().querySelector('[data-slot="separator"]');
    assert.ok(rule, `${text}: a divider above Preview and Open`);
    const ruleClasses = rule.getAttribute("class").split(/\s+/);
    assert.ok(ruleClasses.includes("-mx-2"), `${text}: divider edge to edge`);
    assert.ok(!ruleClasses.includes("w-full"), `${text}: divider not clipped`);
    await act(async () => mounted.root.unmount());
    mounted.container.remove();
    mounted = null;
    document.body.innerHTML = "";
  }
});

test("the icon stays on the line of the link's first word; the accessible name is the text as written", async () => {
  const container = await drawLink(
    `#m/doc/${diagramId}`,
    "Checkout flow for every basket",
  );
  const anchor = link(container);
  const icon = anchor.querySelector('[data-slot="link-icon"]');
  const lead = icon.parentElement;
  assert.equal(lead.dataset.slot, "link-lead");
  assert.match(lead.getAttribute("class"), /whitespace-nowrap/);
  assert.equal(lead.textContent, "Checkout");
  assert.equal(anchor.textContent, "Checkout flow for every basket");
  assert.equal(accessibleName(anchor), "Checkout flow for every basket");
});

test("renderAtlasLinkPreview turns the Markdown renderer's link into the layer's link", async () => {
  const { ProseLink } = await import("@elabs-ai/components-ui");
  const href = `#m/doc/${diagramId}`;
  const container = await mount(
    h(
      "p",
      null,
      renderAtlasLinkPreview(
        href,
        h(ProseLink, { href, title: "tip" }, "Checkout flow"),
      ),
      " ",
      renderAtlasLinkPreview(
        "#fnref-1",
        h(ProseLink, { href: "#fnref-1" }, "back"),
      ),
    ),
  );
  const [atlas, plain] = container.querySelectorAll("a");
  assert.equal(atlas.dataset.linkKind, "atlas");
  assert.equal(atlas.getAttribute("title"), "tip");
  assert.equal(atlas.getAttribute("href"), href);
  assert.ok(atlas.querySelector('[data-slot="link-icon"]'));
  assert.equal(plain.dataset.linkKind, undefined);
  assert.equal(plain.querySelector('[data-slot="link-icon"]'), null);
  assert.equal(accessibleName(atlas), "Checkout flow");
});

test("LinkIcon draws nothing for a plain link", async () => {
  const container = await mount(
    h(LinkIcon, { link: classifyLink("mailto:a@b.c", window.location) }),
  );
  assert.equal(container.innerHTML, "");
});

test("DG-318: a product's Preview is its product page, only read", async () => {
  const dialog = await openAtlasPreview(`#m/doc/${productId}`, "Gateway");
  const asset = await until(
    () => dialog.querySelector('[data-slot="link-preview-asset"]'),
    "the product preview",
  );
  assert.equal(asset.dataset.preview, "product");
  const page = await until(
    () => asset.querySelector('[data-slot="product-page"]'),
    "the product page",
  );
  await until(
    () => /Payments Gateway/.test(page.textContent),
    "the product's name",
  );
  assert.match(page.textContent, /Takes card payments for every shop\./);
  const byline = page.querySelector('[data-part="byline"]');
  assert.match(byline.textContent, /Ada Lovelace/, "the owner in the byline");
  assert.ok(
    byline.querySelector('[data-slot="person-avatar"]'),
    "the owner with the shared avatar",
  );
  assert.doesNotMatch(dialog.textContent, /has no preview/);
  assert.equal(
    page.querySelector("textarea, [contenteditable='true'], input") === null,
    true,
    "read-only: no Form",
  );
  assert.ok(reads.includes(`product:${productId}`));
});

test("DG-318: the Projects board's Preview is the board, only read: no drag, no Follow", async () => {
  // Signed in, as in Atlas: a member's card on the board itself drags and has Follow.
  const dialog = await openAtlasPreview("#m/projects", "the board", (link) =>
    h(GateSessionProvider, { value: managedSession() }, link),
  );
  const asset = await until(
    () => dialog.querySelector('[data-slot="link-preview-asset"]'),
    "the board preview",
  );
  assert.equal(asset.dataset.preview, "projects");
  const board = await until(
    () => asset.querySelector('[data-slot="managed-projects"]'),
    "the board",
  );
  await until(
    () => /Checkout rebuild/.test(board.textContent),
    "the board's card",
  );
  assert.doesNotMatch(dialog.textContent, /has no preview/);
  const cardNode = board.querySelector('[data-slot="project-card"]');
  assert.ok(cardNode, "the board's own card");
  assert.equal(
    board.querySelectorAll('[draggable="true"]').length,
    0,
    "no card may be dragged",
  );
  assert.equal(
    board.querySelectorAll('[data-slot="project-card-follow"]').length,
    0,
    "no Follow",
  );
  assert.ok(
    cardNode.querySelector('[data-slot="person-avatar"]'),
    "the owner with the shared avatar",
  );
});

test("DG-318: the Preview's choice per target: documents, catalog, the board, nothing else", () => {
  const { atlasPreviewChoice, documentPreviewChoice } = links;
  assert.equal(atlasPreviewChoice({ kind: "document", id: docId }), "document");
  assert.equal(
    atlasPreviewChoice({ kind: "catalog", name: "aws/lambda" }),
    "catalog",
  );
  assert.equal(
    atlasPreviewChoice({ kind: "page", page: "projects" }),
    "projects",
  );
  for (const page of ["home", "settings", "reviews"])
    assert.equal(atlasPreviewChoice({ kind: "page", page }), "none", page);
  assert.deepEqual(documentPreviewChoice("product"), { kind: "product-page" });
  assert.deepEqual(documentPreviewChoice("project"), {
    kind: "revision",
    as: "project",
  });
  for (const kind of ["story", "story-template"])
    assert.deepEqual(
      documentPreviewChoice(kind),
      { kind: "revision", as: "doc" },
      kind,
    );
  assert.deepEqual(documentPreviewChoice("catalog-file"), { kind: "none" });
});

test("DG-318: a refused page with fetched details shows them in the link card above the reason", async () => {
  const href = "https://refuses.example.com/rich";
  const longTitle = `A very long page title ${"that keeps going ".repeat(12)}end`;
  const longSummary = `A summary ${"with many words in it ".repeat(20)}end`;
  answers.set(href, {
    url: href,
    domain: "refuses.example.com",
    title: longTitle,
    description: longSummary,
    image: "https://refuses.example.com/cover.png",
    siteName: "Refuses Inc",
    frameable: false,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(href, window.location),
      onClose() {},
    }),
  );
  const refused = await until(
    () => document.querySelector('[data-slot="link-preview-refused"]'),
    "the refusal",
  );
  assert.equal(refused.dataset.state, "details");
  const siteCard = refused.querySelector(
    '[data-slot="link-preview-site-card"]',
  );
  assert.ok(siteCard, "the brand link card");
  assert.match(siteCard.textContent, /Refuses Inc/, "the site name");
  assert.ok(siteCard.textContent.includes(longTitle), "the title");
  assert.ok(siteCard.textContent.includes(longSummary), "the summary");
  assert.equal(
    siteCard.querySelector("img")?.getAttribute("src"),
    "https://refuses.example.com/cover.png",
  );
  assert.equal(
    siteCard.querySelectorAll("a").length,
    0,
    "no second link in the card",
  );
  assert.match(refused.textContent, /does not allow previews/, "the reason");
  const opens = document.querySelectorAll(
    '[data-link-preview="outside"] [data-slot="link-open"]',
  );
  assert.equal(opens.length, 1, "Open in new browser tab once");
  assert.equal(opens[0].textContent, "Open in new browser tab");
  assert.equal(opens[0].getAttribute("href"), href);
});

test("DG-318: fetched page text is drawn as text, a missing picture draws none", async () => {
  const href = "https://refuses.example.com/markup";
  const title = '<img src=x onerror="alert(1)">Bold <b>claim</b>';
  answers.set(href, {
    url: href,
    domain: "refuses.example.com",
    title,
    frameable: false,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(href, window.location),
      onClose() {},
    }),
  );
  const siteCard = await until(
    () => document.querySelector('[data-slot="link-preview-site-card"]'),
    "the link card",
  );
  assert.equal(
    siteCard.querySelectorAll("img, b").length,
    0,
    "no markup, no picture",
  );
  assert.ok(siteCard.textContent.includes(title), "the title as text");
  assert.match(
    siteCard.textContent,
    /refuses\.example\.com/,
    "the address's site",
  );
});

test("DG-318: a refused page with no fetched details keeps the message", async () => {
  const href = "https://refuses.example.com/bare";
  answers.set(href, {
    url: href,
    domain: "refuses.example.com",
    siteName: "Refuses Inc",
    frameable: false,
  });
  await mount(
    h(LinkPreviewDialog, {
      link: classifyLink(href, window.location),
      onClose() {},
    }),
  );
  const refused = await until(
    () => document.querySelector('[data-slot="link-preview-refused"]'),
    "the refusal",
  );
  assert.equal(refused.dataset.state, "message");
  assert.equal(
    refused.querySelectorAll('[data-slot="link-preview-site-card"]').length,
    0,
  );
  assert.ok(refused.querySelector("svg.lucide-globe"), "the globe message");
  assert.match(refused.textContent, /does not allow previews/);
});
