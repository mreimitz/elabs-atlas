/**
 * The file shape Home's lists and the Create dialog read: hosted documents list as one
 * (`browser-model.ts` `hostedBrowseItems`). React-free, no requests.
 *
 * DG-113 slice 7b: the local workspace client that served these from `/api/workspace/tree` is
 * gone; the shape and `folderOf` stay here.
 */

export type WorkspaceFileKind = "diagram" | "component";

export interface WorkspaceFile {
  componentState?: "draft" | "published";
  hasPublished?: boolean;
  catalogRef?: string;
  /** `/`-separated: `examples/lakehouse-aws.yaml`, or a hosted document's reserved path. */
  path: string;
  /** The YAML `title:`, or `null` when the file has none. */
  title: string | null;
  kind: WorkspaceFileKind;
  /** Milliseconds since the epoch; 0 when not known. */
  mtime: number;
  size: number;
  hasThumb: boolean;
}

export interface WorkspaceTree {
  /** Every folder, parents first: `components`, `examples`, `customers/acme`. */
  folders: string[];
  files: WorkspaceFile[];
}

/** `customers/acme/landscape.yaml` → `customers/acme`; a root file → `""`. */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}
