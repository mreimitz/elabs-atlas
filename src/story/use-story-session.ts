import { useEffect, useLayoutEffect, useMemo } from "react";
import { parseRoute, useRoute } from "../routes/use-hash";
import { useLens } from "../shell/lens-store";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import { storyActions, storyStore } from "./story-store";

/** Source identity is content, not compile object identity (hash changes can recompile). */
/**
 * `hosted` (DG-290, RS-26 study 5): a story scene hosts the canvas and its controller owns the
 * steps and the URL, so the session neither ends the walkthrough because the route is not this
 * diagram's own nor listens to the hash; `&step` reads and writes stop (`storyActions.host`).
 */
export function useStorySession(
  path: string | null,
  source: string,
  view: ArchCompileView | null | undefined,
  hosted = false,
) {
  const route = useRoute();
  const target = useLens((s) => s.target);
  const story = view?.story;
  const sourceKey = useMemo(
    () => `${path ?? ""}\n${source}\n${JSON.stringify(story)}`,
    [path, source, story],
  );
  // Declared before `bind`, so a hosted first bind already takes no `&step` from the URL.
  useLayoutEffect(() => (hosted ? storyActions.host() : undefined), [hosted]);
  useLayoutEffect(() => {
    if (story) storyActions.bind(sourceKey, path, story);
  }, [sourceKey, path, story]);
  const available =
    route.kind === "doc" &&
    (route.path === path || route.path === null) &&
    !route.into?.length;
  useLayoutEffect(() => {
    if (hosted) return;
    if (!available || target !== "technical") {
      const pendingPlay = storyStore.get().pendingPlay;
      storyActions.end();
      if (available && pendingPlay && target === "technical")
        storyActions.requestTechnical();
    }
  }, [available, target, hosted]);
  useEffect(() => {
    if (hosted) return;
    const onHash = () => {
      const next = parseRoute(window.location.hash);
      if (
        next.kind !== "doc" ||
        next.path !== path ||
        next.into?.length ||
        next.lens === "visual"
      ) {
        storyActions.end();
        return;
      }
      const index = next.step === undefined ? null : next.step - 1;
      if (index === null || !storyStore.get().story.steps[index])
        storyActions.end();
      else if (index !== storyStore.get().index) storyActions.go(index);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [path, hosted]);
}
