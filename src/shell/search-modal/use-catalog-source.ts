/**
 * DG-516: the entries of the insert mode's local catalog source, read once as the modal opens on
 * it (`CatalogInsert.read`, the browser's `/api/catalog/all`); the read stops when it closes.
 */
import { useEffect, useRef, useState } from "react";
import type { CatalogEntries, CatalogInsert } from "./catalog-source";

export function useCatalogSource(
  source: CatalogInsert | undefined,
): CatalogEntries {
  const read = useRef(source?.read);
  read.current = source?.read;
  const on = source !== undefined;
  const view = source?.view;
  const [state, setState] = useState<CatalogEntries>({ status: "loading" });
  useEffect(() => {
    if (!on) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    void Promise.resolve()
      .then(() => read.current?.(controller.signal) ?? [])
      .then(
        (entries) => {
          if (!controller.signal.aborted)
            setState({ status: "ready", entries });
        },
        () => {
          if (!controller.signal.aborted) setState({ status: "failed" });
        },
      );
    return () => controller.abort();
  }, [on, view]);
  return state;
}
