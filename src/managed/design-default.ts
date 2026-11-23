/**
 * DG-329: the name of the tenant's default story or document design, the one a text that names
 * none is drawn with. Read from the Design area's defaults and the default's published text, kept
 * for a minute so a page with many scenes asks once. Null when there is no default, the area has
 * not been opened yet, or the read fails: then nothing draws as if it had one.
 */
import { parse } from "yaml";
import type { HostedDesign } from "../design/design-source";
import type { ManagedClient } from "./client";
import { documentChosenDesign } from "../../server/managed/document-kinds.mjs";
import { yamlWriteProblem } from "../../server/managed/safe-yaml.mjs";
import { storyFrontMatter } from "../../server/managed/story-envelope.mjs";

export type DefaultDesignKind = "story-template" | "document-design";

/** The front matter key the design's own text names itself with. */
const NAME_KEY: Readonly<Record<DefaultDesignKind, string>> = {
  "story-template": "template",
  "document-design": "design",
};

const KEPT_FOR_MS = 60_000;

export type DesignReader = Pick<
  ManagedClient,
  "getDesignArea" | "getPublishedDocument"
>;

const kept = new WeakMap<
  object,
  Map<DefaultDesignKind, { at: number; read: Promise<string | null> }>
>();

/**
 * The name a design's text gives itself (a whole YAML file, or a front matter). DG-443: the text
 * is held to the YAML write bounds its kind's save holds (safe-yaml.mjs `yamlWriteProblem`,
 * `YAML_WRITE_LIMITS`; both kinds are YAML source formats) before any parser runs: a design
 * published before DG-64 past one is never parsed and names no design, as an unreadable one.
 */
export function designTextName(
  text: string,
  kind: DefaultDesignKind,
): string | null {
  const key = NAME_KEY[kind];
  try {
    if (yamlWriteProblem(text) !== null) return null;
    const front = storyFrontMatter(text);
    const data = (front ? front.document.toJS() : parse(text)) as Record<
      string,
      unknown
    > | null;
    const value = data?.[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

async function readDefault(
  client: DesignReader,
  kind: DefaultDesignKind,
): Promise<string | null> {
  const area = (await client.getDesignArea({ limit: 1 })).value;
  const id = area.defaults?.[kind];
  if (!id) return null;
  const document = await client.getPublishedDocument(id);
  return designTextName(document.snapshot.root.yaml, kind);
}

/** The tenant's default design of `kind`, by name; null when it has none or it cannot be read. */
export function defaultDesignName(
  client: DesignReader,
  kind: DefaultDesignKind,
): Promise<string | null> {
  let reads = kept.get(client);
  if (!reads) {
    reads = new Map();
    kept.set(client, reads);
  }
  const held = reads.get(kind);
  if (held && Date.now() - held.at < KEPT_FOR_MS) return held.read;
  let read: Promise<string | null>;
  try {
    read = readDefault(client, kind).catch(() => null);
  } catch {
    read = Promise.resolve(null);
  }
  reads.set(kind, { at: Date.now(), read });
  return read;
}

/** The Design area as one reader may read it, for the pickers; the module loads on demand. */
export type DesignsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; hosted: HostedDesign };

/** The published designs and themes the signed-in person may read. */
export async function loadDesigns(
  client: ManagedClient,
): Promise<HostedDesign> {
  const { loadHostedDesign } = await import("../design/design-source");
  return loadHostedDesign(client, []);
}

/**
 * The design a new document starts from when the author has picked none: the one its starting
 * text or kind chooses, else the tenant's default, else the only one there is.
 */
export function documentPreselection(
  text: string | null,
  names: readonly string[],
  tenantDefault: string | null,
): string | null {
  let chosen: string | null = null;
  try {
    const front = text ? storyFrontMatter(text) : null;
    chosen = front ? documentChosenDesign(front.document.toJS()) : null;
  } catch {
    chosen = null;
  }
  if (chosen && names.includes(chosen)) return chosen;
  if (tenantDefault && names.includes(tenantDefault)) return tenantDefault;
  return names.length === 1 ? names[0]! : null;
}
