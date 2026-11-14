import type {
  CodeEditorProps,
  MonacoCodeEditor,
} from "@elabs-ai/components-editor";
import { isScalar, parseDocument } from "yaml";
import { catalogService } from "../catalog/catalog-service";
import type { CatalogEntry } from "../catalog/catalog-entry";
import { ICON_NAMES } from "../icons/icon-names";
import { yamlScalar } from "../spec/dialect/write-back";
import { editorKind } from "./editor-kind";
import { ENTRY_SNIPPETS, entrySnippetsFor } from "./snippets";
import type { DiagramKind } from "../spec/dialect/types";
import { diagramStore } from "../state/diagram-store";
import { workspaceStore } from "../workspace/workspace-store";
import { yamlContext } from "./yaml-context";
import { endpointMetadata, type EndpointMetadata } from "./endpoint-metadata";
import { referenceEndpoints } from "./reference-endpoints";
import { currentComponentFiles } from "../state/component-files";
import { isManagedPath, managedDocumentId } from "../state/managed-path";
import {
  hostedReferenceTargets,
  primeHostedComponents,
  watchHostedReferences,
  type HostedReferenceTarget,
} from "../managed/hosted-references";
import type { ComponentFiles } from "../spec/compose/resolver";
import { schemasAt, suggestedValues, type Schema } from "./yaml-schema";
import { visualIds } from "./visual-completions";
import { storyFlowCompletions, STORY_STEP_SNIPPET } from "./story-completions";
export { schemasAt } from "./yaml-schema";

type MonacoApi = Parameters<NonNullable<CodeEditorProps["onMount"]>>[1];
const schemaHelp = (schema: Schema) =>
  schema.description ??
  (schema.enum ? `Allowed values: ${schema.enum.join(", ")}` : undefined);
const escapeMarkdown = (text: string) =>
  text.replace(/[\\`*_{}[\]()#+.!<>|]/g, "\\$&");
/** Monaco's media sanitizer requires an explicit allowed protocol. Resolve only catalog
 * assets under this app's origin; raw HTML and trusted Markdown remain disabled. */
function iconMarkdown(icon: string | undefined, label: string): string {
  if (!icon?.startsWith("/icons/")) return "";
  const url = new URL(icon, window.location.origin).href
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
  return `![${escapeMarkdown(label)}](${url})\n\n`;
}
function catalogDocumentation(entry: CatalogEntry) {
  const icon = catalogService.get(entry.icon)?.iconPath;
  return {
    value: `${iconMarkdown(icon, entry.label)}**${escapeMarkdown(entry.label)}**${entry.kind ? ` · ${entry.kind}` : ""}\n\n${escapeMarkdown(entry.description ?? "")}`,
    isTrusted: false,
    supportHtml: false,
  };
}
/** A document a `ref: ws/…` can name: its workspace path and the title help shows for it. */
export interface ReferenceTarget {
  path: string;
  title: string;
  /**
   * DG-110 step 4: a hosted diagram or component the document does not pin yet; help names its
   * folder instead of the path (`<document id>.yaml`), and a save pins it.
   */
  hosted?: Pick<HostedReferenceTarget, "kind" | "source"> & { folder: string };
}

/** Help for a hosted target: "Draft diagram: Title (Folder)". */
function hostedHelp(target: ReferenceTarget): string {
  const { hosted } = target;
  if (!hosted) return `Workspace diagram: ${target.title}`;
  const status = hosted.source === "draft" ? "Draft" : "Published";
  return `${status} ${hosted.kind}: ${target.title}${hosted.folder ? ` (${hosted.folder})` : ""}${hosted.source === "draft" ? ". Saving links this version; publish it before you publish this diagram." : ""}`;
}

const pinnedTargetCache = new WeakMap<ComponentFiles, ReferenceTarget[]>();
/** How long a hosted `ws/` completion waits for its listings before answering with what it has. */
const PRIME_WAIT_MS = 2000;

/** A pinned component's own `title:`, else its path. */
function pinnedTitle(path: string, text: string): string {
  try {
    const title = parseDocument(text).get("title");
    if (typeof title === "string" && title.trim()) return title.trim();
  } catch {
    // An unreadable pinned text keeps its path as its name.
  }
  return path;
}

/**
 * DG-111: the documents a `ref: ws/…` in the shown document resolves, for completion and hover.
 * A hosted (managed) document compiles with the components its saved revision pins (its render
 * snapshot, `putComponentFiles`), offered first. DG-110 step 4: then every diagram and component
 * in the loaded hosted listings a save can pin (published, or a draft this person may edit), as
 * `ws/<document id>`; a browser save pins a newly typed one (`hosted-references.ts`). A local document resolves any workspace file.
 */
export function referenceTargets(): ReferenceTarget[] {
  const shown = diagramStore.get().path;
  if (isManagedPath(shown)) {
    const files = currentComponentFiles();
    let targets = pinnedTargetCache.get(files);
    if (!targets) {
      targets = [];
      for (const [path, file] of files)
        if (file && "text" in file)
          targets.push({ path, title: pinnedTitle(path, file.text) });
      targets.sort((a, b) => a.path.localeCompare(b.path));
      pinnedTargetCache.set(files, targets);
    }
    const pinned = new Set(targets.map((target) => target.path));
    return [
      ...targets,
      ...hostedReferenceTargets(undefined, managedDocumentId(shown))
        .filter((target) => !pinned.has(target.path))
        .map(({ path, title, detail, kind, source }) => ({
          path,
          title,
          hosted: { folder: detail, kind, source },
        })),
    ];
  }
  return (workspaceStore.get().tree?.files ?? []).map((file) => ({
    path: file.path,
    title: file.title ?? file.path,
  }));
}

/** Parse the current buffer, rather than waiting for a successful debounced compile. */
function endpoints(text: string, query = ""): EndpointMetadata[] {
  const state = diagramStore.get();
  const catalog = catalogService.state().entries;
  const local = endpointMetadata(
    text,
    catalog,
    state.compiledText === text ? state.compiled.graph?.nodes : undefined,
  );
  const resolved = referenceEndpoints(
    text,
    catalog,
    currentComponentFiles(),
    ICON_NAMES,
    query,
  );
  return [
    ...new Map(
      [...local, ...resolved].map((entry) => [entry.id, entry]),
    ).values(),
  ];
}
function endpointDocumentation(endpoint: EndpointMetadata) {
  const icon = endpoint.icon
    ? catalogService.get(endpoint.icon)?.iconPath
    : undefined;
  const heading = [
    endpoint.title ? `**${escapeMarkdown(endpoint.title)}**` : "",
    endpoint.kind ? escapeMarkdown(endpoint.kind) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    value: `${iconMarkdown(icon, endpoint.title)}${heading}${endpoint.description ? `\n\n${escapeMarkdown(endpoint.description)}` : ""}`,
    isTrusted: false,
    supportHtml: false,
  };
}
const ENDPOINT_KEYS = new Set(["from", "to", "parent", "at", "targets"]);

/** Register only for this model; disposing or replacing the editor releases both providers. */
export function registerDiagramLanguage(
  editor: MonacoCodeEditor,
  monaco: MonacoApi,
): () => void {
  const model = editor.getModel();
  if (!model) return () => {};
  let disposed = false;
  const applies = (candidate: typeof model) =>
    !disposed &&
    candidate === model &&
    editor.getModel() === model &&
    !model.isDisposed();
  /**
   * Asks again for the list still open where it was requested, once the hosted listings offer
   * a component it lacked; true when it asked. A list not on screen (closed, or its results
   * still rendering), a moved cursor or new text is left alone.
   */
  const reopenSuggestions = (
    version: number,
    at: { lineNumber: number; column: number },
  ): boolean => {
    const now = editor.getPosition();
    if (
      !applies(model) ||
      model.getVersionId() !== version ||
      now?.lineNumber !== at.lineNumber ||
      now.column !== at.column ||
      !editor.getDomNode()?.querySelector(".suggest-widget.visible")
    )
      return false;
    editor.trigger("hosted-listings", "editor.action.triggerSuggest", {});
    return true;
  };
  /** Stops watching the hosted listings for the last list's missing components. */
  let stopWatching = () => {};
  const completion = monaco.languages.registerCompletionItemProvider("yaml", {
    triggerCharacters: ["/", ":", ">", " ", ".", "-"],
    async provideCompletionItems(candidate, position, _context, token) {
      if (
        !applies(candidate) ||
        editor.getOption(monaco.editor.EditorOption.readOnly)
      )
        return { suggestions: [] };
      const version = candidate.getVersionId();
      const text = candidate.getValue();
      const context = yamlContext(text, candidate.getOffsetAt(position));
      if (!context) return { suggestions: [] };
      // The file's kind, read at most once per request and only by the branches that need it.
      let fileKind: DiagramKind | undefined;
      const kindOfFile = () => (fileKind ??= editorKind(text));
      if (
        context.key === "ref" ||
        context.key === "protocolRef" ||
        context.key === "icon" ||
        context.kind === "endpoint" ||
        ENDPOINT_KEYS.has(context.key) ||
        context.path.includes("targets") ||
        context.path[0] === "visual"
      )
        await catalogService.ready();
      if (
        !applies(candidate) ||
        editor.getOption(monaco.editor.EditorOption.readOnly) ||
        token.isCancellationRequested ||
        candidate.getVersionId() !== version
      )
        return { suggestions: [] };
      const start = candidate.getPositionAt(context.from),
        end = candidate.getPositionAt(context.to);
      const range = new monaco.Range(
        start.lineNumber,
        start.column,
        end.lineNumber,
        end.column,
      );
      const kind = monaco.languages.CompletionItemKind;
      const suggestions: {
        label: string;
        insertText: string;
        kind: number;
        range: typeof range;
        detail?: string;
        documentation?:
          string | { value: string; isTrusted: boolean; supportHtml: boolean };
        filterText?: string;
        sortText?: string;
        insertTextRules?: number;
      }[] = [];
      const prefix = context.prefix.toLowerCase();
      const add = (
        value: string,
        detail: string,
        itemKind = kind.Value,
        documentation?: string | ReturnType<typeof catalogDocumentation>,
        raw = false,
        search = "",
        group = "",
      ) => {
        const query = prefix.replace(/^(?:catalog|ws)\//, "");
        if (
          prefix &&
          !value.toLowerCase().includes(prefix) &&
          !`${value.replace(/^(?:catalog|ws)\//, "")} ${detail} ${search}`
            .toLowerCase()
            .includes(query)
        )
          return;
        suggestions.push({
          label: value,
          detail,
          kind: itemKind,
          range,
          insertText: raw
            ? value
            : yamlScalar(value, context.flow, context.quote),
          documentation,
          filterText: `${context.quote}${context.prefix} ${value} ${detail}`,
          sortText: `${value.toLowerCase().startsWith(prefix) ? "0" : "1"}${group}${value}`,
        });
      };
      const visual = context.path[0] === "visual";
      if (
        visual &&
        (context.kind !== "key" || typeof context.path.at(-1) === "number") &&
        ["members", "sub", "of", "hide", "controlPlane"].includes(context.key)
      ) {
        for (const endpoint of endpoints(text, prefix))
          add(
            endpoint.id,
            endpoint.title,
            kind.Reference,
            endpointDocumentation(endpoint),
          );
      } else if (
        visual &&
        context.kind !== "key" &&
        (context.key === "lane" || ["from", "to"].includes(context.key))
      ) {
        for (const entry of visualIds(
          text,
          context.key === "lane" ? "lanes" : "boxes",
        ))
          add(entry.id, entry.title, kind.Reference);
      } else if (
        context.path[0] === "story" &&
        context.path.includes("targets")
      ) {
        for (const endpoint of endpoints(text, prefix))
          add(
            endpoint.id,
            endpoint.title,
            kind.Reference,
            endpointDocumentation(endpoint),
          );
        for (const flow of storyFlowCompletions(text))
          add(flow.value, flow.label ?? "Story flow target", kind.Reference);
      } else if (
        context.kind === "key" &&
        typeof context.path.at(-1) === "number" &&
        schemasAt(context.path, text).some((schema) => schema.enum)
      ) {
        for (const schema of schemasAt(context.path, text))
          for (const value of schema.enum ?? [])
            add(
              String(value),
              schema.description ?? "Allowed value",
              kind.EnumMember,
              schema.description,
              typeof value !== "string",
            );
      } else if (context.kind === "key") {
        for (const schema of schemasAt(context.path, text))
          for (const [key, value] of Object.entries(schema.properties ?? {})) {
            if (
              context.siblings.includes(key) ||
              suggestions.some((item) => item.label === key)
            )
              continue;
            const hasColon = /^\s*:/.test(text.slice(context.to));
            add(
              key,
              value.description ?? "Diagram property",
              kind.Property,
              value.description,
              true,
            );
            const item = suggestions.find((item) => item.label === key);
            if (item && !hasColon) item.insertText += ": ";
          }
        const atStoryRoot =
          context.path.length === 0 && !context.siblings.includes("story");
        const atStory =
          context.path.length === 1 &&
          context.path[0] === "story" &&
          !context.siblings.includes("steps");
        const atStoryStep =
          context.path.length === 3 &&
          context.path[0] === "story" &&
          context.path[1] === "steps";
        if (
          (atStoryRoot || atStory || atStoryStep) &&
          (!prefix || "story step".startsWith(prefix))
        ) {
          const body = atStoryRoot
            ? `story:\n  steps:\n    - ${STORY_STEP_SNIPPET.replaceAll("\n", "\n      ")}`
            : atStory
              ? `steps:\n  - ${STORY_STEP_SNIPPET.replaceAll("\n", "\n    ")}`
              : STORY_STEP_SNIPPET.replaceAll("\n", "\n  ");
          suggestions.push({
            label: "story step",
            kind: kind.Snippet,
            detail: "Insert a story step",
            insertText: body,
            range,
            insertTextRules:
              monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          });
        }
        const container = context.path
          .filter((p) => typeof p === "string")
          .at(-1);
        // A kind that rejects a snippet's root key is not offered it (snippets.ts).
        const snippetSpot =
          context.path.length === 0 ||
          ENTRY_SNIPPETS.some((snippet) => snippet.path === container);
        for (const snippet of snippetSpot
          ? entrySnippetsFor(kindOfFile())
          : []) {
          const atRoot =
            context.path.length === 0 &&
            !context.siblings.includes(snippet.path);
          if (
            (!atRoot && container !== snippet.path) ||
            (prefix && !snippet.label.startsWith(prefix))
          )
            continue;
          const lineStart = text.lastIndexOf("\n", context.from - 1) + 1;
          const inList = /^\s*-\s*/.test(text.slice(lineStart, context.from));
          const body = atRoot
            ? `${snippet.path}:\n  - ${snippet.body.replaceAll("\n", "\n    ")}`
            : snippet.body.replaceAll("\n", inList ? "\n  " : "\n");
          suggestions.push({
            label: snippet.label,
            kind: kind.Snippet,
            detail: `Insert a ${snippet.label}`,
            insertText: body,
            range,
            insertTextRules:
              monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          });
        }
      } else if (context.key === "ref" || context.key === "protocolRef") {
        if (!prefix.startsWith("ws/")) {
          for (const entry of catalogService.all())
            if (
              entry.vendor !== "lucide" &&
              (context.key === "protocolRef" ||
                !entry.usableIn ||
                entry.usableIn.includes(kindOfFile()))
            )
              add(
                `catalog/${entry.name}`,
                entry.label,
                kind.Reference,
                catalogDocumentation(entry),
                false,
                entry.aliases.join(" "),
                context.key === "protocolRef"
                  ? entry.tags.includes("protocol")
                    ? "0"
                    : "2"
                  : "",
              );
        }
        if (
          (context.key === "ref" || context.key === "protocolRef") &&
          !prefix.startsWith("catalog/")
        ) {
          // DG-110 step 4: a hosted document also offers the diagrams and components a save can
          // pin; their listings load once (bounded). A listing that arrives later with a target
          // this list lacks reopens the list (`watchHostedReferences`).
          const shown = diagramStore.get().path;
          if (isManagedPath(shown))
            await Promise.race([
              primeHostedComponents().catch(() => {}),
              new Promise((settle) => setTimeout(settle, PRIME_WAIT_MS)),
            ]);
          const targets = referenceTargets();
          if (isManagedPath(shown)) {
            stopWatching();
            stopWatching = watchHostedReferences(
              new Set(targets.map((file) => file.path)),
              managedDocumentId(shown),
              () => reopenSuggestions(version, position),
            );
          }
          for (const file of targets) {
            if (file.path === diagramStore.get().path) continue;
            add(
              `ws/${file.path.replace(/\.ya?ml$/i, "")}`,
              file.title,
              kind.File,
              hostedHelp(file),
              false,
              "",
              context.key === "protocolRef" ? "1" : "",
            );
          }
        }
      } else if (context.key === "icon") {
        for (const name of ICON_NAMES) {
          const entry = catalogService.get(name);
          add(
            name,
            entry?.label ?? name,
            kind.Color,
            entry ? catalogDocumentation(entry) : undefined,
          );
        }
      } else if (
        context.kind === "endpoint" ||
        ENDPOINT_KEYS.has(context.key)
      ) {
        for (const endpoint of endpoints(text, prefix))
          add(
            endpoint.id,
            endpoint.title,
            kind.Reference,
            endpointDocumentation(endpoint),
          );
      } else {
        for (const { value, description } of suggestedValues(
          schemasAt(context.path, text),
        )) {
          if (suggestions.some((item) => item.label === String(value)))
            continue;
          add(
            String(value),
            description ?? "Allowed value",
            kind.EnumMember,
            description,
            typeof value !== "string",
          );
        }
      }
      return {
        suggestions: suggestions
          .sort((a, b) =>
            (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label),
          )
          .slice(0, 200),
        incomplete: true,
      };
    },
  });
  const hover = monaco.languages.registerHoverProvider("yaml", {
    async provideHover(candidate, position, token) {
      if (!applies(candidate)) return null;
      const text = candidate.getValue(),
        version = candidate.getVersionId();
      const context = yamlContext(text, candidate.getOffsetAt(position));
      if (!context) return null;
      const raw = text.slice(context.from, context.to);
      const parsed = parseDocument(raw).contents;
      const value = isScalar(parsed) ? String(parsed.value) : raw;
      if (
        context.key === "ref" ||
        context.key === "protocolRef" ||
        context.key === "icon" ||
        context.key === "id" ||
        context.kind === "endpoint" ||
        ENDPOINT_KEYS.has(context.key)
      )
        await catalogService.ready();
      if (
        !applies(candidate) ||
        token.isCancellationRequested ||
        candidate.getVersionId() !== version
      )
        return null;
      const entry =
        context.key === "ref" || context.key === "protocolRef"
          ? catalogService.get(value.replace(/^catalog\//, ""))
          : context.key === "icon"
            ? catalogService.get(value)
            : undefined;
      const schema =
        context.kind === "key"
          ? schemasAt([...context.path, raw], text)
          : schemasAt(context.path, text);
      const endpoint =
        context.kind === "endpoint" ||
        context.key === "id" ||
        ENDPOINT_KEYS.has(context.key)
          ? endpoints(text, value).find((item) => item.id === value)
          : undefined;
      const file =
        (context.key === "ref" || context.key === "protocolRef") &&
        value.startsWith("ws/")
          ? referenceTargets().find(
              (file) =>
                file.path.replace(/\.ya?ml$/i, "") ===
                value.slice(3).replace(/\.ya?ml$/i, ""),
            )
          : undefined;
      const prose = file
        ? file.hosted
          ? hostedHelp(file)
          : `${file.title}\n\n${file.path}`
        : (endpoint?.title ?? schema.map(schemaHelp).find(Boolean));
      if (!entry && !endpoint && !prose) return null;
      const from = candidate.getPositionAt(context.from),
        to = candidate.getPositionAt(context.to);
      return {
        range: new monaco.Range(
          from.lineNumber,
          from.column,
          to.lineNumber,
          to.column,
        ),
        contents: [
          entry
            ? catalogDocumentation(entry)
            : endpoint
              ? endpointDocumentation(endpoint)
              : { value: escapeMarkdown(prose!), isTrusted: false },
        ],
      };
    },
  });
  const release = () => {
    if (disposed) return;
    disposed = true;
    stopWatching();
    completion.dispose();
    hover.dispose();
    modelDisposal.dispose();
    editorDisposal.dispose();
  };
  const modelDisposal = model.onWillDispose(release);
  const editorDisposal = editor.onDidDispose(release);
  return release;
}
