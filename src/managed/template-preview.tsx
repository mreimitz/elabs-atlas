/**
 * DG-222 hardened check 7: the template asset's preview, shown where every text asset shows its
 * preview (`markdown-document-workspace.tsx`): alone in view mode, beside the source while
 * editing. It draws every layout with sample content on every surface the layout allows and
 * every primitive on every surface that can hold primitives, from the manifest the page holds
 * (`template-preview-model.ts`).
 *
 * The slides are one static page (the generated stylesheet stack inline, no script) in a
 * sandboxed frame: the stack's own `:root` tokens and layers cannot reach the app, nor the app's
 * styles the slides. The frame may not run script (`sandbox` without `allow-scripts`); it keeps
 * the page's origin only so the catalog's artwork files load under both content security
 * policies. The frame is drawn at canvas size and scaled to the pane's width; the pane scrolls
 * (a tab stop, so the keyboard scrolls it). Read-only: nothing here writes.
 */
import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StatePanel } from "@elabs-ai/components-ui";
import {
  TEMPLATE_PREVIEW_LABELS as t,
  iconFileUrl,
  sampleIconRef,
  templateIconInventory,
  templateOf,
  templatePreviewPage,
} from "./template-preview-model";
import { baseLineIconText, storyIconText } from "./story-icon-text";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";

/** The SVG text of the sample icon: undefined while it is read, null when it cannot be. */
function useIconSvg(
  ref: string | null,
  manifest: TemplateManifest | null,
): string | null | undefined {
  const [state, setState] = useState<{
    ref: string | null;
    svg: string | null;
  } | null>(null);
  // DG-357: a base line icon's text is built from the bundle, nothing to read.
  const line = ref ? baseLineIconText(ref, manifest) : null;
  useEffect(() => {
    if (!ref || line || !iconFileUrl(ref)) return;
    const controller = new AbortController();
    void storyIconText(ref, manifest, (url) =>
      fetch(url, { signal: controller.signal }).then((response) =>
        response.ok ? response.text() : null,
      ),
    ).then(
      (svg) => setState({ ref, svg }),
      () => {
        if (!controller.signal.aborted) setState({ ref, svg: null });
      },
    );
    return () => controller.abort();
  }, [ref, line, manifest]);
  if (line) return line;
  if (!ref || !iconFileUrl(ref)) return null;
  return state?.ref === ref ? state.svg : undefined;
}

export default function TemplatePreview({ text }: { text: string }) {
  const shown = useDeferredValue(text);
  const template = useMemo(() => templateOf(shown), [shown]);
  const sample = useMemo(
    () =>
      template.manifest
        ? sampleIconRef(templateIconInventory(template.manifest))
        : null,
    [template],
  );
  const iconSvg = useIconSvg(sample, template.manifest);
  const page = useMemo(
    () =>
      template.manifest && iconSvg !== undefined
        ? templatePreviewPage(template.manifest, iconSvg)
        : null,
    [template, iconSvg],
  );

  const pane = useRef<HTMLElement>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element) return;
    const measure = () => setPaneWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const ready = page?.kind === "ready" ? page : null;
  const scale = ready && paneWidth > 0 ? paneWidth / ready.width : 0;
  return (
    <section
      ref={pane}
      aria-label={t.region}
      data-slot="template-preview"
      data-state={
        template.manifest === null ? "invalid" : ready ? "ready" : "loading"
      }
      data-slides={ready?.slides}
      tabIndex={0}
      className="h-full min-h-0 w-full overflow-auto overscroll-contain bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {template.manifest === null ? (
        <StatePanel
          kind="error"
          title={t.invalid}
          description={template.diagnostics[0]?.message ?? t.invalidDetail}
        />
      ) : !ready ? (
        <StatePanel kind="loading" title={t.loading} />
      ) : (
        <div
          className="relative overflow-hidden"
          style={{ width: ready.width * scale, height: ready.height * scale }}
        >
          <iframe
            title={t.frame}
            data-slot="template-preview-frame"
            sandbox="allow-same-origin"
            srcDoc={ready.html}
            tabIndex={-1}
            className="absolute left-0 top-0 block border-0"
            style={{
              width: ready.width,
              height: ready.height,
              transform: `scale(${scale})`,
              transformOrigin: "0 0",
            }}
          />
        </div>
      )}
    </section>
  );
}
