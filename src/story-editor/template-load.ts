/**
 * DG-225 D1: the brand template a story is drawn with, for the slide editor.
 *
 * The story names its template in its front matter (`template:`, optionally
 * `template-version:`). The server resolves the name to the approved template publication and
 * its compiled contract (`getStoryContract`, `GET /api/v1/story-contract`); the manifest the
 * slides are drawn with is that publication's text (`getPublicationSnapshot`), parsed by the
 * shipped template parser. Nothing here guesses a template or falls back to another one: a story
 * the server refuses is reported as such. DG-329: a story that names none is drawn with the
 * tenant's default design (`defaulted`, with a diagnostic), or reported when there is no default.
 */
import type { ContentThemeInput } from "../themes/content-root.mjs";
import { useEffect, useState } from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  parseTemplate,
  type TemplateManifest,
} from "../../server/managed/story-template.mjs";
import { isAbort } from "../managed/client";
import { defaultDesignName } from "../managed/design-default";
import { managedClient } from "../managed/store";
import {
  getStoryContract,
  type StoryContract,
} from "../managed/story-contract-client";
import type { SlideLayoutContract } from "../story/slide-source-edit";

/** The story's template as its front matter names it, or null when it names none. */
export interface TemplateReference {
  template: string;
  version: string | null;
  /** DG-547: the theme package version the story pins (`package-version:`). */
  packageVersion?: string | null;
}

/** What `GET /api/v1/story-contract` answers (`getStoryContract`). */
export type StoryContractAnswer = StoryContract;

/** A loaded template: the manifest the slides draw with and the contract the compiler checks. */
export interface StoryTemplate {
  reference: TemplateReference;
  manifest: TemplateManifest;
  contract: Record<string, unknown> & SlideLayoutContract;
  /** DG-324: the template's resolved theme; the preview draws under it as the story does. */
  contentTheme?: ContentThemeInput | null;
  /** DG-329: the story names no design; this is the tenant's default. */
  defaulted?: boolean;
}

export type StoryTemplateState =
  | { status: "loading" }
  | { status: "none" }
  | { status: "failed"; message: string }
  | { status: "ready"; template: StoryTemplate };

/** How the template is fetched; the harness supplies its own. */
export interface TemplateLoader {
  contract(
    reference: TemplateReference,
    signal: AbortSignal,
  ): Promise<StoryContractAnswer>;
  manifestText(publicationId: string, signal: AbortSignal): Promise<string>;
  /** DG-329: the tenant's default design, for a story that names none; absent: there is none. */
  defaultName?(): Promise<string | null>;
}

export const TEMPLATE_LOAD_MESSAGES = {
  failedContract: "The story's template could not be loaded.",
  failedManifest: "The template's slides could not be read.",
} as const;

/** The template the story's front matter names. */
export function templateReference(text: string): TemplateReference | null {
  const data = parsePresentation(text).frontMatter?.data as
    Record<string, unknown> | null | undefined;
  const template = data?.template;
  if (typeof template !== "string" || !template.trim()) return null;
  const version = data?.["template-version"];
  const packageVersion = data?.["package-version"];
  return {
    template: template.trim(),
    version:
      typeof version === "string" || typeof version === "number"
        ? String(version)
        : null,
    packageVersion:
      typeof packageVersion === "string" || typeof packageVersion === "number"
        ? String(packageVersion)
        : null,
  };
}

/** The hosted server's answers. */
export const hostedTemplateLoader: TemplateLoader = {
  async contract(reference, signal) {
    try {
      return await getStoryContract(reference, signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      // A refusal (unknown template, no approved publication, no access) reads the same.
      throw new Error(TEMPLATE_LOAD_MESSAGES.failedContract);
    }
  },
  async manifestText(publicationId, signal) {
    const snapshot = await managedClient().getPublicationSnapshot(
      publicationId,
      signal,
    );
    return snapshot.snapshot.root.yaml;
  },
  defaultName: () => defaultDesignName(managedClient(), "story-template"),
};

/** Loads the template `reference` names. */
export async function loadStoryTemplate(
  reference: TemplateReference,
  loader: TemplateLoader,
  signal: AbortSignal,
): Promise<StoryTemplate> {
  const answer = await loader.contract(reference, signal);
  const text = await loader.manifestText(answer.publicationId, signal);
  const parsed = parseTemplate(text);
  if (!parsed.manifest) throw new Error(TEMPLATE_LOAD_MESSAGES.failedManifest);
  return {
    reference,
    manifest: parsed.manifest,
    contract: answer.contract as StoryTemplate["contract"],
    contentTheme: answer.contentTheme ?? null,
  };
}

/** The key of a story that names no design, where the loader knows the tenant's default. */
const DEFAULT_KEY = "@default";

const keyOf = (reference: TemplateReference | null, loader: TemplateLoader) =>
  reference
    ? `${reference.template}@${reference.version ?? ""}@${reference.packageVersion ?? ""}`
    : loader.defaultName
      ? DEFAULT_KEY
      : "";

/** The template of `key`: the one it names, or the tenant's default (null without one). */
async function loadKey(
  key: string,
  loader: TemplateLoader,
  signal: AbortSignal,
): Promise<StoryTemplate | null> {
  if (key === DEFAULT_KEY) {
    const template = await loader.defaultName!();
    if (!template) return null;
    const loaded = await loadStoryTemplate(
      { template, version: null },
      loader,
      signal,
    );
    return { ...loaded, defaulted: true };
  }
  const [template, version, packageVersion] = key.split("@") as [
    string,
    string,
    string,
  ];
  return loadStoryTemplate(
    {
      template,
      version: version || null,
      packageVersion: packageVersion || null,
    },
    loader,
    signal,
  );
}

/**
 * The template of the story `text`, loaded once per template name and version (an edit of the
 * story's slides does not reload it; an edit of its `template:` line does).
 */
export function useStoryTemplate(
  text: string,
  loader: TemplateLoader = hostedTemplateLoader,
): StoryTemplateState {
  const reference = templateReference(text);
  const key = keyOf(reference, loader);
  const [state, setState] = useState<{
    key: string;
    value: StoryTemplateState;
  }>({ key: "", value: { status: "loading" } });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    loadKey(key, loader, controller.signal).then(
      (template) =>
        setState({
          key,
          value: template ? { status: "ready", template } : { status: "none" },
        }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          key,
          value: {
            status: "failed",
            message:
              error instanceof Error && error.message
                ? error.message
                : TEMPLATE_LOAD_MESSAGES.failedContract,
          },
        });
      },
    );
    return () => controller.abort();
  }, [key, loader]);
  if (!key) return { status: "none" };
  return state.key === key ? state.value : { status: "loading" };
}
