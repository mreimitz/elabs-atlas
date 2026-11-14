// DG-346: the organization's name, the product wording and the brand artwork come from the
// active organization pack (docs/organization-pack.md, "Wording" and "Brand"). Every case here
// reads the expected values from the active pack; the neutral pack names no organization. What
// one organization's pack must read word for word lives in that pack's checks.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  atlasPack,
  brandArt,
  brandArtOf,
  emailImages,
  faviconOf,
  packServerSource,
} from "../../server/organization-pack-plugin.mjs";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";
import * as server from "../../server/managed/organization.mjs";
import {
  EMAIL_ATTACHMENTS,
  inviteEmail,
} from "../../server/managed/atlas-email.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const run = promisify(execFile);
const active = loadOrganizationPack({ log: () => {} });
const { organization, product } = active.manifest;
const ownWording = (key) =>
  Object.prototype.hasOwnProperty.call(product.wording, key)
    ? product.wording[key]
    : undefined;

/**
 * The words that name an organization: the id and the organization's names of every pack
 * under pack/ other than the neutral one, plus the guard words of every pack
 * (scripts/check-organization-words.mjs). The neutral pack's output may contain none of them.
 */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of readdirSync(join(base, "pack"))) {
    const file = join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const word of [
      manifest.id,
      manifest.organization?.name,
      manifest.organization?.shortName,
    ])
      if (word) words.add(word.toLowerCase());
  }
  return [...words];
}
const organizationWordList = readOrganizationWords(root);
const organizationWords = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;

test("the browser accessor fills names and placeholders, and prefers the pack's wording", async () => {
  const W = await load("src/pack/wording.ts");
  assert.equal(W.organizationName, organization.name);
  assert.equal(W.organizationShortName, organization.shortName);
  assert.equal(W.productName, product.name);
  assert.equal(
    W.fillWording("{product} for {organization} ({organizationShort}), {who}", {
      who: "you",
    }),
    `${product.name} for ${organization.name} (${organization.shortName}), you`,
  );
  assert.equal(W.fillWording("{missing} stays"), "{missing} stays");
  assert.equal(
    W.wording("signIn.zone", "Cloud"),
    W.fillWording(ownWording("signIn.zone") ?? "Cloud"),
  );
  assert.equal(
    W.wording("no.such.key", "Hello {organization}"),
    `Hello ${organization.name}`,
  );
  assert.equal(W.wording("toString", "own keys only"), "own keys only");
  const website = ownWording("organization.website");
  if (website) {
    const url = new URL(website);
    assert.deepEqual(W.organizationWebsite(), {
      href: url.href,
      site: url.hostname.replace(/^www\./, ""),
    });
  } else assert.equal(W.organizationWebsite(), null);
});

test("the server accessor reads the same pack and its email images", () => {
  assert.equal(server.organizationName, organization.name);
  assert.equal(server.productName, product.name);
  assert.equal(
    server.organizationWebsite(),
    ownWording("organization.website") ?? "",
  );
  assert.equal(
    server.wording("product.description", "a workspace"),
    server.fillWording(ownWording("product.description") ?? "a workspace"),
  );
  assert.equal(
    server.wording("no.such.key", "{product} {x}", { x: "y" }),
    `${product.name} y`,
  );
  const email = active.manifest.brand?.email ?? {};
  assert.deepEqual(Object.keys(server.EMAIL_IMAGES), Object.keys(email));
  assert.deepEqual(
    EMAIL_ATTACHMENTS.map((image) => [
      image.name,
      image.contentId,
      image.contentType,
    ]),
    Object.values(email).map((file) => {
      const name = basename(file);
      return [name, name.replace(/\.[^.]+$/, ""), "image/png"];
    }),
  );
});

test("the active pack's logo and mark draw inline with the shell's classes", async () => {
  const { BrandLogo } = await load("src/shell/brand-logo.tsx");
  const { BrandMark } = await load("src/shell/brand-mark.tsx");
  const art = brandArt(active);
  const logo = renderToStaticMarkup(
    createElement(BrandLogo, { className: "h-10" }),
  );
  assert.match(
    logo,
    /^<(svg|img|span) [^>]*class="[^"]*w-auto shrink-0 text-foreground h-10/,
  );
  if (art.logo) {
    assert.match(logo, /^<svg /);
    assert.ok(logo.includes(art.logo.body), "the logo's own markup");
  }
  const mark = renderToStaticMarkup(createElement(BrandMark));
  assert.match(
    mark,
    /^<(svg|img|span) [^>]*class="size-6 shrink-0 text-sidebar-foreground/,
  );
  if (art.mark) {
    assert.match(mark, /^<svg /);
    assert.ok(mark.includes(art.mark.body), "the mark's own markup");
  }
});

test("React attribute names: kebab-case becomes camelCase, data and aria stay", async () => {
  const { reactAttributeName } = await load("src/pack/brand-art.tsx");
  assert.equal(reactAttributeName("fill-rule"), "fillRule");
  assert.equal(reactAttributeName("stroke-linejoin"), "strokeLinejoin");
  assert.equal(reactAttributeName("data-slot"), "data-slot");
  assert.equal(reactAttributeName("aria-hidden"), "aria-hidden");
  assert.equal(reactAttributeName("class"), "className");
  assert.equal(reactAttributeName("xlink:href"), "xlinkHref");
});

test("brand artwork: the SVG root's attributes and markup; empty files have none; others are refused", () => {
  assert.deepEqual(
    brandArtOf(
      `<?xml version="1.0"?>\n<!-- art -->\n<svg viewBox='0 0 1 1' data-slot="x"><path d="M0 0"/></svg>\n`,
      { pack: "p", field: "brand.logo" },
    ),
    {
      attributes: { viewBox: "0 0 1 1", "data-slot": "x" },
      body: '<path d="M0 0"/>',
    },
  );
  assert.deepEqual(brandArtOf("<svg/>", { pack: "p", field: "brand.mark" }), {
    attributes: {},
    body: "",
  });
  assert.throws(
    () => brandArtOf("<html></html>", { pack: "p", field: "brand.logo" }),
    /brand\.logo is not an SVG file/,
  );
  const dir = mkdtempSync(join(tmpdir(), "atlas-brand-"));
  try {
    writeFileSync(join(dir, "logo.svg"), "  \n");
    writeFileSync(join(dir, "mark.svg"), "<svg><g/></svg>");
    assert.deepEqual(
      brandArt({
        id: "p",
        files: {
          "brand.logo": join(dir, "logo.svg"),
          "brand.mark": join(dir, "mark.svg"),
        },
      }),
      { mark: { attributes: {}, body: "<g/>" } },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("email images: attachment name, content ID and type from each file; the server module carries them", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-email-"));
  try {
    writeFileSync(join(dir, "Header.PNG"), Buffer.from([1, 2, 3]));
    const loaded = {
      id: "p",
      manifest: { organization: {}, product: {}, theme: { schemes: {} } },
      files: { "brand.email.header": join(dir, "Header.PNG") },
    };
    loaded.manifest.brand = { email: { header: "Header.PNG" } };
    assert.deepEqual(emailImages(loaded), {
      header: {
        name: "Header.PNG",
        contentId: "Header",
        contentType: "image/png",
        contentBytes: "AQID",
      },
    });
    const source = packServerSource(loaded);
    assert.match(source, /^export const pack = /);
    assert.match(source, /export const emailImages = \{"header":/);
    assert.doesNotMatch(source, /Header\.PNG"[^}]*brand/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the favicon is linked, and written only by a build with a page", () => {
  const plugin = atlasPack({ env: { ATLAS_PACK: active.id } });
  const pack = loadOrganizationPack({ env: { ATLAS_PACK: active.id } });
  assert.deepEqual(faviconOf(pack), {
    file: pack.files["brand.favicon"],
    path: "/favicon.svg",
    type: "image/svg+xml",
  });
  assert.deepEqual(plugin.transformIndexHtml.handler(), [
    {
      tag: "link",
      attrs: { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      injectTo: "head",
    },
  ]);
  const emitted = [];
  const context = (ids) => ({
    getModuleIds: () => ids[Symbol.iterator](),
    emitFile: (file) => emitted.push(file),
  });
  plugin.generateBundle.call(context(["/app/src/engine.ts"]));
  assert.equal(emitted.length, 0);
  plugin.generateBundle.call(context(["/app/index.html", "/app/src/main.tsx"]));
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].fileName, "favicon.svg");
});

test("the invitation carries the pack's description and its email logo", () => {
  const email = inviteEmail({
    inviterName: "Gail",
    origin: "https://atlas.example.com",
  });
  assert.ok(
    email.html.includes(
      server.wording(
        "product.description",
        "a workspace for architecture diagrams",
      ),
    ),
  );
  if (server.EMAIL_IMAGES.logo)
    assert.ok(email.html.includes(`cid:${server.EMAIL_IMAGES.logo.contentId}`));
  else assert.doesNotMatch(email.html, /cid:/);
});

test("the neutral pack's logo, mark and organization name name no organization", async () => {
  // Its own process: the pack is chosen once per process (ATLAS_PACK). The sign-in, invitation
  // and email texts: organization-pack-neutral.test.mjs.
  const probe = `import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const root = ${JSON.stringify(root)};
const load = async (file) => (await runnerImport(root + "/" + file, { root, configFile: false, logLevel: "error" })).module;
const out = {};
const logo = await load("src/shell/brand-logo.tsx");
const mark = await load("src/shell/brand-mark.tsx");
out.logo = renderToStaticMarkup(createElement(logo.BrandLogo));
out.mark = renderToStaticMarkup(createElement(mark.BrandMark));
const org = await import(root + "/server/managed/organization.mjs");
out.organization = org.organizationName;
process.stdout.write(JSON.stringify(out));
`;
  const { stdout } = await run(
    process.execPath,
    [
      "--import",
      join(root, "scripts/register-css-test-loader.mjs"),
      "--input-type=module",
      "--eval",
      probe,
    ],
    {
      cwd: root,
      env: { ...process.env, ATLAS_PACK: "neutral" },
      maxBuffer: 1 << 24,
    },
  );
  const out = JSON.parse(stdout);
  assert.equal(out.organization, "Atlas");
  for (const [name, value] of Object.entries(out))
    assert.doesNotMatch(JSON.stringify(value), organizationWords, name);
  assert.match(out.logo, /^<svg [^>]*data-slot="brand-logo"/);
  assert.doesNotMatch(out.logo, /<text\b/);
  assert.match(out.mark, /^<svg [^>]*data-slot="brand-mark"/);
});

test("the server refuses to read pack/ in production when the content engine is missing", async () => {
  const missing = new URL("file:///nonexistent-atlas/content-engine.mjs");
  const options = { serverModule: "atlas-no-such-module", engineUrl: missing };
  await assert.rejects(
    server.loadPackData({ ...options, env: { NODE_ENV: "production" } }),
    /content engine missing/,
  );
  const fallback = await server.loadPackData({ ...options, env: {} });
  assert.equal(fallback.pack.organization.name, organization.name);
});

test("an engine built before the organization pack asks to be rebuilt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-engine-"));
  try {
    const file = join(dir, "content-engine.mjs");
    writeFileSync(file, "export const other = 1;\n");
    await assert.rejects(
      server.loadPackData({
        serverModule: "atlas-no-such-module",
        engineUrl: new URL(`file://${file}`),
        env: { NODE_ENV: "production" },
      }),
      (error) =>
        error.message.includes(
          "rebuild with `node scripts/build-managed-engine.mjs`",
        ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("brand artwork that the page would run or fetch is refused, naming the pack and field", () => {
  const where = { pack: "acme", field: "brand.logo" };
  const refused = [
    ["<svg><script>alert(1)</script></svg>", /<script>/],
    ["<svg><foreignObject><div/></foreignObject></svg>", /<foreignObject>/],
    ["<svg><style>path{fill:red}</style></svg>", /<style>/],
    ['<svg onload="alert(1)"><g/></svg>', /event handler attribute \(onload\)/],
    [
      "<svg><path d=\"M0 0\" onclick='x()'/></svg>",
      /event handler attribute \(onclick\)/,
    ],
    [
      '<svg><a href="https://example.com/"><g/></a></svg>',
      /link that leaves the file \(href\)/,
    ],
    [
      '<svg><image xlink:href="data:image/png;base64,AA"/></svg>',
      /link that leaves the file \(xlink:href\)/,
    ],
    [
      '<svg><use href="logo.svg#a"/></svg>',
      /link that leaves the file \(href\)/,
    ],
  ];
  for (const [svg, reason] of refused)
    assert.throws(
      () => brandArtOf(svg, where),
      (error) =>
        error.message.startsWith(
          'Organization pack "acme": brand.logo contains',
        ) && reason.test(error.message),
      svg,
    );
  assert.deepEqual(
    brandArtOf('<svg><use href="#a" xlink:href="#b"/></svg>', where).body,
    '<use href="#a" xlink:href="#b"/>',
  );
  assert.equal(
    brandArtOf('<svg><path data-one="1" d="M0 0"/></svg>', where).body,
    '<path data-one="1" d="M0 0"/>',
  );
});
