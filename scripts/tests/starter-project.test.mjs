/**
 * DG-263: the Atlas project the starter content seeds. The image stages it (with the generated
 * releases document and the logo) where the seed reads it; its file keeps to the project key
 * table; its about text is PRODUCT.md's own; a gallery is read from staged pictures alone.
 */
import { loadDeploySettings } from "../../server/pack-deploy.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { packDesignLogo } from "../../server/organization-pack-decorations.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
import {
  STARTER_PROJECTS,
  stageStarterContent,
  starterContentFiles,
  starterDesignContent,
  starterProductFiles,
  starterProjectFiles,
} from "../build-managed.mjs";
import {
  readStarterContent,
  readStarterDesigns,
  seedOrder,
} from "../../server/managed/starter-seed.mjs";
import {
  pictureTitle,
  readStarterProjects,
} from "../../server/managed/starter-project.mjs";
import { STARTER_GROUP_SLOTS } from "../../server/managed/folder-services.mjs";
import { PROFILE_KINDS } from "../../server/managed/profile-kinds.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const source = join(repoRoot, "src/settings/atlas-project");
// The project's logo is the active pack's light logo piece (DG-348), none when the pack names
// none; it is staged as `logo.<extension>`.
const LOGO =
  packDesignLogo(loadOrganizationPack({ root: repoRoot }), "light")?.file ??
  null;
const LOGO_NAME = LOGO ? `logo${extname(LOGO)}` : null;
const LOGO_TYPES = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

async function staged(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-projects-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, "starter-content");
  return {
    out,
    paths: await stageStarterContent({ from: repoRoot, outDir: out }),
  };
}

test("DG-263: the image stages the starter YAML and the Atlas project, and the seed reads every staged file", async (t) => {
  const { out, paths } = await staged(t);
  assert.deepEqual(
    paths,
    [
      ...(await starterContentFiles(repoRoot)).map((f) =>
        f.slice("workspace/".length),
      ),
      ...(await starterProjectFiles(repoRoot)),
      ...(await starterProductFiles()),
      // DG-323: the shipped designs, read by their own reader (below).
      ...(await starterDesignContent(repoRoot)).keys(),
    ].sort(),
  );
  assert.deepEqual(await starterProjectFiles(repoRoot), [
    "projects/atlas/about.md",
    ...(LOGO ? [`projects/atlas/${LOGO_NAME}`] : []),
    "projects/atlas/project.yaml",
    "projects/atlas/releases.md",
  ]);
  const files = await readStarterContent(out);
  const projects = files.filter((f) => f.group === "projects");
  assert.deepEqual(
    projects.map((f) => [f.path, f.kind, f.title]),
    [["projects/atlas/project.yaml", "project", "Atlas"]],
  );
  // Every other staged file is a starter item of its own; the project's four are its parts,
  // a starter product's icon and catalog entry text (DG-259) are its parts.
  assert.deepEqual(
    files
      .filter((f) => f.group !== "projects")
      .map((f) => f.path)
      .sort(),
    paths.filter(
      (p) =>
        !p.startsWith("projects/") &&
        !p.startsWith("designs/") &&
        !p.endsWith("/icon.svg") &&
        !p.endsWith("/entry.yaml") &&
        !p.endsWith("/group.yaml"),
    ),
  );
  // DG-323: every staged design is read by readStarterDesigns, defaults.yaml as its defaults.
  const designs = await readStarterDesigns(out);
  assert.deepEqual(
    [...designs.files.map((f) => f.path), "designs/defaults.yaml"].sort(),
    paths.filter((p) => p.startsWith("designs/")),
  );
  // The starter projects come after every example, the starter products (DG-259) last.
  const order = seedOrder(files).map((f) => f.path);
  assert.equal(
    order.findLastIndex((p) => !p.startsWith("products/")),
    order.indexOf("projects/atlas/project.yaml"),
  );
  assert.equal(STARTER_GROUP_SLOTS.projects, "public-projects");

  const [atlas] = projects;
  // The project file and the about text are the active pack's own (its starters folder,
  // `projects/atlas/`) when it has them, else the base files.
  const packProject = join(
    loadOrganizationPack({ root: repoRoot }).files["starters.folder"] ?? source,
    "projects/atlas",
  );
  const projectSource = (name) =>
    readFile(
      existsSync(join(packProject, name))
        ? join(packProject, name)
        : join(source, name),
      "utf8",
    );
  assert.equal(atlas.yaml, await projectSource("project.yaml"));
  assert.equal(atlas.project.about, await projectSource("about.md"));
  const [{ RELEASE_NOTES }, { releaseNotesDocument }] = await Promise.all(
    ["release-notes.ts", "release-notes-document.ts"].map(
      async (name) =>
        (
          await runnerImport(join(repoRoot, "src/settings", name), {
            root: repoRoot,
            configFile: false,
            logLevel: "error",
          })
        ).module,
    ),
  );
  assert.equal(
    atlas.project.releases,
    releaseNotesDocument(RELEASE_NOTES, STARTER_PROJECTS[0].releasesTitle),
  );
  assert.ok(atlas.project.releases.startsWith("---\nkind: release-notes\n"));
  if (LOGO) {
    assert.deepEqual(
      {
        fileName: atlas.project.logo.fileName,
        type: atlas.project.logo.declaredType,
      },
      { fileName: LOGO_NAME, type: LOGO_TYPES[extname(LOGO)] },
    );
    assert.deepEqual(
      await readFile(atlas.project.logo.path),
      await readFile(LOGO),
    );
  } else assert.equal(atlas.project.logo, null);
  assert.deepEqual(atlas.project.gallery, []);
});

test("DG-263: the Atlas project file keeps to the project key table and makes no claim beyond the repository", async () => {
  const raw = parse(await readFile(join(source, "project.yaml"), "utf8"));
  const rule = Object.fromEntries(
    PROFILE_KINDS.project.keys.map((k) => [k.key, k]),
  );
  assert.deepEqual(Object.keys(raw).sort(), [
    "links",
    "name",
    "slug",
    "stage",
    "summary",
    "tags",
    "type",
  ]);
  assert.equal(raw.name, "Atlas");
  assert.equal(raw.slug, "atlas");
  assert.ok(rule.type.values.includes(raw.type));
  assert.ok(rule.stage.values.includes(raw.stage));
  assert.ok(raw.summary.length <= rule.summary.max);
  const tagPattern = new RegExp(rule.tags.item.pattern);
  assert.ok(raw.tags.every((tag) => tagPattern.test(tag)));
  const linkKinds = rule.links.item.keys.find((k) => k.key === "kind").values;
  for (const link of raw.links) {
    assert.equal(new URL(link.url).protocol, "https:");
    assert.ok(linkKinds.includes(link.kind));
  }
  // The summary is README's first sentences; the about text PRODUCT.md's product outcome;
  // each link a URL the repository already names.
  const readme = (await readFile(join(repoRoot, "README.md"), "utf8")).replace(
    /\s+/g,
    " ",
  );
  assert.ok(readme.includes(raw.summary), "summary from README.md");
  const about = (await readFile(join(source, "about.md"), "utf8"))
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .trim();
  assert.ok(
    (await readFile(join(repoRoot, "PRODUCT.md"), "utf8")).includes(about),
    "about text from PRODUCT.md",
  );
  // The release command no longer names the organization's repository and host: they are
  // the deploy settings (deploy/azure/settings.json, server/pack-deploy.mjs).
  const settings = loadDeploySettings();
  const packNamed = [
    `https://github.com/${settings.repository.slug}`,
    `https://${settings.azure.host}`,
  ].join("\n");
  const named = [
    packNamed,
    await readFile(join(repoRoot, ".claude/commands/release.md"), "utf8"),
    await readFile(join(repoRoot, "docs/deploy-to-azure.md"), "utf8"),
    await readFile(join(repoRoot, "docs/local-operations.md"), "utf8"),
  ].join("\n");
  for (const link of raw.links)
    assert.ok(
      named.includes(link.url),
      `${link.url} is named in the repository`,
    );
});

test("DG-263: a staged gallery is read with no code change; no pictures means no gallery", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-gallery-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const write = async (path, text) => {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  await write("projects/demo/project.yaml", "name: Demo\nslug: demo\n");
  await write("projects/demo/logo.png", "png");
  await write("projects/demo/gallery/board-view.png", "png");
  await write("projects/demo/gallery/a_story.webp", "webp");
  await write("projects/demo/gallery/notes.txt", "text");
  await write("projects/demo/gallery/.hidden.png", "png");
  await write("projects/bare/project.yaml", "name: Bare\nslug: bare\n");
  await write("projects/no-file/about.md", "# Not a project\n");
  await write("projects/.hidden/project.yaml", "name: Hidden\n");
  const projects = await readStarterProjects(dir);
  assert.deepEqual(
    projects.map((p) => p.path),
    ["projects/bare/project.yaml", "projects/demo/project.yaml"],
  );
  const [bare, demo] = projects;
  assert.deepEqual(
    demo.project.gallery.map((g) => [g.fileName, g.declaredType]),
    [
      ["a_story.webp", "image/webp"],
      ["board-view.png", "image/png"],
    ],
  );
  assert.equal(demo.project.logo.declaredType, "image/png");
  assert.deepEqual(
    [
      bare.project.logo,
      bare.project.about,
      bare.project.releases,
      bare.project.gallery,
    ],
    [null, null, null, []],
  );
  assert.equal(pictureTitle("board-view.png"), "Board view");
  assert.equal(pictureTitle("a_story.webp"), "A story");
});
