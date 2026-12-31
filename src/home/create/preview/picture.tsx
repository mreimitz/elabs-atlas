/**
 * DG-580: what the Create window's live previews share. A preview draws the text Create
 * would send, so it needs no saved asset. It is a picture: inert, filling its positioned parent,
 * with `data-settled` once what it shows is drawn and `data-failed` when it cannot be.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@elabs-ai/components-ui";
import type { ConvertedChart } from "../../../managed/guards";
import type { AssetType } from "../types";

export interface PreviewProps {
  /** The text Create would send, with a name in it. */
  text: string;
  name: string;
  /** DG-557: the charts of a text shown converted (`DocumentTemplate.charts`). */
  charts?: readonly ConvertedChart[];
  /** Of several tables, the one to show; null for how they connect. */
  look?: string | null;
  /** Called each time a new text is drawn, with the time that took. */
  onSettled?: (ms: number) => void;
}

/** What a preview says in place of a picture it cannot draw; the asset can still be created. */
export const NO_PICTURE = "No preview for this one";

export function PreviewPicture({
  type,
  text,
  settled,
  failed = false,
  onSettled,
  className,
  children,
}: {
  type: AssetType;
  text: string;
  /**
   * Whether the picture of `text` is drawn: known to the preview, or read from the drawn
   * elements, which are watched until it is.
   */
  settled: boolean | ((root: HTMLElement) => boolean);
  failed?: boolean;
  onSettled?: (ms: number) => void;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const started = useRef({ text: "", at: 0 });
  const [drawn, setDrawn] = useState<string | null>(null);
  const report = useRef(onSettled);
  useLayoutEffect(() => {
    report.current = onSettled;
  });
  useLayoutEffect(() => {
    if (started.current.text !== text)
      started.current = { text, at: performance.now() };
  }, [text]);
  const known = typeof settled === "boolean" ? settled : null;
  const read = useRef(settled);
  useLayoutEffect(() => {
    read.current = settled;
  });
  useEffect(() => {
    const element = root.current;
    if (!element || drawn === text) return;
    const finish = () => {
      setDrawn(text);
      report.current?.(performance.now() - started.current.at);
    };
    if (failed || known) return finish();
    if (known === false) return;
    const check = () => {
      const test = read.current;
      if (typeof test !== "function" || !test(element)) return;
      observer.disconnect();
      finish();
    };
    const observer = new MutationObserver(check);
    observer.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    check();
    return () => observer.disconnect();
  }, [text, known, failed, drawn]);
  return (
    <div
      ref={root}
      inert
      data-slot="create-preview-picture"
      data-type={type}
      data-settled={drawn === text ? "" : undefined}
      data-failed={failed ? "" : undefined}
      className={cn("absolute inset-0 overflow-hidden", className)}
    >
      {failed ? <PreviewNote>{NO_PICTURE}</PreviewNote> : children}
    </div>
  );
}

/** One quiet note in the middle of the sheet. A `div`, because a note may hold a list. */
export function PreviewNote({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 grid place-items-center p-6 text-center text-caption text-muted-foreground">
      {children}
    </div>
  );
}

/** The size of an element, zero until it is measured. */
export function useSize<T extends HTMLElement>() {
  // State, not a ref: the element may come later, after a text that could not be drawn.
  const [element, ref] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () =>
      setSize((now) => {
        const width = element.clientWidth;
        const height = element.clientHeight;
        return now.width === width && now.height === height
          ? now
          : { width, height };
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [ref, size] as const;
}
