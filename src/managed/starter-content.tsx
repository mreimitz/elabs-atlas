/**
 * Hosted Home's "Add starter content" (DG-109 step 2b; owner decisions 2026-10-10, second
 * round): an administrator adds the starter Examples, Templates and Components with one
 * click on a server that has none. Shown only to administrators (the session's
 * `deploymentRole`; the server decides again and answers anyone else 404), and only while
 * the server reports that this administrator may add or finish it now (`canAdd`: absent,
 * or unfinished and either their own run or one whose lease has ended).
 *
 * The browser drives the run in batches: each request publishes what fits in it and
 * answers `running` with its progress while starters are left, and Home sends the next
 * request after a short pause until the run is `complete` (or `incomplete` when it stopped
 * early). Nothing runs on the server between requests, so leaving Home mid-run leaves it
 * unfinished until its administrator clicks again. While the button drives the run it
 * stays disabled and shows the progress; a run found `running` on load (another tab or
 * administrator) is followed until it ends.
 */
import { useEffect, useRef, useState } from "react";
import { Text } from "@elabs-ai/components-ui";
import type { StarterContent } from "./admin/guards";
import { isAbort, managedErrorMessage } from "./client";
import { useManagedSession } from "./session";
import { managedClient, managedNavActions } from "./store";

export const STARTER_CONTENT_LABELS = {
  resume: "Finish adding starter content",
  adding: "Adding starter content…",
  progress: (published: number, total: number) =>
    `Adding starter content… ${published} of ${total}`,
  added: "Starter content added.",
  hint: "Adds the starter examples, templates and components to Public (Examples, Templates and Assets), owned by you and readable by everyone signed in to Atlas.",
} as const;

/** How often Home asks the server about a run another tab or administrator is running. */
export const STARTER_CONTENT_POLL_MS = 1000;
/** The pause before Home sends the next batch of its own run. */
export const STARTER_CONTENT_NEXT_BATCH_MS = 250;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * DG-489: the Needs-you row's one action, a text link reading `label` ("Finish adding") until a
 * run starts; the run's progress and outcome read as before.
 */
export function AddStarterContent({ label }: { label?: string } = {}) {
  const session = useManagedSession();
  const administrator = session?.deploymentRole === "platform-administrator";
  const [value, setValue] = useState<StarterContent | null>(null);
  // This Home is sending the run's batches (one request after another).
  const [driving, setDriving] = useState(false);
  // A run ended complete while Home was open: say so instead of hiding silently.
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Leaving Home stops sending batches; the server keeps nothing running.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setValue(null);
    setAdded(false);
    if (!administrator) return;
    const controller = new AbortController();
    managedClient()
      .getStarterContent(controller.signal)
      .then(
        (next) => setValue(next),
        (caught: unknown) => {
          if (!isAbort(caught)) setValue(null);
        },
      );
    return () => controller.abort();
  }, [administrator]);

  // Follow a run this Home is not driving until it ends; a failed read is shown and retried.
  const running = value?.state === "running";
  useEffect(() => {
    if (!administrator || !running || driving) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      timer = setTimeout(() => {
        managedClient()
          .getStarterContent(controller.signal)
          .then(
            (next) => {
              setError(null);
              setValue(next);
              if (next.state === "running") return follow();
              if (next.state === "complete") setAdded(true);
              // The new folders appear under Shared.
              void managedNavActions.loadShared();
            },
            (caught: unknown) => {
              if (isAbort(caught)) return;
              setError(managedErrorMessage(caught));
              follow();
            },
          );
      }, STARTER_CONTENT_POLL_MS);
    };
    follow();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [administrator, running, driving]);

  if (!administrator) return null;
  const alert = error ? (
    <span role="alert" className="text-meta text-destructive">
      {error}
    </span>
  ) : null;
  if (added && value?.state === "complete")
    return (
      <Text
        variant="meta"
        tone="muted"
        role="status"
        data-slot="starter-content-added"
      >
        {STARTER_CONTENT_LABELS.added}
      </Text>
    );
  if (!value || (!running && !value.canAdd)) return null;
  // One batch per request, the next after a short pause, until the run has ended.
  const add = async () => {
    setDriving(true);
    setError(null);
    try {
      for (;;) {
        const next = await managedClient().addStarterContent();
        if (!mounted.current) return;
        setValue(next);
        if (next.state !== "running") {
          if (next.state === "complete") setAdded(true);
          void managedNavActions.loadShared();
          return;
        }
        await pause(STARTER_CONTENT_NEXT_BATCH_MS);
        if (!mounted.current) return;
      }
    } catch (caught) {
      if (!mounted.current) return;
      setError(managedErrorMessage(caught));
      // Show what the server now offers (resume, or a run someone else holds).
      await managedClient()
        .getStarterContent()
        .then(
          (next) => mounted.current && setValue(next),
          () => {},
        );
    } finally {
      if (mounted.current) setDriving(false);
    }
  };
  const progress = running ? value.progress : undefined;
  const busy = driving || running;
  return (
    <>
      <button
        type="button"
        data-slot="add-starter-content"
        title={STARTER_CONTENT_LABELS.hint}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void add()}
        className="focus-ring self-start rounded-sm text-body font-medium text-primary-text hover:underline disabled:pointer-events-none disabled:opacity-50"
      >
        {progress
          ? STARTER_CONTENT_LABELS.progress(progress.published, progress.total)
          : busy
            ? STARTER_CONTENT_LABELS.adding
            : (label ?? STARTER_CONTENT_LABELS.resume)}
      </button>
      {alert}
    </>
  );
}
