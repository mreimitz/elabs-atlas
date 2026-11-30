/**
 * DG-358 milestone 1: the drawing files Atlas ships or writes outside the hosted service take the
 * active pack's backup colours. The catalog's Illustration Primitives are repainted wherever they
 * are served (the dev server, a build that copies `public/`, the managed release's icons), and
 * the pack-aware command line (`scripts/illustration-author-pack.mjs`) hands the toolkit the
 * pack's palette. Each path is checked with a palette that is not the neutral one, and the
 * output without a palette is checked to be the source repainted in the active pack's palette
 * (DG-462). That the neutral pack's palette is the toolkit's own, so its output is the source byte
 * for byte, is pack/neutral/checks/drawing-palette.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import {
  drawingPalette,
  repaintDrawingFallbacks,
} from "../../src/themes/drawing-palette.mjs";
import {
  PALETTE_ROLES,
  THEMES,
} from "../../src/illustration/kit/file-palette.mjs";
import {
  atlasPack,
  primitivesMiddleware,
} from "../../server/organization-pack-plugin.mjs";
import { writeReleaseIcons } from "../build-managed.mjs";
import { main } from "../illustration-author.mjs";
import { packMain } from "../illustration-author-pack.mjs";
import { sampleInput } from "../../src/illustration/authoring/samples.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FOLDER = join(root, "public/icons/illustration-primitives");
const STEMS = readdirSync(FOLDER).filter((name) => name.endsWith(".svg"));
const source = (name) => readFileSync(join(FOLDER, name), "utf8");
/** A palette no shipped file carries: every role a colour of its own. */
const TEST = Object.freeze({
  ink: "#102030",
  "ink-faint": "#405060",
  paper: "#FAFAF0",
  wash: "#E0F0E0",
  shade: "#C0D0C0",
  accent: "#00A040",
  "accent-2": "#2060C0",
});
const FALLBACK = /var\(--([a-z0-9-]+),\s*(#[0-9A-Fa-f]{6})\)/g;
const fallbacks = (text) => [...text.matchAll(FALLBACK)];

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-drawing-shipped-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** Every backup colour of `text` is `palette`'s, and the rest equals the source. */
function assertPainted(text, name, palette) {
  const found = fallbacks(text);
  assert.ok(found.length > 0, `${name} carries backup colours`);
  for (const [, role, colour] of found)
    assert.equal(colour, palette[role], `${name} ${role}`);
  assert.equal(
    repaintDrawingFallbacks(text, THEMES.light),
    source(name),
    `${name}: only the backup colours changed`,
  );
}

test("the shipped primitives carry only the toolkit's backups, and the active pack's palette repaints exactly those", () => {
  assert.equal(STEMS.length, 8);
  // The active pack's palette: the toolkit's own under the neutral pack (a pack check proves it).
  const active = drawingPalette();
  assert.deepEqual(Object.keys(active), [...PALETTE_ROLES]);
  for (const name of STEMS) {
    for (const [, role, colour] of fallbacks(source(name))) {
      assert.ok(PALETTE_ROLES.includes(role), `${name}: role ${role}`);
      assert.equal(colour, THEMES.light[role], `${name} ${role}`);
    }
    assertPainted(repaintDrawingFallbacks(source(name), active), name, active);
  }
});

test("repainting sets every role's backup and refuses a palette that is not seven colours", () => {
  for (const name of STEMS)
    assertPainted(repaintDrawingFallbacks(source(name), TEST), name, TEST);
  const text = `<path fill="var(--ink-faint,#9CA1A5)" stroke="var(--accent-2, #006696)" data-x="var(--other, #123456)"/>`;
  assert.equal(
    repaintDrawingFallbacks(text, TEST),
    `<path fill="var(--ink-faint,#405060)" stroke="var(--accent-2, #2060C0)" data-x="var(--other, #123456)"/>`,
  );
  assert.throws(
    () => repaintDrawingFallbacks(text, { ...TEST, ink: "red" }),
    /ink/,
  );
  assert.throws(() => repaintDrawingFallbacks(text, null), /backup colour/);
});

/** A minimal request/response pair for one middleware call. */
function call(middleware, url, method = "GET") {
  return new Promise((resolve, reject) => {
    const headers = {};
    const response = {
      setHeader: (key, value) => (headers[key.toLowerCase()] = value),
      end: (body) => resolve({ handled: true, headers, body }),
    };
    middleware({ url, method }, response, (error) =>
      error ? reject(error) : resolve({ handled: false }),
    );
  });
}

test("the dev server answers a primitive drawing in the pack's colours", async () => {
  const middleware = primitivesMiddleware({
    publicDir: join(root, "public"),
    palette: async () => TEST,
  });
  for (const name of STEMS) {
    const answer = await call(
      middleware,
      `/icons/illustration-primitives/${name}?v=1`,
    );
    assert.equal(answer.handled, true, name);
    assert.equal(answer.headers["content-type"], "image/svg+xml");
    assertPainted(answer.body, name, TEST);
  }
  const head = await call(
    middleware,
    `/icons/illustration-primitives/${STEMS[0]}`,
    "HEAD",
  );
  assert.equal(head.body, undefined);
  for (const url of [
    "/icons/illustration-primitives/missing.svg",
    "/icons/illustration-primitives/../design/wash.svg",
    "/icons/illustration-primitives/%2e%2e/index.json",
    "/icons/design/data-lines.svg",
  ])
    assert.equal((await call(middleware, url)).handled, false, url);
  assert.equal(
    (
      await call(
        middleware,
        `/icons/illustration-primitives/${STEMS[0]}`,
        "POST",
      )
    ).handled,
    false,
  );
  // Without a palette it answers in the active pack's colours (the source itself under neutral).
  const packed = primitivesMiddleware({ publicDir: join(root, "public") });
  assert.equal(
    (await call(packed, `/icons/illustration-primitives/${STEMS[0]}`)).body,
    repaintDrawingFallbacks(source(STEMS[0]), drawingPalette()),
  );
});

test("a build that copies the public folder writes the primitives in the pack's colours", async (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "public/icons/illustration-primitives"), {
    recursive: true,
  });
  for (const name of STEMS)
    writeFileSync(
      join(dir, "public/icons/illustration-primitives", name),
      source(name),
    );
  writeFileSync(join(dir, "main.js"), "export const x = 1;\n");
  await build({
    root: dir,
    configFile: false,
    envFile: false,
    logLevel: "silent",
    publicDir: join(dir, "public"),
    plugins: [atlasPack({ palette: async () => TEST })],
    build: {
      outDir: join(dir, "dist"),
      emptyOutDir: true,
      rollupOptions: { input: join(dir, "main.js") },
    },
  });
  for (const name of STEMS)
    assertPainted(
      readFileSync(
        join(dir, "dist/icons/illustration-primitives", name),
        "utf8",
      ),
      name,
      TEST,
    );
});

test("the managed release's icons carry the primitives in the pack's colours, the rest unchanged", async (t) => {
  const dir = scratch(t);
  await writeReleaseIcons({ outDir: join(dir, "painted"), palette: TEST });
  for (const name of STEMS)
    assertPainted(
      readFileSync(
        join(dir, "painted/icons/illustration-primitives", name),
        "utf8",
      ),
      name,
      TEST,
    );
  assert.equal(
    readFileSync(join(dir, "painted/icons/design/data-lines.svg"), "utf8"),
    readFileSync(join(root, "public/icons/design/data-lines.svg"), "utf8"),
  );
  // Without a palette: the active pack's colours (the source itself under neutral).
  await writeReleaseIcons({ outDir: join(dir, "packed") });
  for (const name of STEMS)
    assert.equal(
      readFileSync(
        join(dir, "packed/icons/illustration-primitives", name),
        "utf8",
      ),
      repaintDrawingFallbacks(source(name), drawingPalette()),
    );
});

/** Runs a command line `run(argv)` into a new folder and returns its SVG text. */
function svgOf(t, run, argv) {
  const out = join(scratch(t), "out");
  const log = console.log;
  console.log = () => {};
  let code;
  try {
    code = run([...argv, "--out", out]);
  } finally {
    console.log = log;
  }
  assert.equal(code, 0);
  return readFileSync(join(out, "illustration.svg"), "utf8");
}

test("the pack-aware command line hands the toolkit the pack's palette for the input's profile", (t) => {
  const asked = [];
  const paletteFor = (profile) => (asked.push(profile), TEST);
  const svg = svgOf(t, (argv) => packMain(argv, { paletteFor }), [
    "--sample",
    "dashboard",
  ]);
  assert.deepEqual(asked, [sampleInput("dashboard").themeProfile]);
  const found = fallbacks(svg);
  assert.ok(found.length > 0);
  for (const [, role, colour] of found) assert.equal(colour, TEST[role], role);
  // An input file's profile reaches the palette source.
  const input = join(scratch(t), "input.json");
  writeFileSync(
    input,
    JSON.stringify({
      ...sampleInput("dashboard"),
      themeProfile: "atlas-brand/1",
    }),
  );
  svgOf(t, (argv) => packMain(argv, { paletteFor }), ["--input", input]);
  assert.equal(asked.at(-1), "atlas-brand/1");
  // An explicit palette wins and the pack is not asked.
  const file = join(scratch(t), "palette.json");
  writeFileSync(file, JSON.stringify(THEMES.light));
  const before = asked.length;
  svgOf(t, (argv) => packMain(argv, { paletteFor }), [
    "--sample",
    "dashboard",
    "--palette",
    file,
  ]);
  assert.equal(asked.length, before);
  // Without a palette the entry builds what the toolkit builds with the active pack's palette
  // as a file (the toolkit's own defaults under the neutral pack).
  const activeFile = join(scratch(t), "active.json");
  writeFileSync(
    activeFile,
    JSON.stringify(
      drawingPalette({ profile: sampleInput("storage").themeProfile }),
    ),
  );
  assert.equal(
    svgOf(t, (argv) => packMain(argv), ["--sample", "storage"]),
    svgOf(t, main, ["--sample", "storage", "--palette", activeFile]),
  );
});
