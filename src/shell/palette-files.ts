/**
 * Local mode's "open a document" rows for the palette: the workspace files. A hosted session's
 * rows come from `useHostedPaletteDocuments` (`documentEntry`). Moved from the shell with the
 * DG-192 palette.
 */
import { fileTitle } from "./mode-store";

/** One document the palette can open: a workspace file, or a hosted document by title. */
export interface PaletteFile {
  path: string;
  /** cmdk's identity and match text; a hosted document's internal path never appears. */
  value: string;
  keywords: string[];
  title: string;
  /** Right-hand text: a file's path, a hosted document's folder (or nothing). */
  detail: string;
}

/** Local mode's palette files: the workspace files not open in a tab, with their paths. */
export function paletteFiles({
  files,
  open,
}: {
  files: readonly { path: string; title?: string | null }[] | undefined;
  open: ReadonlySet<string>;
}): PaletteFile[] {
  return (files ?? [])
    .filter((file) => !open.has(file.path))
    .map((file) => {
      const title = file.title?.trim() || fileTitle(file.path);
      return {
        path: file.path,
        value: `file ${file.path}`,
        keywords: [title],
        title,
        detail: file.path,
      };
    });
}
