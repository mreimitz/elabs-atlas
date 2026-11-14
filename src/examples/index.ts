/**
 * DG-13 — the example gallery (plan D13 + §11 "Fourth example"). DG-21 moved the YAML files
 * into the workspace (`apps/diagram/workspace/examples/`), where they are ordinary documents:
 * opened, autosaved and versioned like any diagram. This is now a thin list of their workspace
 * paths (the "New from template" flow, DG-23). The `description` is the sidebar's tooltip.
 * The list names the base examples only; an organization pack's own examples live in its
 * workspace folder.
 */

export interface DiagramExample {
  /** Stable id, the file's basename. */
  id: string;
  /** The file's path in the workspace (`GET /api/workspace/file?path=`). */
  path: string;
  /** The sidebar label (short; the YAML `title` is the long form). */
  label: string;
  /** One sentence: what the picture shows. */
  description: string;
}

/** The example every fresh tab starts with (`state/diagram-store.ts`). */
export const SEED_EXAMPLE_PATH = "examples/lakehouse-aws.yaml";

export const EXAMPLES: readonly DiagramExample[] = [
  {
    id: "lakehouse-aws",
    path: SEED_EXAMPLE_PATH,
    label: "Lakehouse on AWS",
    description:
      "Sources land in S3 in the customer's AWS account; Databricks jobs in the VPC write to Snowflake over PrivateLink, and a BI service queries it.",
  },
  {
    id: "clickhouse-cloud-stack",
    path: "examples/clickhouse-cloud-stack.yaml",
    label: "ClickHouse Cloud stack",
    description:
      "Postgres change events through Confluent Cloud and ClickPipes into ClickHouse Cloud, queried over PrivateLink.",
  },
];

/** The example at a workspace path, if it is one. */
export function exampleAt(path: string): DiagramExample | undefined {
  return EXAMPLES.find((example) => example.path === path);
}
