/**
 * DG-295 test harness: the Readiness panel in the shipped `StoryStudio` shell (a `panels`
 * extension, opened on its tab) and, with `phone=1`, the same list in its full-height phone
 * sheet over the phone studio. The readiness endpoint is stubbed: every check takes the next
 * answer of the `report` queue (the last one repeats), so a re-check after a fix can read a
 * different report. Served by scripts/tests/story-readiness-browser.mjs.
 *
 * Query: `theme=light|dark`, `phone=1`, `report=<name>[,<name>…]` with names `every`, `after`
 * (after the demo's new-tab switch), `clean`, `restricted`, `many` (seven routes, long names) and
 * `fail` (the endpoint answers 503); `delay=<ms>` sets how long a check takes (150 ms).
 *
 * `harness.text()` is the source the page holds; `harness.checks` counts checks, `harness.applied`
 * holds the operations the new-tab fix asked for, `harness.events` the order of saves and checks,
 * `harness.opened` the scenes the phone sheet opened, `harness.outline` the times it asked for the
 * outline, `harness.previews` the previews.
 *
 * The demo's new-tab switch is the real story operation (DG-622: `setSceneEntry` with
 * `open: "tab"`), applied through the shell's dispatcher, so the page's text gains `open: tab`.
 * The stubbed save (`saved`) takes 300 ms and records itself, so the order of `events` proves the
 * re-check waits for the save.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ManagedApiError } from "../../../src/managed/client";
import type { StoryReadiness } from "../../../src/managed/story-readiness-client";
import type { StudioContext } from "../../../src/story-studio/extensions";
import {
  readinessPanel,
  StudioReadinessSheet,
  type ReadinessPanelOptions,
} from "../../../src/story-studio/readiness-panel";
import { StoryStudio } from "../../../src/story-studio/story-studio";
import { readStudio } from "../../../src/story-studio/studio-model";
import { studioActions } from "../../../src/story-studio/studio-store";
import {
  AFTER_NEW_TAB,
  CLEAN,
  EVERY,
  MANY_ROUTES,
  READINESS_TEXT,
  RESTRICTED_ONLY,
  STORY_ID,
} from "./readiness-fixtures";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const PATH = "/stories/harness-readiness";

const REPORTS: Record<string, StoryReadiness | "fail"> = {
  every: EVERY,
  after: AFTER_NEW_TAB,
  clean: CLEAN,
  restricted: RESTRICTED_ONLY,
  many: MANY_ROUTES,
  fail: "fail",
};
// How long the stubbed check takes, so the checking state can be seen (ms).
const delay = Number(params.get("delay") ?? 150);
const queue = (params.get("report") ?? "every")
  .split(",")
  .map((name) => REPORTS[name] ?? EVERY);

const applied: unknown[] = [];
const events: string[] = [];
const opened: string[] = [];
const previews: number[] = [];
let outline = 0;
let checks = 0;
let current = READINESS_TEXT;
const harness = {
  text: () => current,
  applied,
  events,
  opened,
  previews,
  get outline() {
    return outline;
  },
  get checks() {
    return checks;
  },
};
(window as unknown as { harness: unknown }).harness = harness;

const options: ReadinessPanelOptions = {
  storyId: STORY_ID,
  async fetchReport(storyId, view, signal) {
    const answer = queue[Math.min(checks, queue.length - 1)] ?? EVERY;
    checks += 1;
    events.push("check");
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (storyId !== STORY_ID || view !== "revision-live")
      throw new Error(`Unexpected check ${storyId} ${view}`);
    if (answer === "fail")
      throw new ManagedApiError(
        503,
        "service-unavailable",
        "Service unavailable.",
      );
    return { ...answer, checkedAt: new Date().toISOString() };
  },
  sourceHref: (id) => `/stories/${id}`,
  preview: () => previews.push(Date.now()),
  newTab: (sceneId) => [{ op: "setSceneEntry", id: sceneId, open: "tab" }],
  async saved() {
    await new Promise((resolve) => setTimeout(resolve, 300));
    events.push("saved");
  },
  showOutline: () => {
    outline += 1;
  },
};

const extensions = { panels: [readinessPanel(options)] };
if (!phone) studioActions.setPanel(PATH, "readiness");

function PhoneSheet({ text }: { text: string }) {
  const [open, setOpen] = useState(true);
  const context: StudioContext = {
    path: PATH,
    text,
    model: readStudio(text),
    editable: true,
    selection: null,
    apply(operations) {
      applied.push(...operations);
      return true;
    },
    propose: () => false,
    select() {},
    open: (id) => opened.push(id),
    announce() {},
  };
  return (
    <StudioReadinessSheet
      context={context}
      options={options}
      open={open}
      onOpenChange={setOpen}
    />
  );
}

function Harness() {
  const [text, setText] = useState(READINESS_TEXT);
  return (
    <>
      <StoryStudio
        path={PATH}
        text={text}
        onSourceEdit={(next) => {
          current = next;
          setText(next);
        }}
        editable
        phone={phone}
        extensions={extensions}
      />
      {phone ? <PhoneSheet text={text} /> : null}
    </>
  );
}

// The shell applies through the dispatcher; the new-tab fix's operations are recorded on the way.
const realApply = studioActions.apply.bind(studioActions);
studioActions.apply = ((path, text, operations, label, write, done) => {
  if (operations.some((op) => op.op === "setSceneEntry" && "open" in op))
    applied.push(...operations);
  return realApply(path, text, operations, label, write, done);
}) as typeof studioActions.apply;

createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <Harness />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
