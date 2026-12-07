import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { test } from "node:test";
import {
  MAP_BOUNDARY_DIRECTORY,
  loadMapBoundaries,
} from "../../src/geography/map-boundaries.mjs";
import { stageMapBoundaries } from "../../src/geography/stage-map-boundaries.mjs";
import { loadAssets, serveAsset } from "../../server/managed/assets.mjs";
import { requestPath } from "../../server/managed/http.mjs";
import { dockerignoreAdmits } from "../builder-parity.mjs";

const collection = (id) => ({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { id },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
    },
  ],
});

test("the container context excludes public files outside the release layers and icons", async () => {
  const ignoreFile = new URL("../../.dockerignore", import.meta.url);
  const ignore = (await readFile(ignoreFile, "utf8")).split("\n");
  for (const path of [
    "public/stray.txt",
    "public/assets/scratch.json",
    `public/${MAP_BOUNDARY_DIRECTORY}/notes.json`,
    `public/${MAP_BOUNDARY_DIRECTORY}/CHE.json/extra.json`,
  ]) {
    assert.equal(dockerignoreAdmits(ignore, path), false, path);
  }
  for (const path of [
    "public/icons/example.svg",
    `public/${MAP_BOUNDARY_DIRECTORY}/world.json`,
    `public/${MAP_BOUNDARY_DIRECTORY}/CHE.json`,
  ]) {
    assert.equal(dockerignoreAdmits(ignore, path), true, path);
  }
});

test("the managed build stages named borders and serves each layer on its own", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "atlas-map-boundaries-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "public", MAP_BOUNDARY_DIRECTORY);
  const output = join(root, "dist");
  await stageMapBoundaries(root, output);
  await mkdir(source, { recursive: true });
  await assert.rejects(
    stageMapBoundaries(root, output),
    /world boundary layer is missing/,
  );
  for (const code of ["world", "CHE", "USA"]) {
    await writeFile(
      join(source, `${code}.json`),
      JSON.stringify(collection(code)),
    );
  }
  await writeFile(join(source, "input.csv"), "never included");
  await writeFile(join(source, "provenance.json"), "never included");
  await stageMapBoundaries(root, output);
  const staged = join(output, MAP_BOUNDARY_DIRECTORY);
  assert.deepEqual((await readdir(staged)).sort(), [
    "CHE.json",
    "USA.json",
    "world.json",
  ]);
  await writeFile(
    join(output, "index.html"),
    "<!doctype html><title>Atlas</title>",
  );
  await writeFile(
    join(output, ".atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  await writeFile(join(staged, "arbitrary.json"), "{}");
  await writeFile(join(staged, "other.js"), "");
  await writeFile(join(output, "assets", "arbitrary.json"), "{}");
  const assets = await loadAssets(output);
  assert.deepEqual(
    [...assets.keys()].sort(),
    [
      "/index.html",
      ...["CHE", "USA", "world"].map(
        (code) => `/${MAP_BOUNDARY_DIRECTORY}/${code}.json`,
      ),
    ].sort(),
  );

  const prefix = `/${MAP_BOUNDARY_DIRECTORY}`;
  const requested = [];
  const server = createServer(async (req, res) => {
    try {
      requested.push(req.url);
      const path = requestPath(req.url);
      if (!path) {
        res.writeHead(400).end();
        return;
      }
      if (path === `${prefix}/CAN.json`) {
        res.writeHead(302, { Location: `${prefix}/world.json` }).end();
        return;
      }
      const asset = assets.get(path);
      if (!asset || !(await serveAsset(req, res, asset)))
        res.writeHead(404).end();
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const origin = `http://127.0.0.1:${server.address().port}`;
  const originalFetch = globalThis.fetch;
  const fetches = t.mock.method(globalThis, "fetch", (asset, options) => {
    const url = new URL(asset, origin);
    assert.equal(url.origin, origin);
    return originalFetch(url, options);
  });
  assert.equal(await loadMapBoundaries("../CHE"), null);
  assert.deepEqual(requested, []);
  const signal = new AbortController().signal;
  assert.deepEqual(
    await loadMapBoundaries(" che ", { signal }),
    collection("CHE"),
  );
  assert.equal(fetches.mock.calls[0].arguments[1].signal, signal);
  assert.deepEqual(requested, [`${prefix}/CHE.json`]);
  assert.deepEqual(await loadMapBoundaries(), collection("world"));
  assert.equal(await loadMapBoundaries("ZZZ"), null);
  assert.deepEqual(requested, [
    `${prefix}/CHE.json`,
    `${prefix}/world.json`,
    `${prefix}/ZZZ.json`,
  ]);
  const beforeRedirect = requested.length;
  await assert.rejects(loadMapBoundaries("CAN"), TypeError);
  assert.deepEqual(requested.slice(beforeRedirect), [`${prefix}/CAN.json`]);
  const rawStatus = (path) =>
    new Promise((resolve, reject) => {
      request(
        { host: "127.0.0.1", port: server.address().port, path },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      )
        .on("error", reject)
        .end();
    });
  assert.equal(await rawStatus(`${prefix}/che.json`), 404);
  assert.equal(await rawStatus(`${prefix}%2FCHE.json`), 404);
  assert.equal(await rawStatus(`${prefix}/../v1/CHE.json`), 400);
});
