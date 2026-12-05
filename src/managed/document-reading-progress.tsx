import { useEffect, useState, type RefObject } from "react";
import { Progress } from "@elabs-ai/components-ui";
import {
  OUTLINE_LABELS,
  railFoot,
  readProgress,
} from "./document-web/web-outline";

const SCROLLER =
  '[data-slot="markdown-preview"], [data-slot="paged-view-desk"]';
const CONTENT =
  '[data-slot="documentation-prose"], [data-slot="paged-view-sheets"]';

export const DOCUMENT_PROGRESS_LABELS = { progress: "Reading progress" };

/** One footer for either reader layout and either panel tab. Its value is real scroll position. */
export function DocumentReadingProgress({
  page,
  words,
  active,
}: {
  page: RefObject<HTMLElement | null>;
  words: number;
  active: boolean;
}) {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const root = page.current;
    if (!root || !active) return;
    let frame = 0;
    const observed = new Set<Element>();
    const measure = () => {
      frame = 0;
      const scroller = root.querySelector<HTMLElement>(SCROLLER);
      setProgress(scroller ? readProgress(scroller) : 0);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    const refresh = () => {
      const next = new Set<Element>([
        root,
        ...root.querySelectorAll(`${SCROLLER}, ${CONTENT}`),
      ]);
      for (const element of observed) {
        if (!next.has(element)) {
          resize.unobserve(element);
          observed.delete(element);
        }
      }
      for (const element of next) {
        if (!observed.has(element)) {
          resize.observe(element);
          observed.add(element);
        }
      }
      schedule();
    };
    const mutation = new MutationObserver(refresh);
    mutation.observe(root, { childList: true, subtree: true });
    root.addEventListener("scroll", schedule, { capture: true, passive: true });
    refresh();
    return () => {
      root.removeEventListener("scroll", schedule, { capture: true });
      mutation.disconnect();
      resize.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [page, active]);
  const foot = railFoot(words, progress);
  return (
    <footer data-slot="document-reading-progress" hidden={!active}>
      <Progress
        value={foot.percent}
        aria-label={DOCUMENT_PROGRESS_LABELS.progress}
        aria-valuetext={OUTLINE_LABELS.read(foot.percent)}
        data-slot="document-reading-track"
      />
      <p data-slot="document-reading-status">
        <span>{OUTLINE_LABELS.read(foot.percent)} </span>
        <span>
          {foot.left > 0 ? OUTLINE_LABELS.left(foot.left) : OUTLINE_LABELS.done}
        </span>
      </p>
    </footer>
  );
}
