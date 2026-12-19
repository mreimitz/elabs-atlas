import {
  currentDocumentCatalog,
  pinnedDocumentCatalog,
} from "../state/document-catalog";
import type { CatalogEntry } from "../catalog/catalog-entry";
import {
  currentStyleConfig,
  styleConfigVersion,
  styleConfigIssues,
} from "../style/config-service";
import { diagramStore } from "../state/diagram-store";
import { compileText } from "../state/compile-text";
import { diagramKind } from "../spec/dialect/types";
import { currentDetailLevel } from "../shell/detail-level-store"; // DG-234
import { catalogVersion } from "../catalog/catalog-bundle";
import { catalogService } from "../catalog/catalog-service";
import { currentComponentFiles } from "../state/component-files";
import { isManagedPath } from "../state/managed-path";
import { ICON_NAMES } from "../icons/icon-names";
import { libraryImage, resolveIcon } from "../icons/icon-library";
import {
  ICON_INDEX,
  THEME_AWARE_MARKS,
  THEME_AWARE_PACKS,
  PRESERVE_COLOR_PACKS,
} from "../icons/register-packs";
import { createViewerSnapshot } from "../viewer/create-snapshot";
import { snapshotHasFigure, viewerHtml } from "../viewer/html";
import type { FramesLeftOut } from "../viewer/figure-frames";
import { publishFigureFrames } from "./publish-figure-frames"; // DG-476
import { organizationName, organizationShortName } from "../pack/wording";
import { fetchViewerTemplate } from "./viewer-template"; // DG-474
import type { EmbeddedIcon } from "../viewer/manifest";
import { liveViewState } from "./publish-view-state";
import { pictureFileName, saveBlob } from "./export";
import { stampHtml, type DownloadStamp } from "./download-stamp";
import { standaloneThemeFor } from "../managed/standalone-theme"; // DG-324
import { themeFontReadPath } from "../design/theme-font-client"; // DG-549
async function dataIcon(path: string): Promise<string> {
  if (!path.startsWith("/icons/") || path.includes(".."))
    throw new Error("The icon asset is outside the shipped icon set.");
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not embed icon ${path}.`);
  const blob = await response.blob();
  if (blob.size > 750_000)
    throw new Error("An icon exceeds the publish asset limit.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read an icon asset."));
    reader.readAsDataURL(blob);
  });
}
/**
 * The icon embedded under `name`: what the name draws (DG-97: a replaced logo's replacement, an
 * uploaded image's file), under the name's own label.
 */
async function icon(name: string, pinned = false): Promise<EmbeddedIcon> {
  const drawn = pinned ? name : resolveIcon(name);
  const uploaded = libraryImage(drawn);
  const entry = uploaded ?? ICON_INDEX[drawn];
  if (!entry) throw new Error(`No embedded icon is available for ${name}.`);
  const dark = uploaded
    ? undefined
    : (THEME_AWARE_MARKS[drawn] ?? THEME_AWARE_PACKS[entry.pack]);
  return {
    label: ICON_INDEX[name]?.label ?? libraryImage(name)?.label ?? entry.label,
    src: await dataIcon(entry.path),
    ...(PRESERVE_COLOR_PACKS.has(entry.pack) ? { preserveColors: true } : {}),
    ...(dark
      ? {
          dark:
            typeof dark === "string" ? dark : { src: await dataIcon(dark.src) },
        }
      : {}),
  };
}
/** `stamp`: a hosted diagram's source, hidden in the page's head (DG-58). */
export async function publishDiagram({
  stamp,
}: { stamp?: DownloadStamp } = {}): Promise<{
  name: string;
  bytes: number;
  /** DG-476 slice 3: the figure frames left out of the page, and why; absent when none were. */
  framesLeftOut?: FramesLeftOut;
}> {
  const { text, drawn, path: sourcePath, loadCount } = diagramStore.get();
  const title = drawn.ast?.title ?? "Diagram";
  await catalogService.ready();
  if (styleConfigIssues().length)
    throw new Error(
      "Workspace styles could not be loaded. Resolve the style configuration before publishing.",
    );
  const styleRevision = styleConfigVersion();
  const catalogRevision = catalogVersion();
  // 2026-10-06: a managed document's references come from its revision's pinned snapshot
  // (immutable, already loaded). Any other document (a share link) has none: DG-113 slice 7b
  // removed local mode's workspace reads.
  const managed = isManagedPath(sourcePath);
  const pinned = currentComponentFiles();
  const pinnedCatalog = pinnedDocumentCatalog();
  // DG-234: the technical lens's detail level travels as itself; the zones it folds are not
  // the reader's own folds, so they never reach the published text as `collapsed`.
  const detail =
    drawn.ast && diagramKind(drawn.ast) === "architecture"
      ? currentDetailLevel()
      : "faithful";
  const detailFolded =
    detail === "faithful"
      ? new Set<string>()
      : new Set(
          (
            compileText(text, {
              catalog: currentDocumentCatalog(),
              files: currentComponentFiles(),
              detail,
            }).spec?.nodes ?? []
          )
            .filter((node) => node.data.detailFold)
            .map((node) => node.id),
        );
  // DG-324 (H12): a standalone diagram's own `theme:`, else the tenant default, resolved as the
  // canvas draws it; the file embeds the resolved values, so it reads no theme when opened.
  const contentTheme = await standaloneThemeFor(sourcePath, drawn.ast?.theme);
  const snapshot = await createViewerSnapshot({
    text,
    view: liveViewState(sourcePath, detailFolded),
    detail,
    theme: document.documentElement.getAttribute("data-theme") ?? "light",
    contentTheme,
    catalog: managed
      ? ([...new Set(currentDocumentCatalog().values())].map((entry) => ({
          ...entry,
          slug: entry.name.split("/").at(-1)!,
          tags: [...(entry.tags ?? [])],
          aliases: [...(entry.aliases ?? [])],
          curated: false,
        })) as CatalogEntry[])
      : catalogService.all(),
    workspaceStyles: currentStyleConfig(),
    iconNames: ICON_NAMES,
    loadDocument: async (path) => {
      const file = managed ? pinned.get(path) : undefined;
      if (!file || "error" in file)
        throw Object.assign(new Error(`${path} is not in this revision.`), {
          status: 404,
        });
      return file.text;
    },
    loadIcon: (name) => icon(name, managed),
    // DG-549 part 2: the theme's font files, embedded whole; one the tenant lacks is left out.
    loadThemeFont: async (file) => {
      const response = await fetch(themeFontReadPath(file), {
        credentials: "same-origin",
      });
      if (response.status === 404) return null;
      if (!response.ok)
        throw new Error(
          "A font file of the theme could not be read. Please retry.",
        );
      return {
        mediaType: response.headers.get("content-type") ?? "",
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    },
  });
  const template = await fetchViewerTemplate(snapshot);
  // DG-476 slice 3: the frames of the page's figures in a shader style, drawn now at paper
  // density, so a reader without WebGL sees the style (`publish-figure-frames.ts`).
  const figures = snapshotHasFigure(snapshot)
    ? await publishFigureFrames(snapshot, {
        // the page's own copy of each text, as the viewer compiles it, so both reach one key
        compile: (path, documentText) =>
          compileText(documentText, {
            catalog: currentDocumentCatalog(),
            files: currentComponentFiles(),
            ...(path === snapshot.root ? { detail } : {}),
          }),
        contentTheme,
        signal: new AbortController().signal,
      })
    : null;
  const current = diagramStore.get();
  if (
    current.text !== text ||
    current.path !== sourcePath ||
    current.loadCount !== loadCount ||
    styleConfigVersion() !== styleRevision ||
    (managed
      ? pinnedDocumentCatalog() !== pinnedCatalog
      : catalogVersion() !== catalogRevision)
  )
    throw new Error(
      "The diagram or catalog changed while publishing. Please retry.",
    );
  // DG-505: the page names the organization in effect now (the server's names, src/pack/wording.ts).
  const page = await viewerHtml(
    snapshot,
    template,
    title,
    { name: organizationName, shortName: organizationShortName },
    figures?.frames,
  );
  const html = stamp ? stampHtml(page, stamp) : page;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const name = pictureFileName(title, "svg").replace(/\.svg$/, ".atlas.html");
  saveBlob(blob, name);
  return {
    name,
    bytes: blob.size,
    ...(figures?.leftOut.count ? { framesLeftOut: figures.leftOut } : {}),
  };
}
