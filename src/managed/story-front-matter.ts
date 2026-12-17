/**
 * What a story's front matter is checked against while it is edited. A story is not a document:
 * its `kind` names one of its template's kinds (DG-228: `kinds:` in the story template, compiled
 * into the template's contract), never one of the document kinds, so the document rules
 * (`frontMatterDiagnostics`) say nothing about it. These checks are the shared compiler's L-001
 * in its own words (`server/managed/story-compile.mjs`), following the text as it is typed; the
 * save runs the compiler itself. Without the contract (still loading, or refused) only what needs
 * no template is checked, and the saved text's own diagnostics stay on the list.
 */
import { useEffect, useState } from "react";
import {
  frontMatterRange,
  lineOfField,
  readFrontMatter,
} from "./document-front-matter";
import { getStoryContract } from "./story-contract-client";

/** The part of a template's contract the front matter is checked against. */
export interface StoryKindRules {
  template?: { name?: unknown };
  kinds?: unknown;
}

/** One of the story's front matter problems, on the line of the field it is about. */
export interface StoryFrontMatterIssue {
  stage: "dialect";
  path: string;
  code: string;
  severity: "error";
  message: string;
  line?: number;
}

/** A story's code for its front matter's problems (as the compiler names them). */
export const STORY_FRONT_MATTER_CODE = "L-001";

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** The contract's kinds as id and required fields; a malformed entry is not a kind. */
function kindsOf(rules: StoryKindRules): Map<string, readonly string[]> {
  const kinds = new Map<string, readonly string[]>();
  if (!Array.isArray(rules.kinds)) return kinds;
  for (const kind of rules.kinds as { id?: unknown; fields?: unknown }[]) {
    const id = text(kind?.id);
    if (!id) continue;
    kinds.set(
      id,
      Array.isArray(kind.fields)
        ? kind.fields.filter((f): f is string => typeof f === "string")
        : [],
    );
  }
  return kinds;
}

/**
 * The front matter's problems for a story: a kind or template that is not written, and, once the
 * template's contract is known, a kind the template does not have or a field that kind requires.
 */
export function storyFrontMatterIssues(
  source: string,
  rules: StoryKindRules | null,
): StoryFrontMatterIssue[] {
  const range = frontMatterRange(source);
  if (!range?.closed) return [];
  const { value, ok } = readFrontMatter(source);
  if (!ok || !value || typeof value !== "object" || Array.isArray(value))
    return [];
  const meta = value as Record<string, unknown>;
  const issue = (message: string, field: string): StoryFrontMatterIssue => {
    const line = lineOfField(source, range, field);
    return {
      stage: "dialect",
      path: field,
      code: STORY_FRONT_MATTER_CODE,
      severity: "error",
      message,
      ...(line === undefined ? {} : { line }),
    };
  };
  const out: StoryFrontMatterIssue[] = [];
  const kind = meta.kind === undefined ? null : String(meta.kind);
  if (!kind) out.push(issue("The front matter names no kind.", "kind"));
  if (!text(meta.template))
    out.push(issue("The front matter names no template.", "template"));
  // A contract of another template (the line was just changed) says nothing about this kind.
  const named = text(rules?.template?.name);
  if (!kind || !rules || (named && named !== text(meta.template))) return out;
  const kinds = kindsOf(rules);
  if (!kinds.size) return out;
  const fields = kinds.get(kind);
  if (!fields) out.push(issue(`Kind ${kind} does not exist.`, "kind"));
  for (const field of fields ?? [])
    if (!(field in meta))
      out.push(issue(`Kind ${kind} needs the field ${field}.`, "kind"));
  return out;
}

/** The template and pinned version the front matter names, as one key; null when it names none. */
function templateKey(source: string): string | null {
  const { value, ok } = readFrontMatter(source);
  if (!ok || !value || typeof value !== "object" || Array.isArray(value))
    return null;
  const meta = value as Record<string, unknown>;
  const template = text(meta.template);
  if (!template) return null;
  const pinned = meta["template-version"];
  // DG-547: the theme package version the story pins is part of the key and the read.
  const packagePinned = meta["package-version"];
  const asText = (v: unknown) =>
    typeof v === "string" || typeof v === "number" ? String(v) : "";
  return `${template}\n${asText(pinned)}\n${asText(packagePinned)}`;
}

/** One read per template and version for the page, however many places check the same story. */
const contracts = new Map<string, Promise<StoryKindRules | null>>();

function contractFor(key: string): Promise<StoryKindRules | null> {
  const known = contracts.get(key);
  if (known) return known;
  const [template, version, packageVersion] = key.split("\n") as [
    string,
    string,
    string,
  ];
  const read = getStoryContract(
    {
      template,
      version: version || null,
      packageVersion: packageVersion || null,
    },
    new AbortController().signal,
  ).then(
    (answer) => answer.contract as StoryKindRules,
    () => {
      contracts.delete(key);
      return null;
    },
  );
  contracts.set(key, read);
  return read;
}

/**
 * The contract of the template `source` names, when `story`; null until it is read, and while it
 * cannot be (the save still checks). Nothing is read for any other document.
 */
export function useStoryKindRules(
  source: string,
  story: boolean,
): StoryKindRules | null {
  const key = story ? templateKey(source) : null;
  const [loaded, setLoaded] = useState<{
    key: string;
    rules: StoryKindRules | null;
  } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void contractFor(key).then((rules) => {
      if (live) setLoaded({ key, rules });
    });
    return () => {
      live = false;
    };
  }, [key]);
  return key && loaded?.key === key ? loaded.rules : null;
}
