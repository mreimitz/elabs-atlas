import { catalogEntryNames } from "./catalog-hierarchy.mjs";
/** Catalog-derived components, publication, and explicitly selected reference replacements. */
import { parseDocument, stringify } from "yaml";
import * as workspace from "./workspace-fs.mjs";
import { readAll } from "./catalog-fs.mjs";
import {
  componentMetadata,
  digest,
  referenceText,
  releaseOf,
  releasePath,
} from "./component-lifecycle.mjs";
const fail = (message, status = 400) =>
  new workspace.WorkspaceError(status, message);
const isComponent = (path) =>
  typeof path === "string" &&
  path.startsWith("components/") &&
  /\.ya?ml$/i.test(path) &&
  !path.split("/").some((p) => p.startsWith(".") || p === "_trash");
async function componentFile(path) {
  if (!isComponent(path)) throw fail("Choose a component under components/.");
  return workspace.read(path);
}
async function catalogEntry(ref, surface) {
  if (typeof ref !== "string" || !ref.startsWith("catalog/"))
    throw fail("A full catalog reference is required.");
  const entries = (await readAll(surface.ICON_NAMES)).entries;
  const name = ref.slice(8);
  const entry = entries.find(
    (e) => e.vendor !== "lucide" && catalogEntryNames(e).includes(name),
  );
  if (!entry) throw fail(`Catalog entry not found: ${ref}`);
  return { entry, entries };
}
export async function readReference(path) {
  const file = await workspace.read(path);
  if (!isComponent(path)) return { text: file.text, mtime: file.mtime };
  const { abs } = await workspace.safe(path);
  const release = await releaseOf(abs);
  return {
    text: referenceText(
      release?.text ?? file.text,
      release ? "published" : "draft",
    ),
    mtime: release?.publishedAt ?? file.mtime,
  };
}
export async function status(path) {
  const file = await componentFile(path),
    { abs } = await workspace.safe(path),
    release = await releaseOf(abs);
  return {
    path: await workspace.canonicalRel(path),
    ...componentMetadata(file.text, release),
    revision: digest(file.text),
    publishedAt: release?.publishedAt ?? null,
  };
}
export async function decorateTree(tree) {
  return {
    ...tree,
    files: await Promise.all(
      tree.files.map(async (file) =>
        file.kind === "component"
          ? { ...file, ...(await status(file.path)) }
          : file,
      ),
    ),
  };
}
export async function create({ catalogRef, path }, surface) {
  if (!isComponent(path))
    throw fail("Save the new component as a YAML file under components/.");
  // Owner round 3: "New component" from the New menu starts blank, without a catalog match.
  const entry = catalogRef
    ? (await catalogEntry(catalogRef, surface)).entry
    : null;
  const text = stringify({
    diagram: "1",
    title: entry ? entry.label : "Untitled component",
    component: entry
      ? {
          icon: entry.icon,
          catalog: `catalog/${entry.name}`,
          description: entry.description ?? "",
        }
      : { description: "" },
    nodes: [],
  });
  await workspace.write(path, text, { exclusive: true });
  return status(path);
}
export async function link({ path, catalogRef, revision }, surface) {
  const file = await componentFile(path);
  if (digest(file.text) !== revision)
    throw fail("The component changed. Reload its catalog match.", 409);
  const { entry } = await catalogEntry(catalogRef, surface);
  const doc = parseDocument(file.text);
  if (doc.errors.length)
    throw fail("Fix the YAML before linking this component.");
  doc.setIn(["component", "catalog"], `catalog/${entry.name}`);
  if (!doc.getIn(["component", "icon"]))
    doc.setIn(["component", "icon"], entry.icon);
  await workspace.write(path, doc.toString({ lineWidth: 0 }), {
    base: file.mtime,
  });
  return status(path);
}
export async function matches(surface) {
  const { entries } = await readAll(surface.ICON_NAMES),
    tree = await workspace.list();
  const normalized = (s) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return Promise.all(
    tree.files
      .filter((f) => f.kind === "component")
      .map(async (f) => {
        const file = await componentFile(f.path),
          doc = parseDocument(file.text),
          meta = await status(f.path);
        const icon = doc.getIn(["component", "icon"]),
          title = normalized(f.title ?? "");
        const suggestions = entries
          .filter((e) => e.vendor !== "lucide")
          .map((e) => ({
            name: `catalog/${e.name}`,
            label: e.label,
            score:
              (normalized(e.label) === title ? 100 : 0) +
              (e.icon === icon ? 30 : 0),
          }))
          .filter((e) => e.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 5);
        return { ...meta, title: f.title ?? f.path, suggestions };
      }),
  );
}
async function canonicalPath(path) {
  return workspace.canonicalRel(path);
}
async function validate(text, path, surface, entries) {
  const identity = await canonicalPath(path);
  const checked = await surface.checkDiagramResolved(
    text,
    async (p) => {
      try {
        return (await canonicalPath(p)) === identity
          ? { text, mtime: 1 }
          : await readReference(p);
      } catch (error) {
        return { error: error.message };
      }
    },
    entries,
  );
  if (!checked.ok)
    throw fail(
      checked.issues
        .filter((i) => i.severity === "error")
        .map((i) => i.message)
        .join("\n"),
    );
  return checked;
}
let publishing = Promise.resolve();
export function publish(input, surface) {
  const run = publishing.then(() => publishOne(input, surface));
  publishing = run.catch(() => {});
  return run;
}
async function publishOne({ path, revision }, surface) {
  const file = await componentFile(path),
    meta = await status(path);
  if (digest(file.text) !== revision)
    throw fail("The component changed. Save and review it again.", 409);
  path = meta.path;
  const { entry, entries } = await catalogEntry(meta.catalogRef, surface);
  const checked = await validate(file.text, path, surface, entries);
  if (!checked.ast?.nodes.length)
    throw fail("Add diagram content before publishing.");
  // A published component must never acquire unfinished dependency edits.
  const seen = new Set([path]);
  async function dependencies(text) {
    const ast = surface.checkDiagram(text, entries).ast;
    for (const dependency of ast ? surface.diagramRefsOf(ast) : []) {
      if (seen.has(dependency)) continue;
      seen.add(dependency);
      if (!isComponent(dependency))
        throw fail(
          `Reusable releases must depend on components: ${dependency}`,
        );
      const info = await status(dependency);
      if (!info.hasPublished)
        throw fail(`Publish the draft dependency first: ${dependency}`);
      await dependencies((await readReference(dependency)).text);
    }
  }
  await dependencies(file.text);
  if (digest((await componentFile(path)).text) !== revision)
    throw fail("The component changed during publication. Try again.", 409);
  const { abs } = await workspace.safe(path);
  // Read through safe() for the sidecar as well (refuse symlinks outside the workspace).
  const sibling = releasePath(abs);
  await workspace.safe(
    path.slice(0, path.lastIndexOf("/") + 1) + sibling.split(/[\\/]/).pop(),
  );
  await workspace.atomicWrite(
    sibling,
    JSON.stringify(
      {
        version: 1,
        text: file.text,
        digest: revision,
        source: `catalog/${entry.name}`,
        publishedAt: Math.max(Date.now(), (meta.publishedAt ?? 0) + 1),
      },
      null,
      2,
    ) + "\n",
  );
  return status(path);
}
/**
 * DG-93 D4b / DG-110: the catalog occurrences of one file, from the implementation hosted mode
 * shares (`src/spec/compose/component-occurrences.ts`, exposed on the server surface).
 */
function occurrences(text, names, surface, wsRef, entries) {
  try {
    return surface.componentOccurrences(text, names, wsRef, (t) =>
      surface.checkDiagram(t, entries),
    );
  } catch (error) {
    if (error?.name === "OccurrenceError") throw fail(error.message);
    throw error;
  }
}
export async function replacements(path, surface) {
  const meta = await status(path);
  path = meta.path;
  if (!meta.hasPublished)
    throw fail("Publish the component before reviewing replacements.");
  const { abs } = await workspace.safe(path),
    release = await releaseOf(abs);
  const { entry, entries } = await catalogEntry(release.source, surface);
  const names = new Set([
    `catalog/${entry.name}`,
    `catalog/${entry.legacyName ?? entry.name}`,
  ]);
  // Exclude the new component and its dependency closure; never offer a cycle.
  const excluded = new Set([path]);
  async function visitRefs(text) {
    const ast = surface.checkDiagram(text, entries).ast;
    for (const p of ast ? surface.diagramRefsOf(ast) : []) {
      const canonical = await canonicalPath(p);
      if (!excluded.has(canonical)) {
        excluded.add(canonical);
        await visitRefs((await readReference(canonical)).text);
      }
    }
  }
  await visitRefs(release.text);
  const files = [],
    problems = [];
  for (const file of (await workspace.list()).files) {
    if (excluded.has(file.path)) continue;
    // DG-91: starters/ is the Create dialog's and MCP's template data, not workspace diagrams.
    if (file.path === "starters" || file.path.startsWith("starters/")) continue;
    try {
      const read = await workspace.read(file.path),
        found = occurrences(
          read.text,
          names,
          surface,
          `ws/${path.replace(/\.ya?ml$/i, "")}`,
          entries,
        );
      if (found.length)
        files.push({
          path: file.path,
          title: file.title ?? file.path,
          revision: digest(read.text),
          kind: file.kind,
          occurrences: found.map((o) => ({ ...o, key: `${o.id}:${o.start}` })),
        });
    } catch (error) {
      problems.push({ path: file.path, error: error.message });
    }
  }
  return {
    component: path,
    source: release.source,
    publishedAt: release.publishedAt,
    files,
    problems,
  };
}
export async function replace({ path, publishedAt, files }, surface) {
  if (
    !Array.isArray(files) ||
    files.length > 500 ||
    files.some(
      (f) =>
        !f ||
        typeof f.path !== "string" ||
        typeof f.revision !== "string" ||
        !Array.isArray(f.keys) ||
        f.keys.some((k) => typeof k !== "string"),
    )
  )
    throw fail("Choose up to 500 files.");
  const review = await replacements(path, surface);
  path = review.component;
  if (review.publishedAt !== publishedAt)
    throw fail(
      "The component was republished. Review replacements again.",
      409,
    );
  const entries = (await readAll(surface.ICON_NAMES)).entries;
  if (new Set(files.map((f) => f?.path)).size !== files.length)
    throw fail("Select each file only once.");
  const prepared = [];
  for (const selected of files) {
    const match = review.files.find((f) => f.path === selected.path);
    if (
      !match ||
      match.revision !== selected.revision ||
      !Array.isArray(selected.keys)
    )
      throw fail(
        `The file changed or is no longer eligible: ${selected.path}`,
        409,
      );
    const chosen = match.occurrences.filter((o) =>
      selected.keys.includes(o.key),
    );
    if (
      chosen.length !== new Set(selected.keys).size ||
      chosen.some((o) => o.blocked)
    )
      throw fail(
        "An occurrence is unavailable. Review the selection again.",
        409,
      );
    if (!chosen.length) continue;
    const original = await workspace.read(match.path);
    if (digest(original.text) !== match.revision)
      throw fail(`The file changed: ${match.path}`, 409);
    let text = original.text;
    const ref = `ws/${path.replace(/\.ya?ml$/i, "")}`;
    for (const o of chosen.sort((a, b) => b.start - a.start))
      text = text.slice(0, o.start) + JSON.stringify(ref) + text.slice(o.end);
    await validate(text, match.path, surface, entries);
    prepared.push({
      path: match.path,
      text,
      base: original.mtime,
      count: chosen.length,
    });
  }
  // Validation completes before any write. Per-file conflicts retain successful files and report failures.
  const written = [],
    failed = [];
  for (const item of prepared) {
    try {
      await workspace.write(item.path, item.text, { base: item.base });
      written.push({ path: item.path, count: item.count });
    } catch (error) {
      failed.push({ path: item.path, error: error.message });
    }
  }
  return { written, failed };
}
