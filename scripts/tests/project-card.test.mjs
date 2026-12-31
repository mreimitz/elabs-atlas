/**
 * DG-261: the project card as drawn (RS-23 board chapter 02), rendered without a browser: the
 * name links to the project's page, the type's logo stands in for a missing one, three tags and
 * "+n", the people and follower count, the last release, products, the cover band only with a
 * cover, the Draft ribbon only on a draft, and the hover "Open" only outside an embed. A card
 * drags only when the board hands it the drag wiring.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { ProjectCardView, projectCardHref, PROJECT_TYPE_LOOK } = (
  await runnerImport(`${root}/src/managed/project/project-card.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function card(overrides = {}) {
  return {
    folderId: uuid(),
    documentId: uuid(),
    name: "Atlas",
    slug: "atlas",
    type: "software",
    stage: "building",
    summary: "Architecture diagrams from YAML.",
    iconDocumentId: null,
    coverDocumentId: null,
    owner: { id: uuid(), displayName: "Ada Lovelace" },
    contributorCount: 2,
    followerCount: 14,
    tags: ["platform", "presales", "acme-cloud", "yaml", "diagrams"],
    products: [
      {
        documentId: uuid(),
        name: "Acme Cloud",
        iconDocumentId: null,
        catalog: null,
      },
    ],
    lastRelease: { version: "v0.9.2", date: "2026-10-24" },
    lastActivityAt: "2026-10-25T10:00:00Z",
    draft: false,
    publicationId: uuid(),
    etag: '"doc-1"',
    permissions: { setStage: true },
    following: false,
    ...overrides,
  };
}

const now = new Date("2026-10-26T12:00:00Z");
const render = (props) =>
  renderToStaticMarkup(h(ProjectCardView, { now, ...props }));

test("the card draws its parts and links to the project's page", () => {
  const one = card();
  const html = render({ card: one });
  assert.match(html, /data-slot="project-card"/);
  assert.ok(html.includes(`href="${projectCardHref(one)}"`));
  assert.equal(projectCardHref(one), `#m/doc/${one.documentId}`);
  assert.match(html, />Atlas</);
  assert.match(html, /Software/);
  assert.match(html, /Architecture diagrams from YAML\./);
  for (const tag of ["platform", "presales", "acme-cloud"])
    assert.ok(html.includes(`>${tag}<`), tag);
  assert.ok(!html.includes(">yaml<"));
  assert.match(html, />\+2</);
  assert.match(html, /2 more tags/);
  assert.match(html, /3 people · 14 followers/);
  assert.match(html, /v0\.9\.2/);
  assert.match(html, / · 2 d/);
  assert.match(html, /aria-label="Products"/);
  assert.match(html, /Acme Cloud/);
  assert.match(html, /data-slot="project-card-open"/);
  assert.ok(!html.includes('data-slot="project-cover"'));
  assert.ok(!html.includes('data-slot="project-draft-ribbon"'));
  // The type's logo on its tint stands in for a missing logo.
  assert.ok(html.includes(PROJECT_TYPE_LOOK.software.tint.split(" ")[0]));
  // Without the board's drag wiring the card does not lift.
  assert.ok(!html.includes('draggable="true"'));
});

test("a cover band, the Draft ribbon and the drag appear only when they apply", () => {
  const html = render({
    card: card({ coverDocumentId: uuid(), draft: true }),
    drag: { onDragStart() {}, onDragEnd() {} },
  });
  assert.match(html, /data-slot="project-cover"/);
  assert.match(html, /data-slot="project-draft-ribbon"/);
  assert.match(html, /data-draft="true"/);
  assert.match(html, /draggable="true"/);
});

test("as an embed the card has no hover action and never drags", () => {
  const html = render({
    card: card(),
    embed: true,
    drag: { onDragStart() {}, onDragEnd() {} },
  });
  assert.ok(!html.includes('data-slot="project-card-open"'));
  assert.ok(!html.includes('draggable="true"'));
});

test("a lone project reads 1 person and no follower count", () => {
  const html = render({
    card: card({
      contributorCount: 0,
      followerCount: 0,
      tags: [],
      products: [],
      lastRelease: null,
    }),
  });
  assert.match(html, /1 person</);
  assert.ok(!html.includes("follower"));
  assert.ok(!html.includes('data-slot="project-tags"'));
  assert.ok(!html.includes('data-slot="project-release"'));
});

test("DG-664: the card's faces are a stack that names its owner and counts the rest", () => {
  const html = render({ card: card() });
  assert.match(
    html,
    /role="list" aria-label="People on this project" data-slot="face-stack" data-face-size="sm"/,
  );
  // No name is written beside the face, so the face carries it.
  assert.match(
    html,
    /<span data-slot="person-avatar"[^>]*role="img" aria-label="Ada Lovelace"/,
  );
  // Three people, one drawn.
  assert.match(
    html,
    /data-slot="face-stack-more"[^>]*>\+2<span class="sr-only"> more<\/span>/,
  );
  const alone = render({ card: card({ contributorCount: 0 }) });
  assert.ok(alone.includes('data-slot="face-stack"'));
  assert.equal(alone.split('data-slot="face-stack-more"').length - 1, 0);
});
