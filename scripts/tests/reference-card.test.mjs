/**
 * DG-285: a referenced diagram's popup (RS-24 "Referenced-diagram popup", live review finding
 * 13). The header names no storage file, the preview comes before a one-line purpose, the
 * actions and the folded reference close the card, and the card stays 16 px clear of each
 * viewport edge. The editor and the published page draw the same body.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const body = await load("src/interaction/details-card-body.tsx");
const card = await load("src/interaction/reference-card.tsx");
const { protocolComponentDetails } = await load(
  "src/edges/protocol-details.ts",
);

const ID = "3d5b6c65-5aa4-4baf-841c-c4e4b5f22762";
const details = (extra = {}) => ({
  kind: "composite",
  name: "HTTPS handshake",
  eyebrow: "Sequence",
  icon: "lucide/arrow-left-right",
  badges: [],
  description: "How a client and the gateway agree on keys.",
  docsUnverified: false,
  componentPath: `${ID}.yaml`,
  ...extra,
});
const render = (props) =>
  renderToStaticMarkup(
    createElement(body.DetailsCardBody, { titleId: "t", ...props }),
  );
const at = (html, marker) => {
  const index = html.indexOf(marker);
  assert.notEqual(index, -1, `${marker} is drawn`);
  return index;
};

test("a diagram named on a connection says no storage file name under its title", () => {
  const shown = protocolComponentDetails({
    path: `${ID}.yaml`,
    title: "HTTPS handshake",
    kind: "sequence",
  });
  assert.equal(shown.name, "HTTPS handshake");
  assert.equal(shown.subtitle, undefined);
  assert.equal(shown.componentPath, `${ID}.yaml`);
  const html = render({ details: shown });
  assert.doesNotMatch(html, new RegExp(`${ID}\\.yaml`));
});

test("an untitled referenced diagram is named by its document, never by its storage file", () => {
  const { referenceName } = card;
  // A titled diagram keeps its own title.
  assert.equal(
    referenceName("HTTPS handshake", `${ID}.yaml`, "Other"),
    "HTTPS handshake",
  );
  // Untitled, so named after its file: the document's title instead.
  assert.equal(
    referenceName(ID, `${ID}.yaml`, "Billing internals"),
    "Billing internals",
  );
  // The title is still loading, the reader may not read it, or the page is published offline.
  for (const unknown of [undefined, null])
    assert.equal(referenceName(ID, `${ID}.yaml`, unknown), "Untitled diagram");
  assert.equal(
    referenceName("component-1", "embedded/component-1.yaml", undefined),
    "Untitled diagram",
  );
});

test("the popup: scope in the header, preview before a one-line purpose, actions and reference last", () => {
  const html = render({
    details: details(),
    preview: createElement("div", { "data-slot": "test-preview" }),
    usedIn: createElement("div", { "data-slot": "test-used-in" }),
    reference: {
      scope: createElement("span", { "data-slot": "test-scope" }, "In Team"),
      actions: createElement("div", { "data-slot": "test-actions" }),
      technical: createElement("div", { "data-slot": "test-technical" }),
    },
  });
  const header = at(html, 'data-slot="details-card-header"');
  const scope = at(html, 'data-slot="test-scope"');
  const preview = at(html, 'data-slot="test-preview"');
  const purpose = at(html, 'data-slot="details-card-description"');
  const usedIn = at(html, 'data-slot="test-used-in"');
  const actions = at(html, 'data-slot="test-actions"');
  const technical = at(html, 'data-slot="test-technical"');
  assert.ok(header < scope && scope < preview, "the scope sits in the header");
  assert.ok(html.indexOf("</div></div>", header) > scope);
  assert.ok(preview < purpose, "the preview comes before the purpose");
  assert.ok(purpose < usedIn && usedIn < actions && actions < technical);
  assert.match(html, /line-clamp-1/);
  assert.doesNotMatch(html, /line-clamp-3/);
});

test("every other card keeps its order and three lines", () => {
  const html = render({
    details: details({ componentPath: undefined, kind: "service" }),
    preview: createElement("div", { "data-slot": "test-preview" }),
  });
  assert.ok(
    at(html, 'data-slot="details-card-description"') <
      at(html, 'data-slot="test-preview"'),
  );
  assert.match(html, /line-clamp-3/);
  assert.doesNotMatch(html, /line-clamp-1/);
});

test("Open diagram and View usages are offered only for a diagram the reader may open", () => {
  const props = { title: "HTTPS handshake", onOpen() {} };
  assert.equal(
    renderToStaticMarkup(createElement(card.ReferenceActions, props)),
    "",
  );
  const open = renderToStaticMarkup(
    createElement(card.ReferenceActions, {
      ...props,
      href: `#m/doc/${ID}`,
    }),
  );
  assert.match(open, />Open diagram</);
  assert.doesNotMatch(open, /View usages/);
  const both = renderToStaticMarkup(
    createElement(card.ReferenceActions, {
      ...props,
      href: `#m/doc/${ID}`,
      onUsages() {},
    }),
  );
  assert.match(both, />Open diagram</);
  assert.match(
    both,
    /aria-label="View usages of HTTPS handshake"[^>]*>View usages</,
  );
});

test("the reference is folded into Technical details and written as YAML writes it", () => {
  assert.equal(card.referenceOf(`${ID}.yaml`), `ws/${ID}`);
  assert.equal(
    card.referenceOf("components/queue.yaml"),
    "ws/components/queue",
  );
  const html = renderToStaticMarkup(
    createElement(card.ReferenceTechnical, { componentPath: `${ID}.yaml` }),
  );
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, />Technical details</);
  assert.doesNotMatch(html, new RegExp(ID), "folded until asked for");
});

test("a card opens beside its node where it fits whole, else under or over it at the viewport's width", async () => {
  const { detailsCardSide } = await load(
    "src/interaction/details-card-class.ts",
  );
  // Desktop: room on the right, or only on the left (Radix flips right to left itself).
  const desktop = { width: 1440, height: 900 };
  const phone = { width: 390, height: 844 };
  const box = (left, right, top = 300, bottom = 360) => ({
    left,
    right,
    top,
    bottom,
  });
  assert.equal(detailsCardSide(box(600, 760), 480, desktop), "right");
  assert.equal(detailsCardSide(box(900, 1100), 480, desktop), "right");
  // Too little room on either side for the whole card.
  assert.equal(
    detailsCardSide(box(400, 600), 480, { width: 1000, height: 900 }),
    "bottom",
  );
  // A phone: a 358 px card (390 minus 32) fits beside no node.
  assert.equal(detailsCardSide(box(140, 250), 480, phone), "bottom");
  assert.equal(detailsCardSide(box(20, 60), 320, phone), "bottom");
  // Exactly the card and its 16 px margin is enough.
  assert.equal(
    detailsCardSide(box(0, 100), 320, { width: 436, height: 900 }),
    "right",
  );
  assert.equal(
    detailsCardSide(box(0, 101), 320, { width: 436, height: 900 }),
    "bottom",
  );
  // Above or below, whichever has more room: a chip as wide as the card near the bottom (the
  // walk saw a 129 px card under one) opens over it; one near the top opens under it.
  assert.equal(detailsCardSide(box(475, 955, 700, 750), 480, desktop), "top");
  assert.equal(
    detailsCardSide(box(475, 955, 120, 170), 480, desktop),
    "bottom",
  );
  assert.equal(detailsCardSide(box(140, 250, 600, 700), 480, phone), "top");
});

test("beside its node a card needs its gap from the node too, or Radix narrows it", async () => {
  const { detailsCardSide, DETAILS_CARD_OFFSET } = await load(
    "src/interaction/details-card-class.ts",
  );
  assert.equal(DETAILS_CARD_OFFSET, 4);
  const desktop = { width: 1440, height: 900 };
  // The walk's published page: the node ends at 944 px, 480 px from the 16 px margin, but the
  // 4 px gap left Radix 476 px, and the card read 476 wide. Under or over it keeps 480.
  // A wide node, so the left has no room either.
  const node = { left: 300, right: 944, top: 300, bottom: 360 };
  assert.equal(
    detailsCardSide(node, 480, desktop, DETAILS_CARD_OFFSET),
    "bottom",
  );
  assert.equal(
    detailsCardSide({ ...node, right: 940 }, 480, desktop, DETAILS_CARD_OFFSET),
    "right",
  );
  // The same on the left, where Radix flips it.
  const leftOf = { left: 500, right: 1300, top: 300, bottom: 360 };
  assert.equal(
    detailsCardSide(leftOf, 480, desktop, DETAILS_CARD_OFFSET),
    "right",
  );
  assert.equal(
    detailsCardSide(
      { ...leftOf, left: 499 },
      480,
      desktop,
      DETAILS_CARD_OFFSET,
    ),
    "bottom",
  );
  // Both cards pass that gap to Radix themselves, so the two agree.
  for (const file of [
    "src/interaction/details-card.tsx",
    "src/edges/protocol-chip.tsx",
  ]) {
    const text = readFileSync(resolve(root, file), "utf8");
    assert.match(text, /sideOffset=\{DETAILS_CARD_OFFSET\}/, file);
    assert.match(
      text,
      /window\.innerHeight \},\s*DETAILS_CARD_OFFSET,\s*\)/,
      file,
    );
  }
});

test("both cards stay 16 px clear of each viewport edge", () => {
  for (const name of ["DETAILS_CARD_CLASS", "DETAILS_CARD_WIDE_CLASS"])
    assert.match(body[name], /max-w-\[min\(calc\(100vw-2rem\),/, name);
  assert.match(body.DETAILS_CARD_WIDE_CLASS, /\bw-\[30rem\]/);
});
