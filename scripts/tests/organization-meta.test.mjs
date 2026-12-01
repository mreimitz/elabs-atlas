// DG-401 slice C2: the organization's names reach the browser at runtime. The hosted server
// writes them into the entry page as two meta tags (server/managed/organization-meta.mjs) and
// the frontend reads them back (src/pack/runtime-organization.ts), falling back to the pack's
// names. A name is the administrator's free text, so it is escaped: a name holding <, & and "
// must come back exactly and never open a tag.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  ORGANIZATION_META,
  withOrganizationMeta,
} from "../../server/managed/organization-meta.mjs";
import { serveAsset } from "../../server/managed/assets.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const runtime = (
  await runnerImport(`${root}src/pack/runtime-organization.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const PAGE =
  '<!doctype html><html><head><title>Atlas</title></head><body><div id="root"></div></body></html>';
const PACK = { name: "Pack Organization", shortName: "Pack" };
const pageOf = (html) => new JSDOM(html).window.document;

test("the frontend reads the same two meta tags the server writes", () => {
  assert.deepEqual({ ...runtime.ORGANIZATION_META }, { ...ORGANIZATION_META });
});

test('a name holding <, & and " comes back exactly and opens no tag', () => {
  const names = {
    name: 'R&D <script>alert("x")</script> "Labs"',
    shortName: "A<B & 'C'",
  };
  const html = withOrganizationMeta(PAGE, names);
  assert.doesNotMatch(html, /<script>/);
  const page = pageOf(html);
  assert.equal(page.querySelectorAll("script").length, 0);
  assert.equal(page.head.querySelectorAll("meta").length, 2);
  assert.deepEqual(runtime.organizationFromPage(page, PACK), names);
});

test("the tags go into the head, before its end", () => {
  const html = withOrganizationMeta(PAGE, {
    name: "Example Organization",
    shortName: "Example",
  });
  assert.ok(
    html.indexOf(`name="${ORGANIZATION_META.name}"`) < html.indexOf("</head>"),
  );
  assert.ok(html.indexOf("<title>Atlas</title>") < html.indexOf("<meta"));
});

test("a missing or empty name is left out, so the pack's name stands", () => {
  const html = withOrganizationMeta(PAGE, {
    name: "",
    shortName: "Only Short",
  });
  assert.doesNotMatch(html, new RegExp(`name="${ORGANIZATION_META.name}"`));
  assert.deepEqual(runtime.organizationFromPage(pageOf(html), PACK), {
    name: PACK.name,
    shortName: "Only Short",
  });
  assert.equal(withOrganizationMeta(PAGE, {}), PAGE);
  assert.equal(withOrganizationMeta(PAGE), PAGE);
});

test("a page without a head end is left unchanged", () => {
  const fragment = "<div>no head</div>";
  assert.equal(
    withOrganizationMeta(fragment, { name: "Example", shortName: "Ex" }),
    fragment,
  );
});

test("without the tags, or with blank ones, the frontend keeps the pack's names", () => {
  assert.deepEqual(runtime.organizationFromPage(null, PACK), PACK);
  assert.deepEqual(runtime.organizationFromPage(pageOf(PAGE), PACK), PACK);
  const blank = PAGE.replace(
    "</head>",
    `<meta name="${ORGANIZATION_META.name}" content="   " /></head>`,
  );
  assert.deepEqual(runtime.organizationFromPage(pageOf(blank), PACK), PACK);
});

test("the served entry page carries the tags with a matching length", async () => {
  // The asset path is canonical (macOS: /var is /private/var), as loadAssets keeps it.
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), "atlas-organization-meta-")),
  );
  try {
    const path = join(dir, "index.html");
    await writeFile(path, PAGE);
    const { dev, ino, size, mtimeMs } = await stat(path);
    const asset = { path, dev, ino, size, mtimeMs, mime: "text/html" };
    let head = null;
    let body = null;
    const res = {
      writeHead: (status, headers) => (head = { status, headers }),
      end: (chunk) => (body = chunk),
    };
    const names = { name: "Ünïcode & Co", shortName: "Ü" };
    assert.equal(
      await serveAsset({ method: "GET" }, res, asset, (html) =>
        withOrganizationMeta(html, names),
      ),
      true,
    );
    assert.equal(head.status, 200);
    assert.equal(head.headers["Content-Length"], body.length);
    assert.ok(body.length > size);
    assert.deepEqual(
      runtime.organizationFromPage(pageOf(body.toString("utf8")), PACK),
      names,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
