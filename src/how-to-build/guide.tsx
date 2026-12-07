import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { ArrowLeft, ArrowRight, Maximize, Plug } from "lucide-react";
import { useId, useRef, useState } from "react";
import { kindIcon } from "../managed/asset-kinds";
import { navigate } from "../routes/use-hash";
import { PHONE_SHEET_CLASS } from "../shell/dialog-sizes";
import { focusSoon } from "../shell/focus";
import {
  GUIDE_EXAMPLES,
  GUIDE_SHOWCASES,
  guideExample,
  guidePreviewUrl,
  type GuideExample,
  type GuidePreview,
} from "./catalogue";
import { GuidePrompt } from "./prompt-pane";

const LABELS = {
  guide: "How to build",
  title: "Build something worth showing",
  intro:
    "Explore finished Atlas work and give your agent the prompt to make your own.",
  home: "Go to Home",
  connect: "Connect agent",
  types: "All asset types",
  other: "More finished examples",
  fictional: "Fictional scenario",
  reference: "Related Atlas preview",
  noImage: "Use the prompt to create this example in Atlas.",
  openStory: "Explore Story",
  enlarge: "Enlarge screenshot",
} as const;

function RecipeImage({
  preview,
  className,
  thumbnail,
}: {
  preview: GuidePreview;
  className?: string;
  thumbnail?: boolean;
}) {
  return (
    <img
      src={guidePreviewUrl(preview)}
      alt={thumbnail ? "" : preview.alt}
      loading={thumbnail ? "lazy" : undefined}
      decoding="async"
      className={className}
    />
  );
}

function PreviewViewer({
  example,
  start,
  open,
  close,
}: {
  example: GuideExample;
  start: number;
  open: boolean;
  close: () => void;
}) {
  const [index, setIndex] = useState(start);
  const [inDetour, setInDetour] = useState(false);
  const detour = index === 1 ? example.detour : undefined;
  const preview = inDetour && detour ? detour : example.previews[index];
  if (!preview) return null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        aria-describedby={undefined}
        className={cn(
          "flex h-[90dvh] w-[90vw] max-w-none flex-col",
          PHONE_SHEET_CLASS,
        )}
      >
        <DialogHeader className="pe-8">
          <DialogTitle>{example.title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-1 items-center justify-center">
          <RecipeImage
            preview={preview}
            className="max-h-full max-w-full object-contain"
          />
        </DialogBody>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={index === 0 || inDetour}
            onClick={() => setIndex(index - 1)}
          >
            <ArrowLeft aria-hidden="true" /> Previous
          </Button>
          <Text variant="caption" tone="muted" role="status">
            {preview.name}
            {!inDetour && ` · ${index + 1} of ${example.previews.length}`}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            disabled={inDetour || index === example.previews.length - 1}
            onClick={() => setIndex(index + 1)}
          >
            Next <ArrowRight aria-hidden="true" />
          </Button>
          {detour && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setInDetour(!inDetour)}
            >
              {inDetour ? "Return to Evidence" : "See corridor checklist"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ExampleResult({ example }: { example: GuideExample }) {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const preview = example.previews[index];
  if (!preview) {
    const Icon = kindIcon(example.kind);
    return (
      <div className="flex min-h-56 flex-col items-center justify-center gap-3 bg-surface-muted p-6 text-center">
        <Icon className="size-8 text-muted-foreground" aria-hidden="true" />
        <Text>{LABELS.noImage}</Text>
      </div>
    );
  }
  return (
    <figure className="min-w-0 overflow-hidden rounded-control border border-border bg-card">
      <div className="aspect-video bg-surface-muted">
        <RecipeImage preview={preview} className="size-full object-contain" />
      </div>
      <figcaption className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 px-3 py-1">
        <Text variant="caption" tone="muted">
          {preview.reference
            ? LABELS.reference
            : `Atlas ${example.kindLabel} · ${LABELS.fictional}`}
        </Text>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={LABELS.enlarge}
            aria-label={LABELS.enlarge}
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setExpanded(index);
            }}
          >
            <Maximize aria-hidden="true" />
          </Button>
          {example.id === "rail" && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={(event) => {
                trigger.current = event.currentTarget;
                setExpanded(0);
              }}
            >
              {LABELS.openStory}
              <ArrowRight aria-hidden="true" />
            </Button>
          )}
        </div>
      </figcaption>
      {example.previews.length > 1 && (
        <div
          role="group"
          aria-label="Example views"
          className="grid grid-cols-2 gap-2 border-t border-border bg-surface-muted p-2 sm:grid-cols-4"
        >
          {example.previews.map((view, at) => (
            <button
              key={view.file}
              type="button"
              aria-pressed={at === index}
              className={cn(
                "flex min-h-11 min-w-0 items-center gap-2 overflow-hidden rounded-control bg-card pe-2 text-start text-caption focus-ring-inset",
                at === index && "ring-1 ring-inset ring-primary",
              )}
              onClick={() => setIndex(at)}
            >
              <RecipeImage
                preview={view}
                thumbnail
                className="aspect-video w-2/5 object-cover"
              />
              <span>{view.name}</span>
            </button>
          ))}
        </div>
      )}
      {expanded !== null && (
        <PreviewViewer
          example={example}
          start={expanded}
          open
          close={() => {
            setExpanded(null);
            focusSoon(() => trigger.current);
          }}
        />
      )}
    </figure>
  );
}

function ExampleChoices({
  examples,
  selected,
  select,
}: {
  examples: GuideExample[];
  selected: string;
  select: (id: string) => void;
}) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {examples.map((example) => {
        const Icon = kindIcon(example.kind);
        const preview = example.previews[0];
        return (
          <li key={example.id}>
            <button
              type="button"
              aria-current={example.id === selected ? "true" : undefined}
              className="flex min-h-14 w-full items-center gap-3 border-t border-border bg-card p-2 text-start hover:bg-surface-muted focus-ring-inset"
              onClick={() => select(example.id)}
            >
              {preview ? (
                <RecipeImage
                  preview={preview}
                  thumbnail
                  className="aspect-video w-20 shrink-0 bg-surface-muted object-contain"
                />
              ) : (
                <Icon
                  className="size-5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              )}
              <span>
                <Text
                  as="span"
                  variant="caption"
                  tone="muted"
                  className="block"
                >
                  {example.kindLabel}
                </Text>
                <span className="text-body font-semibold">{example.title}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function GuideBody({
  example,
  select,
}: {
  example: GuideExample;
  select: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const indexId = useId();
  const featured = [
    "rail-chart",
    "orbit-payload",
    "repair-teardown",
    "repair-project",
  ];
  const related = GUIDE_EXAMPLES.filter(
    ({ id, group }) =>
      id !== example.id && (group === example.group || featured.includes(id)),
  );
  function choose(id: string) {
    select(id);
    setAll(false);
    focusSoon(() => heading.current);
  }
  return (
    <div className="mx-auto w-full max-w-[82rem] px-4 py-5 sm:px-6 sm:py-8">
      <h1 className="text-balance text-display font-semibold">
        {LABELS.title}
      </h1>
      <Text tone="muted" className="mt-2">
        {LABELS.intro}
      </Text>
      <div className="my-5 flex flex-wrap items-center gap-x-4 border-b border-border">
        <div
          role="group"
          aria-label="Showcases"
          className="flex flex-wrap gap-x-2 sm:gap-x-3"
        >
          {GUIDE_SHOWCASES.map(({ id, label, lead }) => (
            <button
              key={id}
              type="button"
              aria-pressed={example.group === id}
              className={cn(
                "min-h-11 border-b-2 border-transparent px-1 text-caption focus-ring-inset sm:text-body",
                example.group === id && "border-primary font-semibold",
              )}
              onClick={() => choose(lead)}
            >
              {label}
            </button>
          ))}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="ms-auto"
          aria-expanded={all}
          aria-controls={indexId}
          onClick={() => setAll(!all)}
        >
          {LABELS.types}
        </Button>
      </div>
      <section
        id={indexId}
        aria-label={LABELS.types}
        hidden={!all}
        className="mb-6"
      >
        {all && (
          <ExampleChoices
            examples={GUIDE_EXAMPLES}
            selected={example.id}
            select={choose}
          />
        )}
      </section>
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-title font-semibold focus-ring"
      >
        {example.title}
      </h2>
      <Text tone="muted" className="mt-1">
        {example.description}
      </Text>
      <div className="@container/guide mt-4">
        <div className="grid items-start gap-4 @min-[52rem]/guide:grid-cols-[minmax(0,2.25fr)_minmax(19rem,1fr)]">
          <ExampleResult key={example.id} example={example} />
          <div>
            <GuidePrompt key={example.id} text={example.prompt} />
            <Text variant="caption" tone="muted" className="mt-3 px-1">
              <strong>Make it yours.</strong> Swap in your audience, the outcome
              you need and the facts you have.
            </Text>
          </div>
        </div>
      </div>
      <section aria-label={LABELS.other} className="mt-6">
        <h2 className="mb-2 text-subtitle font-semibold">{LABELS.other}</h2>
        <ExampleChoices
          examples={related}
          selected={example.id}
          select={choose}
        />
      </section>
    </div>
  );
}

function ConnectButton({ connect }: { connect: () => void }) {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={connect}>
      <Plug aria-hidden="true" />
      {LABELS.connect}
    </Button>
  );
}

function goToConnect() {
  navigate({ kind: "settings", tab: "mcp" });
}

export function HowToBuildPage({ exampleId }: { exampleId?: string }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex min-h-12 items-center justify-end gap-2 border-b border-border bg-card px-4 sm:px-6">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate({ kind: "home" })}
        >
          {LABELS.home}
        </Button>
        <ConnectButton connect={goToConnect} />
      </div>
      <main className="min-h-0 flex-1 overflow-auto">
        <GuideBody
          example={guideExample(exampleId)}
          select={(id) =>
            navigate({ kind: "managed", view: "how-to-build", example: id })
          }
        />
      </main>
    </div>
  );
}

export function HowToBuildDialog({
  close,
  connect,
}: {
  close: () => void;
  connect: () => void;
}) {
  const [selected, setSelected] = useState("rail");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className={cn(
          "flex h-[80dvh] max-h-[80dvh] w-[80vw] max-w-none flex-col gap-0 overflow-hidden bg-background p-0",
          PHONE_SHEET_CLASS,
        )}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader className="flex min-h-12 flex-row items-center justify-between gap-2 border-b border-border bg-card ps-4 pe-12 sm:ps-6">
          <DialogTitle className="text-body">{LABELS.guide}</DialogTitle>
          <ConnectButton connect={connect} />
        </DialogHeader>
        <DialogBody className="min-h-0 flex-1 overflow-auto p-0">
          <GuideBody example={guideExample(selected)} select={setSelected} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
