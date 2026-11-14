/** DG-97: uploaded images, replaced logos and the image field, on isolated temporary files. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { promises as fs } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { testViteServer } from "./helpers/vite-server.mjs";
import { parse } from "yaml";

const app = fileURLToPath(new URL("../../", import.meta.url));
const { module: browser } = await runnerImport(
  join(app, "src/catalog/catalog-merge.ts"),
  { root: app, configFile: false, logLevel: "error" },
);
const index = {
  "aws/lambda": { path: "/icons/aws/lambda.svg", label: "Lambda", pack: "aws" },
  "aws/s3": { path: "/icons/aws/s3.svg", label: "S3", pack: "aws" },
};
const iconNames = new Set([
  "aws/lambda",
  "aws/s3",
  "lucide/box",
  "lucide/user",
]);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';
const dataUrl = (type, bytes) =>
  `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;

async function sandbox(run) {
  const dir = await fs.mkdtemp(join(tmpdir(), "atlas-images-"));
  try {
    await fs.cp(join(app, "server"), join(dir, "server"), { recursive: true });
    await fs.mkdir(join(dir, "catalog/parts"), { recursive: true });
    await fs.mkdir(join(dir, "public/icons"), { recursive: true });
    await fs.mkdir(join(dir, "workspace"));
    await fs.mkdir(join(dir, "src"));
    await fs.symlink(join(app, "node_modules"), join(dir, "node_modules"));
    await fs.writeFile(
      join(dir, "public/icons/index.json"),
      JSON.stringify(index),
    );
    await fs.writeFile(
      join(dir, "src/server-surface.ts"),
      `export const ICON_NAMES = new Set(${JSON.stringify([...iconNames])});\n` +
        "export function setUploadedIconNames(names) { for (const name of names) ICON_NAMES.add(name); }\n",
    );
    const disk = await import(
      pathToFileURL(join(dir, "server/catalog-fs.mjs")).href
    );
    const text = (file) => fs.readFile(join(dir, "catalog", file), "utf8");
    const put = (file, value) =>
      fs.writeFile(join(dir, "catalog", file), value);
    await run({ dir, disk, text, put });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("an upload is checked, stored once and joins the library as custom/<name>", () =>
  sandbox(async ({ dir, disk }) => {
    const refusals = [
      [{ name: "Bad Name", data: dataUrl("image/png", PNG) }, 400, /name/],
      [{ name: "x", data: "not a data url" }, 400, /SVG or PNG/],
      [{ name: "x", data: dataUrl("image/gif", PNG) }, 400, /SVG or PNG/],
      [
        { name: "x", data: dataUrl("image/png", "not a png") },
        400,
        /not a PNG/,
      ],
      [
        { name: "x", data: dataUrl("image/png", Buffer.alloc(512 * 1024 + 1)) },
        413,
        /512 KB/,
      ],
      [
        {
          name: "x",
          data: dataUrl("image/svg+xml", "<svg><script>1</script></svg>"),
        },
        400,
        /scripts/,
      ],
      [
        { name: "x", data: dataUrl("image/svg+xml", '<svg onload="x()"/>') },
        400,
        /event handlers/,
      ],
      [
        {
          name: "x",
          data: dataUrl("image/svg+xml", '<svg><rect/onclick="x()"/></svg>'),
        },
        400,
        /event handlers/,
      ],
      [
        {
          name: "x",
          data: dataUrl(
            "image/svg+xml",
            '<svg><rect style="fill:u\\72l(https://e.x/a)"/></svg>',
          ),
        },
        400,
        /escaped characters/,
      ],
      [
        {
          name: "x",
          data: dataUrl(
            "image/svg+xml",
            '<svg><image href="https://example.com/a.png"/></svg>',
          ),
        },
        400,
        /own elements/,
      ],
      [
        {
          name: "x",
          data: dataUrl(
            "image/svg+xml",
            '<!DOCTYPE svg [<!ENTITY a "b">]><svg/>',
          ),
        },
        400,
        /entities/,
      ],
      [
        { name: "x", data: dataUrl("image/svg+xml", "<html></html>") },
        400,
        /not an SVG/,
      ],
    ];
    for (const [input, status, message] of refusals)
      await assert.rejects(disk.addImage(input), (error) => {
        assert.equal(error.status, status, JSON.stringify(input.name));
        assert.match(error.message, message);
        return true;
      });
    await assert.rejects(fs.readdir(join(dir, "catalog/images")), {
      code: "ENOENT",
    });

    assert.deepEqual(
      await disk.addImage({
        name: "new-logo",
        data: dataUrl("image/png", PNG),
      }),
      {
        name: "custom/new-logo",
        path: "/icons/custom/new-logo.png",
        label: "New Logo",
      },
    );
    const plainDoctype =
      '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n' +
      SVG.replace(
        "<rect",
        '<defs><linearGradient id="g"/></defs><rect fill="url(#g)"',
      );
    await disk.addImage({
      name: "vector",
      data: dataUrl("image/svg+xml", plainDoctype),
    });
    await assert.rejects(
      disk.addImage({ name: "new-logo", data: dataUrl("image/svg+xml", SVG) }),
      { status: 409 },
    );
    assert.deepEqual(
      (await fs.readFile(join(dir, "catalog/images/new-logo.png"))).equals(PNG),
      true,
    );
    assert.deepEqual(Object.keys(await disk.customIcons()), [
      "custom/new-logo",
      "custom/vector",
    ]);
    assert.ok((await disk.packs()).includes("custom"));
    const all = await disk.readAll(iconNames);
    const entry = all.entries.find((e) => e.name === "custom/new-logo");
    assert.equal(entry.iconPath, "/icons/custom/new-logo.png");
    assert.equal(entry.label, "New Logo");
    assert.equal(all.images["custom/vector"].path, "/icons/custom/vector.svg");
    assert.equal(disk.vendorOf(join(disk.IMAGES_ROOT, "vector.svg")), "custom");
    const served = await disk.readImage("new-logo.png");
    assert.equal(served.type, "image/png");
    for (const bad of ["../aws.yaml", "new-logo.gif", "missing.png", ""])
      await assert.rejects(disk.readImage(bad), { status: 404 });
  }));

test("a shipped entry's icon names its replacement, in both merges alike", () =>
  sandbox(async ({ disk, put }) => {
    await disk.addImage({ name: "brand", data: dataUrl("image/png", PNG) });
    const vendors = {
      aws: [
        "# AWS",
        "lambda: {name: Lambda, icon: custom/brand}",
        "s3: {icon: lucide/box}",
      ].join("\n"),
    };
    await put("aws.yaml", vendors.aws);
    const live = await disk.readAll(iconNames);
    const byName = new Map(live.entries.map((e) => [e.name, e]));
    assert.equal(byName.get("aws/lambda").icon, "custom/brand");
    assert.equal(byName.get("aws/lambda").iconPath, "/icons/custom/brand.png");
    assert.equal(byName.get("aws/s3").icon, "aws/s3");
    assert.ok(
      live.problems.some((p) => /"s3" replaces its image with a glyph/.test(p)),
      live.problems.join("\n"),
    );
    const merged = browser.mergeCatalog({
      index: { ...index, ...(await disk.customIcons()) },
      iconNames: new Set([...iconNames, "custom/brand"]),
      vendors,
      parts: {},
    });
    assert.deepEqual(
      { entries: live.entries, problems: live.problems },
      { entries: merged.entries, problems: merged.problems },
    );

    // Unknown names and a leftover generic entry's glyph keep the shipped image.
    await put(
      "aws.yaml",
      "lambda: {icon: aws/nope}\ns3: {generic: true, kind: service, icon: lucide/user}\n",
    );
    const after = await disk.readAll(iconNames);
    const icons = Object.fromEntries(
      after.entries.map((e) => [e.name, e.icon]),
    );
    assert.equal(icons["aws/lambda"], "aws/lambda");
    assert.equal(icons["aws/s3"], "aws/s3");
    assert.deepEqual(after.problems, [
      'catalog/aws.yaml: "lambda" has an unknown icon; using its own image.',
    ]);
  }));

test("editEntry writes, resets and refuses images, and creates a shipped icon's entry", () =>
  sandbox(async ({ disk, text, put }) => {
    await disk.addImage({ name: "brand", data: dataUrl("image/png", PNG) });
    await put(
      "aws.yaml",
      "# AWS header\nlambda:\n  # keep me\n  name: Lambda\n  curated: true\ngeneric-thing: {kind: service, icon: lucide/box}\n",
    );
    await put("parts/aws.yaml", "preset: {name: Preset, icon: aws/lambda}\n");
    const edit = (slug, icon, part = false) =>
      disk.editEntry(
        { vendor: "aws", slug, part, fields: { icon } },
        iconNames,
      );
    await edit("lambda", "custom/brand");
    let file = await text("aws.yaml");
    assert.match(file, /^# AWS header\nlambda:\n {2}# keep me\n/);
    assert.equal(parse(file).lambda.icon, "custom/brand");
    assert.equal(parse(file).lambda.curated, true);
    await edit("lambda", "aws/lambda");
    assert.equal(parse(await text("aws.yaml")).lambda.icon, undefined);
    await edit("lambda", "aws/s3");
    await edit("lambda", null);
    assert.equal(parse(await text("aws.yaml")).lambda.icon, undefined);
    await assert.rejects(edit("lambda", "lucide/box"), /not by a glyph/);
    await assert.rejects(edit("lambda", "aws/nope"), /known icon/);

    // A shipped icon with no entry yet gets one, keeping the file's other entries.
    await edit("s3", "custom/brand");
    assert.equal(parse(await text("aws.yaml")).s3.icon, "custom/brand");
    assert.equal(
      parse(await text("aws.yaml"))["generic-thing"].kind,
      "service",
    );
    // A product without its own icon may take a glyph, and loses its image on reset.
    await edit("generic-thing", "lucide/user");
    assert.equal(
      parse(await text("aws.yaml"))["generic-thing"].icon,
      "lucide/user",
    );
    await edit("generic-thing", "");
    assert.equal(
      parse(await text("aws.yaml"))["generic-thing"].icon,
      undefined,
    );
    await assert.rejects(edit("missing", "aws/s3"), { status: 404 });
    // A part keeps an image.
    await edit("preset", "custom/brand", true);
    assert.equal(
      parse(await text("parts/aws.yaml")).preset.icon,
      "custom/brand",
    );
    await assert.rejects(edit("preset", null, true), /part needs an image/);
    // The uploaded pack is a vendor: its entries are editable into catalog/custom.yaml.
    await disk.editEntry(
      {
        vendor: "custom",
        slug: "brand",
        part: false,
        fields: { name: "Our brand" },
      },
      iconNames,
    );
    assert.equal(parse(await text("custom.yaml")).brand.name, "Our brand");
  }));

test("a replacement loop keeps every member's own image; the editor refuses to make one", () =>
  sandbox(async ({ disk, put, text }) => {
    const vendors = { aws: "lambda: {icon: aws/s3}\ns3: {icon: aws/lambda}\n" };
    await put("aws.yaml", vendors.aws);
    const live = await disk.readAll(iconNames);
    const icons = Object.fromEntries(live.entries.map((e) => [e.name, e]));
    assert.equal(icons["aws/lambda"].icon, "aws/lambda");
    assert.equal(icons["aws/lambda"].iconPath, "/icons/aws/lambda.svg");
    assert.equal(icons["aws/s3"].icon, "aws/s3");
    assert.equal(
      live.problems.filter((p) => /leads back to its own image/.test(p)).length,
      2,
    );
    const merged = browser.mergeCatalog({
      index,
      iconNames,
      vendors,
      parts: {},
    });
    assert.deepEqual(
      { entries: live.entries, problems: live.problems },
      { entries: merged.entries, problems: merged.problems },
    );

    await put("aws.yaml", "lambda: {icon: aws/s3}\n");
    await assert.rejects(
      disk.editEntry(
        {
          vendor: "aws",
          slug: "s3",
          part: false,
          fields: { icon: "aws/lambda" },
        },
        iconNames,
      ),
      /already draws this product's image/,
    );
    assert.equal(parse(await text("aws.yaml")).s3, undefined);
  }));

test("an uploaded image deleted by hand stops being a known icon", () =>
  sandbox(async ({ dir, disk, put }) => {
    await disk.addImage({ name: "brand", data: dataUrl("image/png", PNG) });
    await put("aws.yaml", "lambda: {icon: custom/brand}\n");
    // The caller (the app's ICON_NAMES) may still list the old upload.
    const stale = new Set([...iconNames, "custom/brand"]);
    assert.equal(
      (await disk.readAll(stale)).entries.find((e) => e.name === "aws/lambda")
        .icon,
      "custom/brand",
    );
    await fs.rm(join(dir, "catalog/images/brand.png"));
    const after = await disk.readAll(stale);
    assert.equal(
      after.entries.find((e) => e.name === "aws/lambda").icon,
      "aws/lambda",
    );
    assert.equal(
      after.entries.some((e) => e.name === "custom/brand"),
      false,
    );
    await assert.rejects(
      disk.editEntry(
        {
          vendor: "aws",
          slug: "s3",
          part: false,
          fields: { icon: "custom/brand" },
        },
        stale,
      ),
      /known icon/,
    );
  }));

test("the MCP fill keeps a replacement and drops a leftover generic glyph", () =>
  sandbox(async ({ disk, text, put }) => {
    await disk.addImage({ name: "brand", data: dataUrl("image/png", PNG) });
    await put(
      "aws.yaml",
      "lambda: {icon: custom/brand}\ns3: {generic: true, kind: service, icon: lucide/user}\n",
    );
    const result = await disk.update(
      "aws",
      [
        { slug: "lambda", description: "Functions." },
        { slug: "s3", description: "Objects." },
      ],
      { iconNames },
    );
    assert.deepEqual(result.written, ["lambda", "s3"]);
    const file = parse(await text("aws.yaml"));
    assert.equal(file.lambda.icon, "custom/brand");
    assert.equal(file.s3.icon, undefined);
    assert.equal(file.s3.generic, undefined);
  }));

test("upload and image routes sit behind the local guard; edits know uploaded names", () =>
  sandbox(async ({ dir, put, text }) => {
    await put("aws.yaml", "lambda: {name: Lambda}\n");
    const { atlasWorkspace } = await import(
      pathToFileURL(join(dir, "server/workspace-plugin.mjs")).href
    );
    const vite = await testViteServer({
      root: dir,
      configFile: false,
      plugins: [atlasWorkspace()],
      server: { host: "127.0.0.1", port: 0, strictPort: false },
      logLevel: "silent",
    });
    try {
      await vite.listen();
      const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
      const post = (body, headers = {}) =>
        fetch(`${origin}/api/catalog/image`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        });
      const upload = { name: "brand", data: dataUrl("image/svg+xml", SVG) };
      assert.equal(
        (await post(upload, { Origin: "https://foreign.example" })).status,
        403,
      );
      const created = await post(upload);
      assert.equal(created.status, 201);
      assert.equal((await created.json()).name, "custom/brand");
      assert.equal((await post(upload)).status, 409);

      const image = await fetch(`${origin}/icons/custom/brand.svg`);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get("content-type"), "image/svg+xml");
      assert.equal(await image.text(), SVG);
      assert.equal(
        (await fetch(`${origin}/icons/custom/%E0%A4%A.png`)).status,
        404,
      );
      assert.equal(
        (await fetch(`${origin}/icons/custom/..%2Faws.yaml`)).status,
        404,
      );
      // DNS rebinding: a page whose name resolves here still sends its own Host.
      const rebound = await new Promise((resolve, reject) =>
        get(
          `${origin}/icons/custom/brand.svg`,
          { headers: { Host: "evil.example" } },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        ).on("error", reject),
      );
      assert.equal(rebound, 403);

      const edited = await fetch(`${origin}/api/catalog/entry`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendor: "aws",
          slug: "lambda",
          part: false,
          fields: { icon: "custom/brand" },
        }),
      });
      assert.equal(edited.status, 200, await edited.clone().text());
      assert.equal(parse(await text("aws.yaml")).lambda.icon, "custom/brand");
      const listed = await fetch(`${origin}/api/catalog/all`);
      assert.equal(listed.status, 200, await listed.clone().text());
      const all = await listed.json();
      assert.equal(
        all.entries.find((e) => e.name === "aws/lambda").icon,
        "custom/brand",
      );
      assert.deepEqual(Object.keys(all.images), ["custom/brand"]);
    } finally {
      await vite.close();
    }
  }));
