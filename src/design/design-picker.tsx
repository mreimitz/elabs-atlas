/**
 * DG-322: the design picker (concept §5.2), in its two places. The story chooser's "New story"
 * dialog lists every story design with the admin-marked default preselected; Properties › Design
 * names the design and theme a story uses, whether it follows the latest version or is pinned,
 * and lets the author switch, compare or open the design.
 */
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  SegmentedField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  cn,
} from "@elabs-ai/components-ui";
import { ExternalLink, GitCompare, Info, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { ROLES, STORY_DESIGNS, THEMES } from "./design-fixtures";
import { plural, shortVersion, themeVariables } from "./design-model";
import { DesignBar, useDesignView, useReturnFocus } from "./design-shared";
import { SlideThumbnail } from "./theme-preview";

function themeLabel(name: string) {
  return THEMES.find((theme) => theme.name === name)?.label ?? name;
}
function themeVersion(name: string) {
  return shortVersion(
    THEMES.find((theme) => theme.name === name)?.version ?? "1.0.0",
  );
}

/** The New story dialog's design choice (the default preselected). */
function NewStoryDialog({
  open,
  onOpenChange,
  onCreate,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (design: string, title: string) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { state } = useDesignView();
  const fallback =
    STORY_DESIGNS.find((design) => design.isDefault)?.name ??
    STORY_DESIGNS[0]?.name ??
    "";
  const [choice, setChoice] = useState(fallback);
  const [title, setTitle] = useState("Q4 business review");
  const thumbnails = useMemo(
    () =>
      Object.fromEntries(
        STORY_DESIGNS.map((design) => [
          design.name,
          themeVariables(ROLES, THEMES, design.theme, "light"),
        ]),
      ),
    [],
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-2xl"
        data-dialog="new-story"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>New story</DialogTitle>
          <DialogDescription>
            Pick the design its slides start from. You can switch later in
            Properties.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-story-title">Title</Label>
            <Input
              id="new-story-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-body font-medium text-foreground">
              Story design
            </legend>
            {state === "loading" ? (
              <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
                <Skeleton className="aspect-[16/11] w-full" />
                <Skeleton className="aspect-[16/11] w-full" />
              </div>
            ) : state === "error" ? (
              <Alert variant="destructive">
                <Info aria-hidden="true" />
                <AlertTitle>The story designs did not load</AlertTitle>
                <AlertDescription>
                  The story starts with the default design; you can pick another
                  later.
                </AlertDescription>
              </Alert>
            ) : (
              <RadioGroup
                value={choice}
                onValueChange={setChoice}
                className="grid gap-3 sm:grid-cols-2"
                aria-label="Story design"
              >
                {STORY_DESIGNS.map((design) => {
                  const selected = choice === design.name;
                  const id = `design-choice-${design.name}`;
                  return (
                    <Label
                      key={design.name}
                      htmlFor={id}
                      data-design-choice={design.name}
                      className={cn(
                        "flex cursor-pointer flex-col gap-2 rounded-sm border p-2 font-normal",
                        selected
                          ? "border-primary bg-muted/60"
                          : "border-border hover:bg-muted/40",
                      )}
                    >
                      <SlideThumbnail
                        variables={thumbnails[design.name] ?? {}}
                        label={`${design.label} cover`}
                        className="rounded-sm border border-border"
                      />
                      <span className="flex items-start gap-2">
                        <RadioGroupItem
                          id={id}
                          value={design.name}
                          className="mt-0.5"
                        />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span
                            className="flex min-h-[1.375rem] items-center gap-2 text-body font-medium text-foreground"
                            data-picker-name=""
                          >
                            {design.label}
                            {design.isDefault ? (
                              <Badge variant="secondary">Default</Badge>
                            ) : null}
                          </span>
                          <span className="text-caption text-muted-foreground">
                            {plural(
                              design.model.layouts.length,
                              "layout",
                              "layouts",
                            )}{" "}
                            · Theme {themeLabel(design.theme)}
                          </span>
                        </span>
                      </span>
                    </Label>
                  );
                })}
              </RadioGroup>
            )}
          </fieldset>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => onCreate(choice, title)}
            disabled={!title.trim()}
          >
            Create story
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Properties › Design: what a story uses, follow or pin, switch, compare, open. */
function DesignProperties({
  design,
  onDesign,
}: {
  design: string;
  onDesign: (name: string) => void;
}) {
  const { navigate, state } = useDesignView();
  const current =
    STORY_DESIGNS.find((entry) => entry.name === design) ?? STORY_DESIGNS[0];
  const [follow, setFollow] = useState(state === "readonly" ? "pin" : "follow");
  const compareFocus = useReturnFocus();
  const [compareOpen, setCompareOpen] = useState(false);
  if (!current) return null;
  const version = shortVersion(current.version);
  const variables = themeVariables(ROLES, THEMES, current.theme, "light");
  const readOnly = state === "readonly" || state === "restricted";
  return (
    <section
      aria-labelledby="design-properties-title"
      data-panel="design-properties"
      className="flex w-full max-w-sm flex-col gap-4 rounded-md border border-border bg-background p-4"
    >
      <h2
        id="design-properties-title"
        className="text-subtitle text-foreground"
      >
        Design
      </h2>
      <SlideThumbnail
        variables={variables}
        label={`${current.label} cover`}
        className="rounded-sm border border-border"
      />
      <p className="text-body text-foreground" data-design-line="">
        <span className="font-medium">
          {current.label} {version}
        </span>
        <span className="text-muted-foreground">
          {" "}
          · Theme {themeLabel(current.theme)} {themeVersion(current.theme)}{" "}
          ·{" "}
        </span>
        <span className="text-muted-foreground">
          {follow === "follow" ? "following latest" : `pinned to ${version}`}
        </span>
      </p>
      {readOnly ? (
        <p className="text-caption text-muted-foreground">
          Only the story’s editors can change its design.
        </p>
      ) : (
        <>
          <SegmentedField
            label="Versions"
            options={[
              { value: "follow", label: "Follow latest" },
              { value: "pin", label: `Pin ${version}` },
            ]}
            value={follow}
            onValueChange={setFollow}
            size="sm"
          />
          <p className="-mt-2 text-caption text-muted-foreground">
            {follow === "follow"
              ? "New published versions apply the next time the story opens."
              : `The story keeps ${version} until you choose another version.`}
          </p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="switch-design">Switch design</Label>
            <Select value={current.name} onValueChange={onDesign}>
              <SelectTrigger id="switch-design" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STORY_DESIGNS.map((entry) => (
                  <SelectItem key={entry.name} value={entry.name}>
                    {entry.label} {shortVersion(entry.version)}
                    {entry.isDefault ? " (default)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            compareFocus.remember();
            setCompareOpen(true);
          }}
        >
          <GitCompare aria-hidden="true" />
          Compare with latest
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => navigate({ surface: "story", name: current.name })}
        >
          <ExternalLink aria-hidden="true" />
          Open design
        </Button>
      </div>
      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent
          className="sm:max-w-2xl"
          onCloseAutoFocus={compareFocus.onCloseAutoFocus}
        >
          <DialogHeader>
            <DialogTitle>Compare {version} with the latest version</DialogTitle>
            <DialogDescription>
              {follow === "follow"
                ? `This story already follows the latest version, ${version}.`
                : `The story is pinned to ${version}. The latest version is ${version}; nothing differs.`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            {[`This story (${version})`, `Latest (${version})`].map((label) => (
              <figure key={label} className="m-0 flex flex-col gap-1.5">
                <figcaption className="text-caption text-muted-foreground">
                  {label}
                </figcaption>
                <SlideThumbnail
                  variables={variables}
                  label={label}
                  className="rounded-sm border border-border"
                />
              </figure>
            ))}
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => setCompareOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** The picker surface: both places side by side on fixture data. */
export function DesignPicker() {
  const { state } = useDesignView();
  const [open, setOpen] = useState(false);
  const newFocus = useReturnFocus();
  const [design, setDesign] = useState("corporate");
  const [created, setCreated] = useState<string | null>(null);
  const trail = [
    { label: "Design", route: { surface: "overview" as const } },
    { label: "Design picker" },
  ];
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-surface="picker"
      data-state={state}
    >
      <DesignBar trail={trail} />
      <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-4 md:p-6">
        <section
          aria-labelledby="picker-chooser"
          className="flex flex-col gap-3"
        >
          <h2 id="picker-chooser" className="text-subtitle text-foreground">
            In the story chooser
          </h2>
          <p className="max-w-prose text-body text-muted-foreground">
            A new story starts from the default design. The author can pick
            another before the first slide exists.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                newFocus.remember();
                setOpen(true);
              }}
              data-action="new-story"
            >
              <Plus aria-hidden="true" />
              New story
            </Button>
            {created ? (
              <span
                className="text-caption text-muted-foreground"
                role="status"
              >
                {created}
              </span>
            ) : null}
          </div>
        </section>
        <section
          aria-labelledby="picker-properties"
          className="flex flex-col gap-3"
        >
          <h2 id="picker-properties" className="text-subtitle text-foreground">
            In Properties › Design
          </h2>
          <DesignProperties design={design} onDesign={setDesign} />
        </section>
      </div>
      <NewStoryDialog
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={newFocus.onCloseAutoFocus}
        onCreate={(choice, title) => {
          setOpen(false);
          setDesign(choice);
          const label =
            STORY_DESIGNS.find((entry) => entry.name === choice)?.label ??
            choice;
          setCreated(`"${title}" would open with ${label}.`);
        }}
      />
    </div>
  );
}
