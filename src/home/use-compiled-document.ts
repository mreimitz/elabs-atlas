/**
 * DG-85 — one workspace document, read and compiled for a read-only canvas (the library
 * drawer's preview and the Home hero). Private to the caller: it never installs text into the
 * editor stores and writes nothing. Keyed on the file's mtime so a saved change re-renders.
 */
import { useEffect, useState } from "react";
import { currentCatalog } from "../catalog/catalog-bundle";
import { compileText, type CompiledDiagram } from "../state/compile-text";
import { currentComponentFiles } from "../state/component-files";
import { readFile } from "../workspace/client";
import { preloadComponents } from "../workspace/component-loader";
import { queuePreviewRead } from "./preview-read-queue";
import { topLevelDescription } from "./yaml-field";

export type CompiledDocument =
  | { status: "loading"; compiled: null }
  | { status: "ready"; compiled: CompiledDiagram; description?: string }
  | { status: "error"; compiled: null; error: string };

const LOADING: CompiledDocument = { status: "loading", compiled: null };

export function useCompiledDocument(
  item: { path: string; mtime: number },
  enabled = true,
): CompiledDocument {
  const identity = `${item.path}:${item.mtime}`;
  const [state, setState] = useState<{
    identity: string;
    result: CompiledDocument;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!enabled) return;
    setState({ identity, result: LOADING });
    void queuePreviewRead(
      async () => {
        const { text } = await readFile(item.path);
        if (cancelled) return null;
        const files = await preloadComponents(
          text,
          () => !cancelled,
          currentComponentFiles(),
        );
        if (cancelled || !files) return null;
        const compiled = compileText(text, {
          files,
          catalog: currentCatalog(),
        });
        const description =
          topLevelDescription(text, ["component", "description"]) ||
          topLevelDescription(text, ["description"]);
        return {
          status: "ready" as const,
          compiled,
          ...(description ? { description } : {}),
        };
      },
      () => !cancelled,
    )
      .then((result) => {
        if (!cancelled && result) setState({ identity, result });
      })
      .catch((error) => {
        if (!cancelled)
          setState({
            identity,
            result: {
              status: "error",
              compiled: null,
              error:
                error instanceof Error
                  ? error.message
                  : "The file could not be read.",
            },
          });
      });
    return () => {
      cancelled = true;
    };
  }, [identity, item.path, enabled]);
  return enabled && state?.identity === identity ? state.result : LOADING;
}
