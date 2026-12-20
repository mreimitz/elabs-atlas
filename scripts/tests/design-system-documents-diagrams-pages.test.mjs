// DG-606 (phase A, part b): the design system's Documents and Diagrams pages and the overview
// blocks, rendered on the server from the read parts' shapes.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  diagramsPart,
  documentsPart,
} from "../../server/managed/design-system-documents-diagrams.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const data = await load("design-data.tsx");
const documentsPage = await load("system-documents-page.tsx");
const diagramsPage = await load("system-diagrams-page.tsx");
const blocks = await load("system-overview-documents-diagrams.tsx");
const model = await load("system-documents-diagrams-model.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const render = (element) =>
  new JSDOM(
    renderToStaticMarkup(
      createElement(
        data.DesignDataProvider,
        { value: data.FIXTURE_DESIGN_DATA },
        createElement(TooltipProvider, null, element),
      ),
    ),
  ).window.document;

const member = (name, label) => ({
  kind: "document-design",
  documentId: `id-${name}`,
  name,
  label,
  version: "1.0.0",
  publicationId: `pub-${name}`,
});
const manifests = {
  plain: { family: "plain" },
  whitepaper: {
    family: "whitepaper",
    zones: {
      "cover-logo": {
        content: { logo: "primary" },
        on: "cover",
        anchor: "top-left",
      },
      "cover-art": {
        content: { art: "streak" },
        on: "cover",
        anchor: "right-middle",
      },
    },
  },
};
const documents = documentsPart({
  members: [member("plain", "Plain"), member("whitepaper", "Whitepaper")],
  manifestOf: (m) => manifests[m.name],
  usageOf: (m) => (m.name === "plain" ? 18 : null),
});
const roles = {
  "diagram.hero": "#1e6fa8",
  "diagram.other": "#d0e268",
  "diagram.zone": "#f2f3f5",
  "diagram.infra": "#4f5a00",
  "diagram.typography": "#3d434b",
  "diagram.muted": "#5f6670",
};
const diagrams = diagramsPart({ light: { roles }, dark: { roles } });

test("Documents page: one block per design with pages, parts and usage", () => {
  const doc = render(
    createElement(documentsPage.SystemDocumentsPage, { documents }),
  );
  const designs = [...doc.querySelectorAll("[data-document-design]")];
  assert.deepEqual(
    designs.map((d) => d.getAttribute("data-document-design")),
    ["plain", "whitepaper"],
  );
  assert.match(designs[0].textContent, /Used on 18 documents/);
  assert.doesNotMatch(designs[1].textContent, /Used on/);
  assert.equal(designs[0].querySelectorAll("[data-document-page]").length, 3);
  const parts = designs[1].querySelector("[data-document-parts]").textContent;
  assert.match(parts, /Logo/);
  assert.match(parts, /On the cover · anchored top left/);
  assert.match(parts, /Cover art · streak/);
});

test("Documents page: List uses shows beside the edit icon only for named uses (DG-623)", () => {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const listed = documentsPart({
    members: [member("plain", "Plain"), member("whitepaper", "Whitepaper")],
    manifestOf: (m) => manifests[m.name],
    usageOf: (m) =>
      m.name === "plain"
        ? Array.from({ length: 7 }, (_, i) => ({
            id: id(i + 1),
            title: `Report ${i + 1}`,
          }))
        : [],
  });
  const doc = render(
    createElement(documentsPage.SystemDocumentsPage, {
      documents: listed,
      editable: true,
      onEdit: () => {},
    }),
  );
  const [plain, paper] = doc.querySelectorAll("[data-document-design]");
  assert.match(plain.textContent, /Used on 7 documents/);
  const list = plain.querySelector('[data-uses-list="plain"]');
  assert.ok(list, "a design with named uses offers List uses");
  assert.equal(list.getAttribute("aria-label"), "List uses");
  // It sits beside the Edit icon, in the same row. Each icon button stands in its own
  // `[data-slot="icon-button"]` wrapper, so the row is the wrappers' common parent.
  const rowOf = (button) =>
    button.closest('[data-slot="icon-button"]').parentElement;
  assert.equal(
    rowOf(list),
    rowOf(plain.querySelector("[data-document-design-edit]")),
  );
  assert.match(paper.textContent, /Used on 0 documents/);
  assert.equal(paper.querySelector("[data-uses-list]"), null);
  // Not measured (the existing fixture's whitepaper) offers none either.
  const unmeasured = render(
    createElement(documentsPage.SystemDocumentsPage, { documents }),
  );
  assert.equal(unmeasured.querySelectorAll("[data-uses-list]").length, 0);
});

test("Documents page: no colour values drawn, edit only when a handler is given", () => {
  const read = render(
    createElement(documentsPage.SystemDocumentsPage, { documents }),
  );
  assert.equal(read.querySelector("[data-document-design-edit]"), null);
  assert.doesNotMatch(
    read.querySelector("[data-surface]").textContent,
    /#[0-9a-f]{6}|oklch/i,
  );
  const edit = render(
    createElement(documentsPage.SystemDocumentsPage, {
      documents,
      editable: true,
      onEdit: () => {},
    }),
  );
  const buttons = edit.querySelectorAll("[data-document-design-edit]");
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].getAttribute("aria-label"), "Edit Plain");
  // Someone the More menu's rule does not let change document designs opens it read only, even
  // where the view's own edit right (the fixture's) says yes.
  const open = render(
    createElement(documentsPage.SystemDocumentsPage, {
      documents,
      editable: false,
      onEdit: () => {},
    }),
  );
  const opens = open.querySelectorAll("[data-document-design-edit]");
  assert.equal(opens.length, 2);
  assert.equal(opens[0].getAttribute("aria-label"), "Open Plain");
});

test("Documents page: the meta line names the family, and colours are never repeated", () => {
  const doc = render(
    createElement(documentsPage.SystemDocumentsPage, { documents }),
  );
  const [plain, paper] = doc.querySelectorAll("[data-document-design]");
  assert.match(plain.textContent, /Plain family/);
  assert.match(paper.textContent, /Whitepaper family/);
  assert.doesNotMatch(plain.textContent, /Plain layout/);
  assert.doesNotMatch(paper.textContent, /Whitepaper layout/);
  // No swatch, no colour value: the theme's colours live on the Colours page alone.
  assert.equal(doc.querySelector("[data-swatch], [data-colour-row]"), null);
  assert.doesNotMatch(doc.body.textContent, /#[0-9a-f]{3,8}\b|rgb\(|oklch/i);
});

test("Documents page: an empty system says so", () => {
  const doc = render(
    createElement(documentsPage.SystemDocumentsPage, {
      documents: documentsPart({ members: [] }),
    }),
  );
  assert.match(doc.body.textContent, /No document designs/);
});

test("Diagrams page: node, flow, zone and infrastructure samples are drawn", () => {
  const doc = render(
    createElement(diagramsPage.SystemDiagramsPage, { diagrams }),
  );
  const styles = [...doc.querySelectorAll("[data-diagram-style]")].map((n) =>
    n.getAttribute("data-diagram-style"),
  );
  assert.deepEqual(
    styles.filter((s) => s.startsWith("node-")),
    ["node-hero", "node-other"],
  );
  assert.deepEqual(
    styles.filter((s) => s.startsWith("flow-")),
    ["flow-data", "flow-control"],
  );
  assert.equal(styles.filter((s) => s.startsWith("zone-")).length, 5);
  assert.ok(styles.includes("infrastructure"));
  assert.equal(
    doc
      .querySelector('[data-diagram-style="flow-control"] path')
      .getAttribute("stroke-dasharray"),
    "6 4",
  );
  assert.equal(
    doc
      .querySelector('[data-diagram-style="flow-data"] path')
      .hasAttribute("stroke-dasharray"),
    false,
  );
  assert.match(
    doc
      .querySelector('[data-diagram-style="node-hero"] rect')
      .getAttribute("style"),
    /#1e6fa8/,
  );
  assert.equal(doc.querySelectorAll("[data-diagram-group]").length, 4);
});

test("Diagrams page: the dark-mode switch has one fixed name and its state in aria-pressed", () => {
  const light = render(
    createElement(diagramsPage.SystemDiagramsPage, { diagrams }),
  );
  const toggle = light.querySelector("[data-diagrams-scheme-switch]");
  assert.equal(toggle.getAttribute("aria-label"), "Dark mode");
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.equal(
    light.querySelector("[data-surface]").getAttribute("data-diagram-scheme"),
    "light",
  );
  const dark = render(
    createElement(diagramsPage.SystemDiagramsPage, {
      diagrams: diagramsPart({
        light: { roles },
        dark: { roles: { ...roles, "diagram.hero": "#5aa9e0" } },
      }),
      initialScheme: "dark",
    }),
  );
  const pressed = dark.querySelector("[data-diagrams-scheme-switch]");
  assert.equal(pressed.getAttribute("aria-label"), "Dark mode");
  assert.equal(pressed.getAttribute("aria-pressed"), "true");
  assert.match(
    dark
      .querySelector('[data-diagram-style="node-hero"] rect')
      .getAttribute("style"),
    /#5aa9e0/,
  );
});

test("Diagrams page: a zone accent never draws thinner than 2 units", () => {
  const flat = { ...diagrams, zones: { ...diagrams.zones, accentHeight: 0 } };
  const doc = render(
    createElement(diagramsPage.SystemDiagramsPage, { diagrams: flat }),
  );
  const bar = doc.querySelectorAll('[data-diagram-style^="zone-"] rect')[1];
  assert.equal(bar.getAttribute("height"), "2");
});

test("Overview blocks: thumbnails, counts and links to their pages", () => {
  const doc = render(
    createElement(
      "div",
      null,
      createElement(blocks.OverviewDocumentsBlock, {
        systemId: "sys1",
        documents,
      }),
      createElement(blocks.OverviewDiagramsBlock, {
        systemId: "sys1",
        diagrams,
      }),
    ),
  );
  const docs = doc.querySelector('[data-block="Documents"]');
  assert.equal(docs.querySelector("a").textContent, "2 designs");
  assert.equal(
    docs.querySelector("a").getAttribute("href"),
    "#m/design/sys1/documents",
  );
  assert.equal(docs.querySelectorAll('[data-document-page="cover"]').length, 2);
  // One caption joins the shown designs' labels, as the prototype's "Whitepaper · Plain".
  assert.equal(
    docs.querySelector("[data-document-labels]").textContent,
    "Plain · Whitepaper",
  );
  const dia = doc.querySelector('[data-block="Diagrams"]');
  assert.equal(
    dia.querySelector("a").getAttribute("href"),
    "#m/design/sys1/diagrams",
  );
  assert.match(
    dia.textContent,
    /2 node styles · 2 flow styles · 5 zone styles · 1 infrastructure style/,
  );
  assert.ok(dia.querySelector("[data-diagram-thumbnail]"));
});

test("Overview Documents block: no designs, no link and an honest line", () => {
  const doc = render(
    createElement(blocks.OverviewDocumentsBlock, {
      systemId: "sys1",
      documents: documentsPart({ members: [] }),
    }),
  );
  assert.equal(doc.querySelector("a"), null);
  assert.match(doc.body.textContent, /No document designs/);
});

test("model: wording helpers", () => {
  assert.equal(model.documentsLink({ total: 1, designs: [] }), "1 design");
  assert.equal(model.familyLine("whitepaper"), "Whitepaper family");
  assert.equal(model.dashOf("none"), undefined);
  assert.equal(model.dashOf("6 4"), "6 4");
});
