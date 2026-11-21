/** One static waiting slide, authored with the same canvas and controls as story slides. */
import {
  Alert,
  AlertDescription,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { useMemo, useState } from "react";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { BlockPanelDockProvider } from "../document-editor/block-panel-dock";
import {
  validateWaitingScreen,
  waitingScreenBody,
  waitingScreenDocument,
} from "../../server/managed/story-waiting.mjs";
import { setHeaderAttribute, setSlotText } from "../story/slide-source-edit";
import { SlidesPane } from "./slides-pane";
import type { StoryTemplate } from "./template-load";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Start with a simple layout in this design, never copy another design's incompatible slots. */
export function waitingScreenStarter(template: StoryTemplate): string {
  const layouts = record(template.manifest.layouts);
  const entries = Object.entries(layouts);
  const chosen =
    entries.find(([id]) => id === "title-only") ??
    entries.find(([id]) => id === "cover") ??
    entries[0];
  const layout = chosen?.[0] ?? "default";
  const regions = record(record(chosen?.[1]).regions);
  const lines = [`--- {#s-waiting layout=${layout}}`, "# We’ll be right back"];
  for (const [name, value] of Object.entries(regions)) {
    if (!record(value).required || name === "title") continue;
    if (name === "subtitle") lines.push("## Thank you for waiting.");
    else lines.push(`::slot{name=${name}}`, "Thank you for waiting.");
  }
  return `${lines.join("\n")}\n`;
}

/** Explicit text insertion for an empty declared region; ordinary slot editing takes over. */
export function addWaitingScreenText(
  document: string,
  template: StoryTemplate,
  name: string,
) {
  const slide = parsePresentation(document).slides[0];
  if (!slide?.attributes.id) return null;
  const attributes = Object.fromEntries(
    slide.attributes.attributes.map(({ key, value }) => [key, value]),
  );
  const layout = record(
    record(template.manifest.layouts)[attributes.layout ?? ""],
  );
  const definition = record(record(layout.regions)[name]);
  if (definition.type !== "inline" && definition.type !== "blocks") return null;
  const heading = name === "title" || name === "subtitle";
  const region = name === layout.main ? null : name;
  let next = document;
  if (
    !heading &&
    region !== null &&
    !slide.regions.some((entry) => entry.name === region)
  )
    next += `\n::slot{name=${region}}\n`;
  const result = setSlotText(
    next,
    slide.attributes.id,
    heading ? name : { region },
    name === "title" ? "We’ll be right back" : "Thank you for your patience.",
  );
  return result.ok ? result.text : null;
}

export interface WaitingScreenEditorProps {
  path: string;
  source: string;
  template: StoryTemplate;
  editable: boolean;
  phone: boolean;
  onChange(source: string): void;
}

export function WaitingScreenEditor({
  path,
  source,
  template,
  editable,
  phone,
  onChange,
}: WaitingScreenEditorProps) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const document = useMemo(
    () => waitingScreenDocument(source, template.manifest),
    [source, template.manifest],
  );
  const parsed = useMemo(() => parsePresentation(document), [document]);
  const slide = parsed.slides[0];
  const attributes = Object.fromEntries(
    slide?.attributes.attributes.map(({ key, value }) => [key, value]) ?? [],
  );
  const layout = record(
    record(template.manifest.layouts)[attributes.layout ?? ""],
  );
  const artwork = Array.isArray(layout.artwork)
    ? layout.artwork.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  const emptyRegions = Object.entries(record(layout.regions)).filter(
    ([name, definition]) => {
      const type = record(definition).type;
      if (type !== "inline" && type !== "blocks") return false;
      if (name === "title" || name === "subtitle")
        return !slide?.[name]?.text.trim();
      const region = slide?.regions.find(
        (entry) => (entry.name ?? layout.main) === name,
      );
      return !region?.nodes.length;
    },
  );
  const authoredProblem = validateWaitingScreen({ source });
  const change = (next: string) => {
    if (!editable) return;
    const body = waitingScreenBody(next);
    if (body === null) {
      setRefusal(
        "Use one visible slide without presenter notes, media or linked content.",
      );
      return;
    }
    const compilation = compilePresentation(next, template.contract, null, {
      purpose: "save",
    });
    const problem = compilation.diagnostics.find(
      (entry) => entry.severity === "error",
    );
    if (problem) {
      setRefusal(problem.message);
    } else setRefusal(null);
    onChange(body);
  };
  return (
    <section
      data-slot="waiting-screen-editor"
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <p className="min-w-48 flex-1 text-caption text-muted-foreground">
          Choose a layout in the slide panel and click its text to edit. Logos
          follow the layout’s design.
        </p>
        {artwork.length ? (
          <div className="flex min-w-48 items-center gap-2">
            <Label htmlFor={`${path}-artwork`}>Artwork</Label>
            <Select
              value={attributes.artwork ?? "layout-default"}
              disabled={!editable}
              onValueChange={(value) => {
                if (!slide?.attributes.id) return;
                const result = setHeaderAttribute(
                  document,
                  slide.attributes.id,
                  "artwork",
                  value === "layout-default" ? null : value,
                );
                if (result.ok) change(result.text);
                else setRefusal(result.message);
              }}
            >
              <SelectTrigger
                id={`${path}-artwork`}
                aria-label="Waiting screen artwork"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="layout-default">Layout default</SelectItem>
                {artwork.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name.replaceAll("-", " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      {editable && !authoredProblem && emptyRegions.length ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2"
          aria-label="Add waiting screen text"
        >
          {emptyRegions.map(([name]) => (
            <Button
              key={name}
              size="sm"
              variant="outline"
              onClick={() => {
                const next = addWaitingScreenText(document, template, name);
                if (next) change(next);
              }}
            >
              Add {name.replaceAll("-", " ")}
            </Button>
          ))}
        </div>
      ) : null}
      {authoredProblem || refusal ? (
        <Alert
          variant="destructive"
          className="m-3 w-auto shrink-0"
          role="alert"
        >
          <AlertDescription>{authoredProblem ?? refusal}</AlertDescription>
        </Alert>
      ) : null}
      <div className="min-h-0 flex-1">
        <BlockPanelDockProvider>
          <SlidesPane
            path={`${path}:waiting-screen`}
            source={document}
            template={template}
            editable={editable && !authoredProblem}
            phone={phone}
            onSourceEdit={change}
            hideNotes
            isolatedStage
            filmstrip={false}
          />
        </BlockPanelDockProvider>
      </div>
    </section>
  );
}
