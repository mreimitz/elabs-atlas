/**
 * The "Waiting screen" part of a story's Properties: its words and its controls. The panel draws it
 * with its handlers; the window draws the same part without them while the panel's code (the slide
 * editor) loads, so the window has its full size from its first frame. A control without its handler
 * is disabled. In the eager graph with nothing heavy.
 */
import type { ReactNode, Ref } from "react";
import { Badge, Button } from "@elabs-ai/components-ui";
import { storyFrontMatter } from "../../server/managed/story-envelope.mjs";

export function StoryWaitingScreenSection({
  custom,
  readOnly,
  loading = false,
  opener,
  onOpen,
  onUseDefault,
  onCustomize,
  notice,
  children,
}: {
  /** The story has its own waiting screen. */
  custom: boolean;
  readOnly: boolean;
  loading?: boolean;
  opener?: Ref<HTMLButtonElement>;
  onOpen?: (() => void) | undefined;
  onUseDefault?: (() => void) | undefined;
  onCustomize?: (() => void) | undefined;
  /** Between the words and the controls: what is wrong. */
  notice?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      data-slot="story-waiting-screen-panel"
      aria-busy={loading || undefined}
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
      {notice}
      <div className="flex flex-wrap gap-2">
        <Button
          ref={opener}
          variant="outline"
          size="sm"
          onClick={onOpen}
          disabled={!onOpen}
        >
          {custom && !readOnly
            ? "Edit waiting screen"
            : "Preview waiting screen"}
        </Button>
        {!readOnly ? (
          custom ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onUseDefault}
              disabled={!onUseDefault}
            >
              Use Atlas default
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={onCustomize}
              disabled={!onCustomize}
            >
              Customize for this story
            </Button>
          )
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Whether the story's front matter sets a waiting screen of its own. */
function setsWaitingScreen(text: string): boolean {
  try {
    const data = storyFrontMatter(text)?.document.toJS() as unknown;
    return (
      data !== null &&
      typeof data === "object" &&
      (data as Record<string, unknown>).waitingScreen !== undefined
    );
  } catch {
    return false;
  }
}

/** The part while the panel's code loads: every row in its final place, from what the text says. */
export function StoryWaitingScreenLoading({
  text,
  readOnly,
}: {
  text: string;
  readOnly: boolean;
}) {
  return (
    <StoryWaitingScreenSection
      custom={setsWaitingScreen(text)}
      readOnly={readOnly}
      loading
    />
  );
}
