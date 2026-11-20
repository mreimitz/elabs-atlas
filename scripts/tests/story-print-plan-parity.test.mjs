/**
 * DG-226: the render job's page plan (server/managed/render-jobs.mjs `planRenderPages`) and the
 * print page's (src/story-player/print/print-plan.ts `planPrintPages`) give the same pages for the
 * same manifest: the render service's pages are the print page's, and the server checks them
 * against its own plan one to one (story-exports.mjs). The fixture covers the scene `show`
 * capability, a scene without a type (malformed: a `missing` placeholder), placeholders of every
 * kind, a shared section, a repeated and an unknown stop and a second named route, which `route`
 * plans (owner decision 2026-11-20: any route may be exported).
 *
 * Run: node --test scripts/tests/story-print-plan-parity.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { planRenderPages } from "../../server/managed/render-jobs.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { planPrintPages } = (
  await runnerImport(`${root}src/story-player/print/print-plan.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const fixture = JSON.parse(
  await readFile(
    `${root}tests/fixtures/story-player/print-plan-parity.json`,
    "utf8",
  ),
);

const clientPages = (manifest) =>
  planPrintPages(manifest).map((page) =>
    page.kind === "placeholder"
      ? {
          key: page.key,
          kind: page.kind,
          status: page.placeholder.status,
          fallback: page.placeholder.fallback,
        }
      : { key: page.key, kind: page.kind },
  );

const serverPages = (manifest) =>
  planRenderPages(manifest, { scenes: null }).map((page) =>
    page.page === "placeholder"
      ? {
          key: page.key,
          kind: "placeholder",
          status: page.status,
          fallback: page.fallback,
        }
      : {
          key: page.key,
          kind: page.page === "native" ? "static-fallback" : page.page,
        },
  );

test("the server and the print page plan the same pages", () => {
  assert.deepEqual(clientPages(fixture.manifest), fixture.pages);
  assert.deepEqual(serverPages(fixture.manifest), fixture.pages);
});

test("both refuse a manifest without a default route", () => {
  const manifest = {
    ...fixture.manifest,
    routes: fixture.manifest.routes.map((r) => ({ ...r, default: false })),
  };
  assert.throws(() => planPrintPages(manifest), { code: "no-default-route" });
  assert.throws(() => planRenderPages(manifest, { scenes: null }), {
    code: "no-default-route",
  });
});

test("with `scenes` both plan only those scenes' pages, off the route too (an off-route thumbnail)", () => {
  // Off the default route: a named route's scene, a detail scene, an off-route section's
  // member, a scene on no route, and one the reader may not read.
  const manifest = structuredClone(fixture.manifest);
  const open = manifest.scenes.find((s) => s.id === "s-open");
  const libB = manifest.scenes.find((s) => s.id === "lib/s-b");
  const lib = manifest.sections.find((s) => s.id === "lib");
  manifest.scenes.push(
    { ...structuredClone(open), id: "s-alt", title: "Alt" },
    { ...structuredClone(open), id: "lib/s-more", title: "More" },
    { ...structuredClone(libB), id: "aside/s-c", title: "Aside C" },
    { id: "s-locked", status: "restricted", fallback: "Ask Ana." },
  );
  lib.details = ["lib/s-more"];
  manifest.sections.push({
    ...structuredClone(lib),
    id: "aside",
    title: "Aside",
    scenes: ["aside/s-c"],
    details: [],
  });
  manifest.routes.push({
    id: "detour",
    title: "Detour",
    default: false,
    stops: ["s-alt", "aside"],
  });
  const expected = {
    "s-alt": { key: "s-alt", kind: "slide" },
    "lib/s-more": { key: "lib/s-more", kind: "slide" },
    "aside/s-c": { key: "aside/s-c", kind: "static-fallback" },
    "s-hidden": { key: "s-hidden", kind: "slide" },
    "s-locked": {
      key: "s-locked",
      kind: "placeholder",
      status: "restricted",
      fallback: "Ask Ana.",
    },
    // On the route, alone: the same page the route gives it.
    "s-secret": fixture.pages.find((page) => page.key === "s-secret"),
  };
  const client = (scenes) =>
    planPrintPages(manifest, { scenes }).map((page) =>
      page.kind === "placeholder"
        ? {
            key: page.key,
            kind: page.kind,
            status: page.placeholder.status,
            fallback: page.placeholder.fallback,
          }
        : { key: page.key, kind: page.kind },
    );
  const server = (scenes) =>
    planRenderPages(manifest, { scenes }).map((page) =>
      page.page === "placeholder"
        ? {
            key: page.key,
            kind: "placeholder",
            status: page.status,
            fallback: page.fallback,
          }
        : {
            key: page.key,
            kind: page.page === "native" ? "static-fallback" : page.page,
          },
    );
  for (const [key, page] of Object.entries(expected)) {
    assert.deepEqual(client([key]), [page], key);
    assert.deepEqual(server([key]), [page], key);
  }
  // One page, index 0, inside its section: the heading tree still names the section.
  const [member] = planPrintPages(manifest, { scenes: ["aside/s-c"] });
  assert.equal(member.index, 0);
  assert.deepEqual(member.sections, ["Aside"]);
  assert.equal(member.depth, 1);
  // No default route is needed to plan named scenes.
  const routeless = {
    ...manifest,
    routes: manifest.routes.map((r) => ({ ...r, default: false })),
  };
  assert.deepEqual(
    planPrintPages(routeless, { scenes: ["s-alt"] }).map((p) => p.key),
    ["s-alt"],
  );
  // The route plan itself is unchanged by the off-route scenes.
  assert.deepEqual(
    planPrintPages(manifest).map((page) => page.key),
    fixture.pages.map((page) => page.key),
  );
});

test("with `route` both plan that named route's stops, and refuse a route the story does not list", () => {
  // Owner decision 2026-11-20: any route may be exported. A named route expands its stops
  // exactly as the default route does (a readable section to its scenes, a repeated stop once,
  // a placeholder kept), so the service's pages still line up with the print page's.
  const manifest = structuredClone(fixture.manifest);
  manifest.routes.push({
    id: "detour",
    title: "Detour",
    default: false,
    stops: ["s-end", "lib", "s-secret", "closed", "s-end", "s-nowhere"],
  });
  const client = (route) =>
    planPrintPages(manifest, { route }).map((page) =>
      page.kind === "placeholder"
        ? {
            key: page.key,
            kind: page.kind,
            status: page.placeholder.status,
            fallback: page.placeholder.fallback,
          }
        : { key: page.key, kind: page.kind },
    );
  const server = (route) =>
    planRenderPages(manifest, { scenes: null, route }).map((page) =>
      page.page === "placeholder"
        ? {
            key: page.key,
            kind: "placeholder",
            status: page.status,
            fallback: page.fallback,
          }
        : {
            key: page.key,
            kind: page.page === "native" ? "static-fallback" : page.page,
          },
    );
  const page = (key) => fixture.pages.find((entry) => entry.key === key);
  const detour = [
    page("s-end"),
    page("lib/s-a"),
    page("lib/s-b"),
    page("s-secret"),
    page("closed"),
    page("s-nowhere"),
  ];
  assert.deepEqual(client("detour"), detour);
  assert.deepEqual(server("detour"), detour);
  // The fixture's own named route, and the default route asked for by its id.
  assert.deepEqual(client("short"), [page("s-end")]);
  assert.deepEqual(server("short"), [page("s-end")]);
  assert.deepEqual(client("main"), fixture.pages);
  assert.deepEqual(server("main"), fixture.pages);
  // A named route does not need a default route.
  const routeless = {
    ...manifest,
    routes: manifest.routes.map((r) => ({ ...r, default: false })),
  };
  assert.deepEqual(
    planPrintPages(routeless, { route: "short" }).map((p) => p.key),
    ["s-end"],
  );
  assert.deepEqual(
    planRenderPages(routeless, { scenes: null, route: "short" }).map(
      (p) => p.key,
    ),
    ["s-end"],
  );
  for (const unknown of ["nope", "default"]) {
    assert.throws(() => planPrintPages(manifest, { route: unknown }), {
      code: "unknown-route",
    });
    assert.throws(
      () => planRenderPages(manifest, { scenes: null, route: unknown }),
      (error) => error.code === "unknown-route" && error.status === 422,
    );
  }
});
