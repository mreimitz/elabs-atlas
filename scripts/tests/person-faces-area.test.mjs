/**
 * DG-664: the faces of the design area and the person card are drawn at named sizes; a face with
 * no written name beside it says the name once, and one beside a name stays decoration.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/person-faces-area-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

function draw(element) {
  const { document } = new JSDOM(renderToStaticMarkup(element)).window;
  return {
    document,
    faces: [...document.querySelectorAll('[data-slot="person-avatar"]')],
  };
}
const sizes = ({ faces }) =>
  faces.map((face) => face.getAttribute("data-face-size"));

test("DG-664: owners' faces stand alone, each named once, and the rest are still named", () => {
  const owners = ["Ada One", "Ben Two", "Cy Three", "Dee Four"].map(
    (name, index) => ({ id: `owner-${index}`, name }),
  );
  const view = draw(h(ui.OwnerFaces, { owners, label: "4 owners" }));
  assert.deepEqual(sizes(view), ["sm", "sm", "sm"]);
  assert.deepEqual(
    view.faces.map((face) => [
      face.getAttribute("role"),
      face.getAttribute("aria-label"),
    ]),
    [
      ["img", "Ada One"],
      ["img", "Ben Two"],
      ["img", "Cy Three"],
    ],
  );
  const row = view.document.querySelector("[data-system-owners]");
  assert.equal(row.getAttribute("title"), null);
  assert.equal(row.querySelector(".sr-only").textContent, "Dee Four");
  // The pointer's names are on a layer assistive technology does not read.
  const pointer = row.querySelector("[data-system-owner-names]");
  assert.equal(pointer.getAttribute("aria-hidden"), "true");
  assert.equal(pointer.title, "Ada One, Ben Two, Cy Three, Dee Four");
});

test("DG-664: a face beside a written name is decoration, at its named size", () => {
  const person = { id: "subject-dana", name: "Dana Reviewer" };
  for (const [element, size] of [
    [h(ui.PersonLine, { person }), "sm"],
    [h(ui.PersonName, { person }), "xs"],
    [
      // The button around it says the name (its card's own face: person-card.test.mjs).
      h(ui.PersonButton, {
        person: { subjectId: person.id, name: person.name },
        place: "owner",
        line: "Owner",
      }),
      "sm",
    ],
  ]) {
    const view = draw(element);
    assert.deepEqual(sizes(view), [size]);
    assert.equal(view.faces[0].getAttribute("aria-hidden"), "true");
    assert.equal(view.faces[0].getAttribute("aria-label"), null);
  }
});

test("DG-664: a system card names who published it, because the words beside the face are a date", () => {
  const card = {
    id: "system-1",
    label: "Field system",
    chip: "2.0",
    isDefault: false,
    font: null,
    swatches: [],
    counts: "1 colour",
    owners: [],
    ownersLabel: null,
    usage: "Not used yet",
    note: null,
    href: "#m/design/system-1",
    lastPublished: {
      id: "subject-anna",
      name: "Anna Keller",
      label: "Published 17 Dec",
    },
  };
  const view = draw(
    h(ui.TooltipProvider, null, h(ui.SystemCardView, { card })),
  );
  assert.deepEqual(sizes(view), ["xs"]);
  assert.equal(view.faces[0].getAttribute("role"), "img");
  assert.equal(view.faces[0].getAttribute("aria-label"), "Anna Keller");
  const stack = view.document.querySelector('[data-slot="face-stack"]');
  assert.equal(stack.getAttribute("aria-label"), "Published by");
});
