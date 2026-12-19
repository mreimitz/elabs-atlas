/**
 * DG-491 step 5: Get set up, from the setup read (`GET /api/v1/me/setup`). "N of 4 done" with
 * four plates for progress, the four steps (a ui check icon when done, "Open connection
 * settings" on the second) and "Hide this list". The list shows for any person state until all
 * four steps are done or the person hid it (lead ruling 2026-12-01, RS-39); hiding is stored per
 * person on the server. A failed read says what failed and offers "Try again", like every slot.
 */
import { useEffect, useMemo, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Heading, Text, cn } from "@elabs-ai/components-ui";
import { managedClient } from "../store";
import type { SetupFacts } from "../guards";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { RowsSkeleton, SlotFailure } from "./slot-parts";
import {
  SETUP_LABELS,
  setupProgress,
  setupSteps,
  setupVisible,
} from "./setup-model";

export function SetupSlot(_props: HomeSlotProps) {
  const loader = useMemo(
    () => createTimedLoader((signal) => managedClient().getMySetup(signal)),
    [],
  );
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  const [hidden, setHidden] = useState(false);
  if (view.phase === "ready" && (hidden || !setupVisible(view.value)))
    return null;
  return (
    <section
      aria-label={SETUP_LABELS.title}
      data-slot="home-setup"
      className="flex min-w-0 flex-col gap-3"
    >
      <Heading level={2} size="subtitle">
        {SETUP_LABELS.title}
      </Heading>
      {view.phase === "skeleton" ? (
        <RowsSkeleton count={4} />
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("setup")}
          onRetry={() => void loader.retry()}
        />
      ) : (
        <SetupList
          facts={view.value}
          onHide={() => {
            setHidden(true);
            managedClient()
              .hideMySetup()
              .catch(() => setHidden(false));
          }}
        />
      )}
    </section>
  );
}

function SetupList({
  facts,
  onHide,
}: {
  facts: SetupFacts;
  onHide: () => void;
}) {
  const { done, total } = setupProgress(facts);
  const steps = setupSteps(facts);
  return (
    <>
      <Text variant="caption" tone="muted">
        {SETUP_LABELS.progress(done, total)}
      </Text>
      <div
        role="img"
        aria-label={SETUP_LABELS.progressLabel}
        className="grid grid-cols-4 gap-1"
      >
        {steps.map((step) => (
          <span
            key={step.id}
            className={cn(
              "h-1.5 rounded-full",
              step.done ? "bg-primary" : "bg-surface-muted",
            )}
          />
        ))}
      </div>
      <ol className="flex flex-col gap-2">
        {steps.map((step) => (
          <li
            key={step.id}
            data-slot="home-setup-step"
            data-done={step.done ? "" : undefined}
            className="flex min-w-0 items-start gap-2"
          >
            {step.done ? (
              <Check
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-primary-text"
              />
            ) : (
              <Circle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
            )}
            <div className="flex min-w-0 flex-col">
              <Text className={step.done ? undefined : "text-muted-foreground"}>
                <span className="sr-only">
                  {step.done ? SETUP_LABELS.done : SETUP_LABELS.open}:{" "}
                </span>
                {step.label}
              </Text>
              {step.link && !step.done ? (
                <a
                  href={step.link.href}
                  className="focus-ring self-start rounded-sm text-caption font-medium text-primary-text hover:underline"
                >
                  {step.link.label}
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <button
        type="button"
        data-slot="home-setup-hide"
        onClick={onHide}
        className="focus-ring self-start rounded-sm text-caption font-medium text-primary-text hover:underline"
      >
        {SETUP_LABELS.hide}
      </button>
    </>
  );
}
