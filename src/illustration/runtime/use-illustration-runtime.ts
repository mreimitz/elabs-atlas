import { useEffect, useRef } from "react";
import {
  attachIllustrationRuntime,
  type IllustrationRuntimeHandle,
  type IllustrationRuntimeOptions,
} from "./attach";

const NOOP: IllustrationRuntimeHandle = { highlight() {}, dispose() {} };

/**
 * Attach the runtime to `svg` (for example from InlineIllustration's `onSvg`) for as long as it
 * is mounted. The returned handle is stable; it is a no-op while `svg` is null. Option changes
 * re-attach; hold `announce`, `label` and `onActive` stable (useCallback) to avoid that.
 */
export function useIllustrationRuntime(
  svg: SVGSVGElement | null,
  options: IllustrationRuntimeOptions = {},
): IllustrationRuntimeHandle {
  const live = useRef<IllustrationRuntimeHandle>(NOOP);
  const handle = useRef<IllustrationRuntimeHandle>({
    highlight: (ids) => live.current.highlight(ids),
    dispose: () => live.current.dispose(),
  });
  const { interactive, reducedMotion, announce, label, onActive, growth } =
    options;
  useEffect(() => {
    if (!svg) return;
    const attached = attachIllustrationRuntime(svg, {
      interactive,
      reducedMotion,
      announce,
      label,
      onActive,
      growth,
    });
    live.current = attached;
    return () => {
      attached.dispose();
      live.current = NOOP;
    };
  }, [svg, interactive, reducedMotion, announce, label, onActive, growth]);
  return handle.current;
}
