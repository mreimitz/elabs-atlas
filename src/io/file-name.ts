/**
 * DG-16 — the file name a title gets. Pure, so non-browser code (`home/starters.ts`) can share it.
 * `Lakehouse on AWS` → `lakehouse-on-aws.yaml`; no title → `diagram.yaml`. */
export function yamlFileName(title: string | undefined): string {
  const slug = (title ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${slug || "diagram"}.yaml`;
}
