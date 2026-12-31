/**
 * DG-580: a new document's first page, exactly as its PDF prints it. The whole page is shown: a
 * cover can carry its title at the foot.
 */
import { useEffect, useRef, useState } from "react";
import { convertedChartMap } from "../../../managed/converted-charts";
import { firstPage } from "./document-page";
import { PreviewPicture, useSize, type PreviewProps } from "./picture";

/** The desk around the page, in px. */
const MARGIN = 16;

export default function DocumentPreview({
  text,
  name,
  charts,
  onSettled,
}: PreviewProps) {
  const [frame, room] = useSize<HTMLDivElement>();
  const sheet = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{
    text: string;
    width: number;
    height: number;
  } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const page = await firstPage(text, name, signal, {
          convertedCharts: convertedChartMap(charts),
        });
        const host = sheet.current;
        if (signal.aborted || !host) return;
        // The last page stays until this one is styled: it is built in a host of its own.
        const next = document.createElement("div");
        next.style.visibility = "hidden";
        next.style.position = "absolute";
        const root = next.attachShadow({ mode: "open" });
        root.append(...page.nodes);
        host.append(next);
        await page.ready(root);
        if (signal.aborted) return next.remove();
        next.removeAttribute("style");
        host.replaceChildren(next);
        setFailed(null);
        setShown({ text, width: page.width, height: page.height });
      } catch {
        if (!signal.aborted) setFailed(text);
      }
    })();
    return () => controller.abort();
  }, [text, name, charts]);
  const scale = shown
    ? Math.min(
        (room.width - 2 * MARGIN) / shown.width,
        (room.height - 2 * MARGIN) / shown.height,
      )
    : 0;
  return (
    <PreviewPicture
      type="document"
      text={text}
      failed={failed === text}
      settled={shown?.text === text}
      onSettled={onSettled}
      className="bg-muted"
    >
      <div ref={frame} className="absolute inset-0">
        <div
          ref={sheet}
          className="absolute top-1/2 left-1/2 bg-white"
          style={{
            width: shown?.width,
            height: shown?.height,
            transform: `translate(-50%, -50%) scale(${Math.max(scale, 0)})`,
          }}
        />
      </div>
    </PreviewPicture>
  );
}
