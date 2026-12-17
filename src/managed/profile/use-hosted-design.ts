/**
 * The published designs a design draft's page builds on, from the Design area's read
 * (`loadHostedDesign`), once per page: a design's editor (`design-draft-page.tsx`) and a theme
 * package's page (`package-draft-page.tsx`).
 */
import { useCallback, useEffect, useState } from "react";
import { designPieces } from "../../catalog/design-catalog";
import {
  emptyHostedDesign,
  loadHostedDesign,
  type HostedDesign,
} from "../../design/design-source";
import { managedClient } from "../store";

/**
 * The published designs as last read. The page to read and the Form are separate mounts of the
 * page (`ProfileContent`), so Edit and Done would otherwise show the loading skeleton while the
 * read repeats; the page draws the last read at once and refreshes it behind.
 */
let lastHosted: HostedDesign | null = null;

export function useHostedDesign(): {
  /** Null until the first read answers. */
  hosted: HostedDesign | null;
  retry: () => void;
} {
  const [hosted, setHosted] = useState<HostedDesign | null>(lastHosted);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    loadHostedDesign(managedClient(), designPieces(), controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        lastHosted = next;
        setHosted(next);
      },
      // Without the published designs the draft still draws, over the shipped base.
      () => {
        if (!controller.signal.aborted)
          setHosted((kept) => kept ?? emptyHostedDesign(designPieces()));
      },
    );
    return () => controller.abort();
  }, [attempt]);
  const retry = useCallback(() => {
    lastHosted = null;
    setHosted(null);
    setAttempt((value) => value + 1);
  }, []);
  return { hosted, retry };
}
