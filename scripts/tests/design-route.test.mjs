// DG-325: the Design area's addresses. `#m/design/<section>` opens that section and
// `#m/design/<section>/<document id>` one of its entries; each round-trips through `toHash`.
// Artwork has no entries; an unknown section or a malformed ID falls back to the overview.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { parseRoute, toHash, setManagedRoutes } = (
  await runnerImport(`${root}src/routes/use-hash.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const ID = "3a7b6114-0bc4-4a7e-8663-29a276fa128e";

test("each Design section and entry address opens that section or entry", () => {
  setManagedRoutes(true);
  try {
    assert.deepEqual(parseRoute("#m/design"), {
      kind: "managed",
      view: "design",
    });
    for (const section of ["themes", "artwork", "stories", "documents"]) {
      const route = parseRoute(`#m/design/${section}`);
      assert.deepEqual(route, { kind: "managed", view: "design", section });
      assert.equal(toHash(route), `#m/design/${section}`);
    }
    for (const section of ["themes", "stories", "documents"]) {
      const route = parseRoute(`#m/design/${section}/${ID}`);
      assert.deepEqual(route, {
        kind: "managed",
        view: "design",
        section,
        id: ID,
      });
      assert.equal(toHash(route), `#m/design/${section}/${ID}`);
    }
    for (const hash of [
      `#m/design/artwork/${ID}`,
      "#m/design/colours",
      "#m/design/themes/not-an-id",
      `#m/design/themes/${ID}/more`,
    ])
      assert.deepEqual(parseRoute(hash), { kind: "managed", view: "design" });
  } finally {
    setManagedRoutes(false);
  }
});

// DG-603: `#m/design/<system>[/<page>]`. A system is a document id or `base`; the former section
// words are reserved and never name a system.
test("a design system and its pages round-trip; legacy words never parse as a system", () => {
  setManagedRoutes(true);
  try {
    for (const system of [ID, "base"]) {
      const overview = parseRoute(`#m/design/${system}`);
      assert.deepEqual(overview, { kind: "managed", view: "design", system });
      assert.equal(toHash(overview), `#m/design/${system}`);
      for (const page of [
        "colours",
        "type",
        "logos",
        "artwork",
        "slides",
        "documents",
        "diagrams",
        "usage",
        "versions",
      ]) {
        const route = parseRoute(`#m/design/${system}/${page}`);
        assert.deepEqual(route, {
          kind: "managed",
          view: "design",
          system,
          page,
        });
        assert.equal(toHash(route), `#m/design/${system}/${page}`);
      }
    }
    // An unknown page opens the system's overview; extra parts and unknown systems open home.
    assert.deepEqual(parseRoute(`#m/design/${ID}/nonsense`), {
      kind: "managed",
      view: "design",
      system: ID,
    });
    for (const hash of [
      `#m/design/${ID}/colours/more`,
      "#m/design/not-a-system",
      "#m/design/Base",
    ])
      assert.deepEqual(parseRoute(hash), { kind: "managed", view: "design" });
    for (const word of ["themes", "stories", "documents", "artwork"])
      assert.equal(
        parseRoute(`#m/design/${word}`).system,
        undefined,
        `${word} is no system`,
      );
  } finally {
    setManagedRoutes(false);
  }
});

// DG-603 contract change 2: one design of a page, and the reserved `unfiled` system.
test("a design opens as a member of its page; `unfiled` is a system with three pages", () => {
  setManagedRoutes(true);
  try {
    for (const system of [ID, "base", "unfiled"])
      for (const page of ["colours", "type", "logos", "slides", "documents"]) {
        const route = parseRoute(`#m/design/${system}/${page}/${ID}`);
        assert.deepEqual(route, {
          kind: "managed",
          view: "design",
          system,
          page,
          member: ID,
        });
        assert.equal(toHash(route), `#m/design/${system}/${page}/${ID}`);
      }
    const list = parseRoute("#m/design/unfiled/slides");
    assert.deepEqual(list, {
      kind: "managed",
      view: "design",
      system: "unfiled",
      page: "slides",
    });
    assert.equal(toHash(list), "#m/design/unfiled/slides");
    // `unfiled` alone parses as a system without a page (the area redirects it home)
    assert.deepEqual(parseRoute("#m/design/unfiled"), {
      kind: "managed",
      view: "design",
      system: "unfiled",
    });
    // a member needs a design id and a page that lists designs
    for (const hash of [
      `#m/design/${ID}/artwork/${ID}`,
      `#m/design/${ID}/colours/not-an-id`,
      `#m/design/${ID}/colours/${ID}/more`,
    ])
      assert.equal(parseRoute(hash).member, undefined, hash);
  } finally {
    setManagedRoutes(false);
  }
});
