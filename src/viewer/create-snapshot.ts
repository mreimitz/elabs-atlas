import { parseDocument, stringify } from "yaml";
import {
  parseArchYaml,
  normalizeArch,
  type ArchDiagram,
} from "../spec/dialect";
import {
  catalogNameOf,
  catalogRefsOf,
  diagramRefsOf,
  refFileOf,
  subprocessFileOf,
} from "../spec/dialect/ids";
import { asksExpansion } from "../spec/compose/expand-process"; // DG-94 P4d
import { catalogLookupOf } from "../spec/dialect/catalog-refs";
import { isWorkspaceDocs } from "../spec/dialect/docs-link"; // DG-147
import { checkText } from "../spec/check-text";
import { marketectureChildren } from "../spec/dialect/validate-marketecture"; // DG-93
import {
  buildComponentTable,
  MAX_COMPONENT_DEPTH,
  type ComponentFile,
  type ComponentFiles,
} from "../spec/compose/resolver";
import { joinPath } from "../spec/dialect/source-map"; // DG-94 P4d
import type { CatalogEntry } from "../catalog/catalog-entry";
import {
  MAX_DOCUMENTS,
  MAX_SNAPSHOT_BYTES,
  publicCatalogEntry,
  sanitizePublishedText,
  validateSnapshot,
  validateSnapshotContent,
  type EmbeddedIcon,
  type PublishedViewState,
  type ViewerSnapshot,
} from "./manifest";
import { publishedStyle } from "./published-style";
import {
  contentThemeKey,
  effectiveThemeOf,
  isEffectiveTheme,
  resolveContentTheme,
  type ContentThemeDocument,
  type ContentThemeInput,
  type ResolvedContentTheme,
} from "../themes/content-root.mjs";
// DG-549 part 2: the theme's own font files, embedded.
import { typefaceHashes } from "../spec/theme-typefaces.mjs";
import { themeFontFormat } from "../spec/theme-font-rules.mjs";
import {
  withUsableTypefaces,
  type EffectiveTheme,
} from "../spec/theme-resolution.mjs";
import type { WorkspaceStyleConfig } from "../style/types";
interface SnapshotInput {
  text: string;
  theme: string;
  workspaceStyles?: WorkspaceStyleConfig;
  /**
   * DG-324: the theme this diagram is published under. A theme other than the corporate default is
   * embedded as resolved values, so the file stays self-contained; the default embeds nothing,
   * the viewer's own stylesheet carries it.
   */
  contentTheme?: ContentThemeInput | null;
  /**
   * DG-549 part 2: a stored font file of the theme (`sha256:<hash>`), its media type and bytes;
   * null when the tenant does not hold it (the theme then draws that role in the base font, as
   * the canvas does). Without it a theme naming font files cannot be published.
   */
  loadThemeFont?(
    file: string,
  ): Promise<{ mediaType: string; bytes: Uint8Array } | null>;
  /** What the canvas showed beyond the text (direction choice, folds, note sizes). */
  view?: PublishedViewState;
  /** DG-234: the technical lens's detail level shown; `faithful` (or absent) is not stored. */
  detail?: "faithful" | "balanced" | "simplified";
  catalog: readonly CatalogEntry[];
  iconNames: ReadonlySet<string>;
  loadDocument(path: string): Promise<string>;
  loadIcon(name: string): Promise<EmbeddedIcon>;
}
/**
 * DG-93 D2b1: every marketecture region and tile with what it names (`ref`, `icon`, member
 * icons), so its catalog entries and icons are embedded like a node's.
 */
function marketectureEntries(
  ast: ArchDiagram,
): { ref?: string; icon?: string }[] {
  if (!ast.marketecture) return [];
  const out: { ref?: string; icon?: string }[] = [];
  for (const { child } of marketectureChildren(ast.marketecture.regions)) {
    if (child.item === "region") out.push({ ref: child.ref, icon: child.icon });
    if (child.item === "tile") {
      out.push({ ref: child.ref, icon: child.icon });
      for (const member of child.members ?? [])
        if (member.icon) out.push({ icon: member.icon });
    }
  }
  return out;
}
function read(text: string): ArchDiagram {
  const parsed = parseArchYaml(text);
  const result = normalizeArch(parsed.raw, parsed.sourceMap);
  const error = [...parsed.issues, ...result.issues].find(
    (issue) => issue.severity === "error",
  );
  if (error || !result.ast)
    throw new Error(
      `Cannot publish this diagram: ${error?.message ?? "Not a diagram."}`,
    );
  return result.ast;
}
/** DG-94 P4d: `text` read as an AST, or null; never throws (recursive aliases included). */
function safeAst(text: string): ArchDiagram | null {
  try {
    const parsed = parseArchYaml(text);
    return normalizeArch(parsed.raw, parsed.sourceMap).ast;
  } catch {
    return null;
  }
}

/**
 * DG-115: the publish refusal for references that cannot be embedded: each document, why, and the
 * diagram that links to it, then what the author does about it.
 */
function refusalOf(failures: Map<string, { reason: string; from: string }>) {
  const sentences = [...failures].map(([path, { reason, from }]) => {
    const why = /[.!?]$/.test(reason.trim())
      ? reason.trim()
      : `${reason.trim()}.`;
    return `Cannot embed referenced diagram "${path}": ${why} It is linked from ${from}.`;
  });
  return `${sentences.join(" ")} Fix or remove ${failures.size > 1 ? "each link" : "the link"} and publish again.`;
}

const FONT_FILE_SIZE_REFUSAL =
  "The theme's font files exceed the publish size limit. Name fewer font files in the theme, or smaller ones, and publish again.";

/** Base64 of `bytes`, in slices so a large font does not overflow the argument list. */
function base64Of(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/**
 * DG-549 part 2: the content theme a snapshot embeds and its font files. Every file the theme's
 * typefaces name is read and embedded whole; a file the tenant does not hold leaves its family
 * out, so that role draws in the base font, as on the canvas (only an effective theme or a theme
 * document can be resolved again that way; resolved values naming a missing file refuse). Past the
 * publish size limit the whole publish is refused, never published without its fonts.
 */
async function embeddedTheme(
  input: SnapshotInput,
  sizeSoFar: number,
): Promise<{
  contentTheme: ResolvedContentTheme | null;
  fonts: Record<string, string> | null;
}> {
  if (!contentThemeKey(input.contentTheme))
    return { contentTheme: null, fonts: null };
  const resolved = resolveContentTheme(input.contentTheme);
  const hashes = typefaceHashes(resolved.typefaces);
  if (!hashes.length) return { contentTheme: resolved, fonts: null };
  if (!input.loadThemeFont)
    throw new Error(
      "Cannot publish this diagram: its theme's font files cannot be read here.",
    );
  const fonts: Record<string, string> = {};
  let size = sizeSoFar;
  for (const hash of hashes) {
    const font = await input.loadThemeFont(`sha256:${hash}`);
    if (!font) continue;
    const format = themeFontFormat(font.mediaType);
    if (!format)
      throw new Error(
        "Cannot publish this diagram: a font file of its theme is not a font.",
      );
    const url = `data:${font.mediaType};base64,${base64Of(font.bytes)}`;
    size += url.length;
    if (size > MAX_SNAPSHOT_BYTES) throw new Error(FONT_FILE_SIZE_REFUSAL);
    fonts[hash] = url;
  }
  const held = Object.keys(fonts);
  if (held.length === hashes.length) return { contentTheme: resolved, fonts };
  const theme = input.contentTheme;
  const effective = isEffectiveTheme(theme)
    ? theme
    : theme && "theme" in theme && typeof theme.theme === "string"
      ? effectiveThemeOf(theme as ContentThemeDocument)
      : null;
  if (!effective)
    throw new Error(
      "Cannot publish this diagram: a font file of its theme is not held.",
    );
  const kept = resolveContentTheme(
    withUsableTypefaces(effective, new Set(held)) as EffectiveTheme,
  );
  const named = new Set(typefaceHashes(kept.typefaces));
  const keptFonts = Object.fromEntries(
    Object.entries(fonts).filter(([hash]) => named.has(hash)),
  );
  return {
    contentTheme: kept,
    fonts: Object.keys(keptFonts).length ? keptFonts : null,
  };
}

/** Resolve only reachable public content. No raw source/catalog is retained in the snapshot. */
export async function createViewerSnapshot(
  input: SnapshotInput,
): Promise<ViewerSnapshot> {
  const sourceLookup = catalogLookupOf(input.catalog);
  // DG-94 P4d: each document is read once and only when needed: an expansion target (to judge
  // the expansion as the canvas does) or a document the snapshot embeds. A loader error with
  // `status: 404` reads as not found, as the editor's loader reads it. At most MAX_DOCUMENTS.
  const loaded = new Map<string, ComponentFile>();
  const parsed = new Map<string, ArchDiagram | null>();
  // DG-115 (owner 2026-10-27): a reference that cannot be embedded refuses the publish, and the
  // refusal names every such document and the diagram that links to it. Keyed by target path.
  const failures = new Map<string, { reason: string; from: string }>();
  const fail = (path: string, reason: string, from: string) => {
    if (!failures.has(path)) failures.set(path, { reason, from });
  };
  const fetchFile = async (path: string): Promise<ComponentFile> => {
    if (loaded.has(path)) return loaded.get(path)!;
    if (loaded.size >= MAX_DOCUMENTS - 1)
      throw new Error("The diagram exceeds the embedded reference limit.");
    let file: ComponentFile;
    try {
      file = { text: await input.loadDocument(path), mtime: 1 };
    } catch (error) {
      file =
        (error as { status?: unknown } | null)?.status === 404
          ? null
          : { error: error instanceof Error ? error.message : String(error) };
    }
    loaded.set(path, file);
    return file;
  };
  /** The expansion targets `ast` reaches (expand targets of expand targets), loaded. */
  const loadExpansions = async (ast: ArchDiagram) => {
    let level = [ast];
    for (let depth = 0; depth <= MAX_COMPONENT_DEPTH && level.length; depth++) {
      const targets = [
        ...new Set(
          level.flatMap((doc) =>
            (doc.process?.steps ?? [])
              .filter(asksExpansion)
              .map((step) => subprocessFileOf(step)!),
          ),
        ),
      ].filter((path) => !parsed.has(path));
      for (const path of targets) parsed.set(path, null);
      const files = await Promise.all(targets.map(fetchFile));
      level = [];
      files.forEach((file, index) => {
        const child = file && "text" in file ? safeAst(file.text) : null;
        parsed.set(targets[index]!, child);
        if (child?.process) level.push(child);
      });
    }
  };
  /**
   * The subprocess steps (`steps[i]`) of `text` whose inline expansion the canvas draws, from the
   * canvas's own compile of it (its reference table and expanded marks). A published file keeps
   * the `ref` and `expand: true` of exactly these, whichever way the document is embedded, and
   * drops every other (a target the canvas cannot expand stays collapsed, as drawn). Only the
   * root refuses: a step whose target the canvas reports (`ref-missing` and the rest, on the
   * step's `ref`) stops the publish in the canvas's own words. A document with no step that asks
   * to expand is not compiled.
   */
  const expansionsOf = async (
    text: string,
    root: boolean,
  ): Promise<(path: string) => boolean> => {
    const ast = safeAst(text);
    const asking = (ast?.process?.steps ?? []).filter(asksExpansion);
    if (!ast || !asking.length) return () => false;
    await loadExpansions(ast);
    let checked: ReturnType<typeof checkText>;
    try {
      checked = checkText(text, input.iconNames, {
        catalog: sourceLookup,
        files: loaded,
      });
    } catch {
      return () => false; // unreadable YAML: the sanitizer reports it
    }
    if (root)
      for (const step of asking) {
        const found = checked.issues.find(
          (issue) =>
            issue.code.startsWith("ref-") &&
            issue.path === joinPath(step.path, "ref"),
        );
        if (found) fail(subprocessFileOf(step)!, found.message, "this diagram");
      }
    const expanded = new Set<string>();
    checked.spec?.nodes.forEach((node, index) => {
      const path = checked.origin[`nodes[${index}]`];
      // DG-116: a subprocess naming another kind expands in a frame.
      const drawn =
        node.data?.expanded === true || node.data?.frame !== undefined;
      if (drawn && path !== undefined) expanded.add(path);
    });
    return (path) => expanded.has(path);
  };
  const root = sanitizePublishedText(
    input.text,
    sourceLookup,
    await expansionsOf(input.text, true),
    input.view,
  );
  const rootAst = read(root);
  const texts = new Map<string, string>();
  const asts = new Map<string, ArchDiagram>();
  const pending = diagramRefsOf(rootAst).map((path) => ({
    path,
    from: "this diagram",
  }));
  let sourceSize = root.length;
  while (pending.length) {
    const { path, from } = pending.shift()!;
    if (texts.has(path) || failures.has(path)) continue;
    if (texts.size >= MAX_DOCUMENTS - 1)
      throw new Error("The diagram exceeds the embedded reference limit.");
    const file = await fetchFile(path);
    if (!file || "error" in file) {
      fail(path, file ? file.error : "it does not exist.", from);
      continue;
    }
    const raw = file.text;
    const expandsInline = await expansionsOf(raw, false);
    let text: string;
    try {
      text = sanitizePublishedText(raw, sourceLookup, expandsInline);
    } catch (error) {
      fail(path, error instanceof Error ? error.message : String(error), from);
      continue;
    }
    sourceSize += text.length;
    if (sourceSize > MAX_SNAPSHOT_BYTES)
      throw new Error("The referenced diagrams exceed the publish size limit.");
    const ast = read(text);
    texts.set(path, text);
    asts.set(path, ast);
    pending.push(
      ...diagramRefsOf(ast)
        .filter((next) => !texts.has(next))
        .map((next) => ({ path: next, from: `"${path}"` })),
    );
  }
  if (failures.size) throw new Error(refusalOf(failures));
  const allAsts = [rootAst, ...asts.values()];
  // DG-93 D2b1: a ref may name an entry by its legacy name (the folder-less name some
  // vendor capability parts keep, `catalog/<vendor>-capabilities/mcp`), as the
  // editor's lookup does (`catalogLookupOf`).
  const sourceCatalog = catalogLookupOf(input.catalog);
  const included = new Map<string, CatalogEntry>();
  const include = (name: string) => {
    const entry = sourceCatalog.get(name) as CatalogEntry | undefined;
    if (!entry || included.has(entry.name)) return;
    included.set(entry.name, publicCatalogEntry(entry));
    if (entry.part) include(entry.icon);
  };
  for (const ast of allAsts)
    // DG-92: a sequence participant names its catalog entry and icon the same way; DG-93: so
    // does every marketecture region and tile.
    for (const node of [
      ...ast.nodes,
      ...(ast.sequence?.participants ?? []),
      ...marketectureEntries(ast),
      // DG-94: a process lane (a persona) and step name theirs the same way.
      ...(ast.process?.lanes ?? []),
      ...(ast.process?.steps ?? []),
      // DG-96 T3: a tree node too.
      ...(ast.tree?.nodes ?? []),
      // DG-174: an illustration element too.
      ...(ast.illustration?.elements ?? []),
    ]) {
      const name = node.ref ? catalogNameOf(node.ref) : undefined;
      if (name) include(name);
      if (node.icon) include(node.icon);
    }
  // The shared dependency walker includes every kind's protocol connections, including
  // annotation associations and incoming tree branches, alongside ordinary node references.
  for (const ast of allAsts)
    for (const name of catalogRefsOf(ast)) include(name);
  const catalog = [...included.values()];
  const lookup = catalogLookupOf(catalog);
  const files: ComponentFiles = new Map(
    [...texts].map(([path, text]) => [path, { text, mtime: 1 }]),
  );
  const table = buildComponentTable(rootAst, files, {
    catalog: lookup,
    iconNames: input.iconNames,
  });
  for (const entry of table.values())
    if (entry.status !== "ok")
      throw new Error(
        `Cannot publish reference "${entry.path}": ${entry.status}.`,
      );
  const icons = new Set<string>();
  for (const text of [root, ...texts.values()]) {
    const checked = checkText(text, input.iconNames, {
      catalog: lookup,
      files,
    });
    if (!checked.ok || !checked.spec)
      throw new Error(
        `Cannot publish: ${checked.issues.find((issue) => issue.severity === "error")?.message ?? "Missing diagram."}`,
      );
    if (text === root && checked.spec.nodes.length === 0)
      throw new Error(
        "No public diagram content remains after excluding notes and metrics.",
      );
    for (const edge of checked.spec.edges) {
      const entry = edge.data?.protocolCatalog as { icon?: string } | undefined;
      if (entry?.icon && !entry.icon.startsWith("lucide/"))
        icons.add(entry.icon);
      const component = edge.data?.protocolComponent as
        { icon?: string } | undefined;
      if (component?.icon && !component.icon.startsWith("lucide/"))
        icons.add(component.icon);
    }
    for (const node of checked.spec.nodes) {
      // DG-93 D2b1: a marketecture region or tile keeps its icon in `data.laneGrid`, and a
      // card's member rows each may draw their own (`tile-node.tsx`).
      const laneGrid = node.data?.laneGrid as
        { icon?: unknown; members?: readonly { icon?: unknown }[] } | undefined;
      for (const icon of [
        node.data?.icon ?? laneGrid?.icon,
        ...(laneGrid?.members ?? []).map((member) => member.icon),
      ])
        if (typeof icon === "string" && !icon.startsWith("lucide/"))
          icons.add(icon);
      // DG-174: an illustration figure lists every icon its tiles and screens draw.
      const figureIcons = node.data?.icons;
      if (Array.isArray(figureIcons))
        for (const icon of figureIcons)
          if (typeof icon === "string" && !icon.startsWith("lucide/"))
            icons.add(icon);
      const provider = node.data?.provider;
      if (
        typeof provider === "string" &&
        input.iconNames.has(`${provider}/${provider}`)
      )
        icons.add(`${provider}/${provider}`);
    }
    if (
      checked.ast?.component?.icon &&
      !checked.ast.component.icon.startsWith("lucide/")
    )
      icons.add(checked.ast.component.icon);
  }
  const names = new Map(
    [...texts.keys()].map((path, index) => [
      path,
      `embedded/component-${index + 1}.yaml`,
    ]),
  );
  const rewrite = (text: string) => {
    const raw: unknown = parseDocument(text).toJS({ maxAliasCount: 100 });
    const walk = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      const rec = value as Record<string, unknown>;
      if (typeof rec.ref === "string") {
        const path = refFileOf(rec.ref);
        if (path) {
          const embedded = names.get(path);
          if (!embedded)
            throw new Error("A required reference was not embedded.");
          rec.ref = `ws/${embedded}`;
        }
      }
      // DG-147: a published page links to no hosted document. Every `ws/` docs value (a
      // section link or not) is written empty, which also keeps the catalog's docs away.
      if (isWorkspaceDocs(rec.docs)) rec.docs = "";
      if (typeof rec.protocolRef === "string") {
        const path = refFileOf(rec.protocolRef);
        if (path) {
          const embedded = names.get(path);
          if (!embedded)
            throw new Error("A required reference was not embedded.");
          rec.protocolRef = `ws/${embedded}`;
        }
      }
      Object.values(value).forEach(walk);
    };
    walk(raw);
    return stringify(raw, { lineWidth: 0 });
  };
  const documents = Object.fromEntries([
    ["published.yaml", rewrite(root)],
    ...[...texts].map(([path, text]) => [names.get(path)!, rewrite(text)]),
  ]);
  const embedded: Record<string, EmbeddedIcon> = {};
  for (const name of icons) {
    embedded[name] = await input.loadIcon(name);
    sourceSize += JSON.stringify(embedded[name]).length;
    if (sourceSize > MAX_SNAPSHOT_BYTES)
      throw new Error("The embedded icons exceed the publish size limit.");
  }
  const themed = await embeddedTheme(input, sourceSize);
  const result: ViewerSnapshot = {
    version: 1,
    root: "published.yaml",
    theme: input.theme,
    style: publishedStyle(input.theme, input.workspaceStyles, rootAst.style),
    ...(themed.contentTheme ? { contentTheme: themed.contentTheme } : {}),
    ...(themed.fonts ? { themeFonts: themed.fonts } : {}),
    documents,
    catalog,
    icons: embedded,
    ...(input.detail === "balanced" || input.detail === "simplified"
      ? { detail: input.detail }
      : {}), // DG-234
  };
  validateSnapshot(result);
  validateSnapshotContent(result);
  return result;
}
