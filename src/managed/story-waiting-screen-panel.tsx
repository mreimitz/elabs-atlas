/** A story override uses the document's existing source, undo, autosave and permissions. */
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
} from "@elabs-ai/components-ui";
import { useRef, useState, useSyncExternalStore } from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { DialogShell } from "../shell/dialog-shell";
import { popTopLayer } from "../shell/layer-stack";
import {
  setWaitingScreen,
  removeWaitingScreen,
} from "../spec/story-waiting-screen-edit.mjs";
import { waitingScreenSource } from "../../server/managed/story-waiting.mjs";
import {
  WaitingScreenEditor,
  waitingScreenStarter,
} from "../story-editor/waiting-screen-editor";
import { useStoryTemplate } from "../story-editor/template-load";

const phoneQuery = "(max-width: 639px)";
const subscribePhone = (changed: () => void) => {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
};
const phoneSnapshot = () => window.matchMedia(phoneQuery).matches;

export function StoryWaitingScreenPanel({
  documentId,
  text,
  onChange,
  readOnly,
}: {
  documentId: string;
  text: string;
  onChange(text: string): void;
  readOnly: boolean;
}) {
  const phone = useSyncExternalStore(
    subscribePhone,
    phoneSnapshot,
    () => false,
  );
  const ownTemplate = useStoryTemplate(text);
  // Always resolve the tenant default separately, even when this story names another design.
  const globalTemplate = useStoryTemplate("");
  const data = parsePresentation(text).frontMatter?.data;
  const read =
    data && typeof data === "object" ? data.waitingScreen : undefined;
  const custom = read !== undefined;
  const source = waitingScreenSource(read);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const template = custom ? ownTemplate : globalTemplate;
  const inherited =
    globalTemplate.status === "ready"
      ? waitingScreenSource(globalTemplate.template.manifest.waitingScreen)
      : null;
  const current = custom ? source : inherited;
  const apply = (next: string | null) => {
    if (readOnly) return false;
    const result =
      next === null
        ? removeWaitingScreen(text, { read })
        : setWaitingScreen(text, { source: next, read });
    if (!result.ok) {
      setProblem(
        result.detail ??
          "The waiting screen changed meanwhile. Reopen Properties and try again.",
      );
      return false;
    }
    setProblem(null);
    onChange(result.text);
    return true;
  };
  const customize = () => {
    if (readOnly || ownTemplate.status !== "ready") return;
    if (apply(waitingScreenStarter(ownTemplate.template))) setOpen(true);
  };
  return (
    <section
      data-slot="story-waiting-screen-panel"
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-body font-semibold">Waiting screen</h3>
        <Badge variant="outline">
          {custom ? "Story override" : "Atlas default"}
        </Badge>
      </div>
      <p className="text-caption text-muted-foreground">
        {custom
          ? "This story shows its own waiting screen while you prepare the next slide."
          : "This story follows the shared waiting screen maintained in Design."}
      </p>
      {problem || (custom && !source) ? (
        <Alert variant="destructive">
          <AlertDescription>
            {problem ??
              "This waiting screen cannot be read. Fix it in Source or use the Atlas default."}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          ref={opener}
          variant="outline"
          size="sm"
          onClick={() => setOpen(true)}
          disabled={template.status !== "ready" || (custom && !source)}
        >
          {custom && !readOnly
            ? "Edit waiting screen"
            : "Preview waiting screen"}
        </Button>
        {!readOnly ? (
          custom ? (
            <Button variant="ghost" size="sm" onClick={() => apply(null)}>
              Use Atlas default
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={ownTemplate.status !== "ready"}
              onClick={customize}
            >
              Customize for this story
            </Button>
          )
        ) : null}
      </div>
      {template.status === "failed" ? (
        <p role="status" className="text-caption text-muted-foreground">
          {template.message}
        </p>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogShell
          ref={dialog}
          onEscapeKeyDown={(event) => {
            // A slot editor inside this modal is above its dialog, not behind it.
            const slot = dialog.current?.querySelector<HTMLElement>(
              '[data-slot="story-slot-editor"]',
            );
            if (slot) popTopLayer(event, slot);
          }}
          size="xl"
          variant="read-only"
          title={custom ? "Story waiting screen" : "Atlas waiting screen"}
          description={
            custom
              ? "Changes save with this story. Resume presenting explicitly when you are ready."
              : "The shared waiting screen applies to every story without an override."
          }
          className="h-[85dvh]"
          bodyClassName="flex min-h-0 flex-1 flex-col p-0!"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          {template.status === "ready" && current ? (
            <WaitingScreenEditor
              path={`story:${documentId}`}
              source={current}
              template={template.template}
              editable={custom && !readOnly}
              phone={phone}
              onChange={apply}
            />
          ) : (
            <div
              data-slot="waiting-screen-fallback-preview"
              className="grid min-h-64 flex-1 place-items-center rounded-lg bg-muted p-8 text-center"
            >
              <div>
                <p className="text-title font-semibold">We’ll be right back</p>
                <p className="mt-2 text-body text-muted-foreground">
                  Thank you for your patience.
                </p>
              </div>
            </div>
          )}
        </DialogShell>
      </Dialog>
    </section>
  );
}
