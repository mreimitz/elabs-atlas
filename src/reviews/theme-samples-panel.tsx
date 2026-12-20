/**
 * DG-608 (C6): the system editor's right panel draws the draft's real samples (the DG-552
 * pictures) under the draft's theme, the published theme, or both side by side. The stand-in
 * repaint above it stays for instant feedback; these pictures follow the saved head, read at most
 * once per quiet spell of saves (K2, `createCoalescer`).
 *
 * The pictures are drawn in the browser, so a picture's "address" is its key
 * (`samplePictures`): `draft/<head>/<scheme>/<sample>` or
 * `published/<theme>@<version>/<scheme>/<sample>`, written on each frame as `data-picture`.
 */
import { Button, SegmentedField, Text } from "@elabs-ai/components-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createCoalescer,
  samplePictures,
  type PreviewScheme,
  type PreviewVersion,
} from "../design/theme-editor-view";
import { loadPublishedThemeVersion } from "../managed/standalone-theme";
import { managedClient } from "../managed/store";
import type { EffectiveTheme } from "../spec/theme-resolution.mjs";
import { DESIGN_IMPACT_LABELS } from "./design-impact-model";
import { PreviewMissing, ThemedSampleFigure } from "./design-preview";
import { useDesignDraftPreview } from "./use-design-preview";

/** How long the panel waits after a save before it reads the newer pictures. */
export const SAMPLE_SETTLE_MS = 800;

export const SAMPLES_LABELS = {
  title: "On real work",
  version: "Version shown",
  draft: "Draft",
  published: "Published",
  compare: "Compare",
  none: "No samples to draw yet. Choose the diagrams this system is checked on.",
  choose: "Choose samples",
  unpublished: "Not published yet, so there is nothing to compare.",
  picture: (title: string, version: string, scheme: string) =>
    `${title}, ${version.toLowerCase()}, ${scheme.toLowerCase()}`,
} as const;

/** The saved head, passed on at once when quiet and at most once per settle window after. */
function useSettledHead(headId: string | null): string | null {
  const [head, setHead] = useState(headId);
  const coalescer =
    useRef<ReturnType<typeof createCoalescer<string | null>>>(null);
  useEffect(() => {
    const own = createCoalescer<string | null>(setHead, SAMPLE_SETTLE_MS);
    coalescer.current = own;
    return () => {
      own.cancel();
      coalescer.current = null;
    };
  }, []);
  useEffect(() => {
    coalescer.current?.push(headId);
  }, [headId]);
  return head;
}

export default function ThemeSamplesPanel({
  documentId,
  headId,
  scheme,
  onChooseSamples,
}: {
  documentId: string;
  headId: string | null;
  scheme: PreviewScheme;
  /** Opens the draft's samples chooser (the existing design preview dialog). */
  onChooseSamples: () => void;
}) {
  const head = useSettledHead(headId);
  const { load, refresh, refreshing } = useDesignDraftPreview(documentId, head);
  const [version, setVersion] = useState<PreviewVersion>("draft");
  const ready = load.status === "ready" ? load.preview : null;
  const design = ready?.designs.find((one) => one.kind === "theme") ?? null;
  const draftTheme = useMemo(
    () =>
      design && ready
        ? (ready.themes.find((one) => one.id === design.theme)?.theme ?? null)
        : null,
    [design, ready],
  );
  const publishedVersion = design?.previousVersion ?? null;
  const themeName = design?.name ?? null;
  const [published, setPublished] = useState<EffectiveTheme | null>(null);
  useEffect(() => {
    setPublished(null);
    if (!themeName || publishedVersion === null) return;
    let live = true;
    // The version the Published pictures are labelled with, not the theme published now (N5).
    // A read that fails gives null: Compare is then not offered (N4).
    void loadPublishedThemeVersion(
      managedClient(),
      themeName,
      publishedVersion,
    ).then((theme) => {
      if (live) setPublished(theme);
    });
    return () => {
      live = false;
    };
  }, [themeName, publishedVersion]);

  if (load.status !== "ready")
    return (
      <section className="flex min-w-0 flex-col gap-3" data-theme-samples="">
        <PreviewMissing load={load} onRetry={refresh} />
      </section>
    );
  const samples = design?.samples ?? [];
  const comparable = publishedVersion !== null && published !== null;
  const shown: PreviewVersion = comparable ? version : "draft";
  const pictures = samplePictures({
    scheme,
    version: shown,
    head: head ?? "",
    publishedVersion: comparable ? publishedVersion : null,
    themeName: themeName ?? "",
    samples: samples.map((sample) => sample.documentId),
  });
  const byId = new Map(samples.map((sample) => [sample.documentId, sample]));
  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-label={SAMPLES_LABELS.title}
      data-theme-samples=""
      data-head={head ?? undefined}
      data-version={shown}
      data-refreshing={refreshing ? "" : undefined}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 className="text-meta font-medium">{SAMPLES_LABELS.title}</h3>
        {samples.length ? (
          <SegmentedField
            label={SAMPLES_LABELS.version}
            className="[&>label]:sr-only"
            value={shown}
            onValueChange={(value) => setVersion(value as PreviewVersion)}
            options={[
              { value: "draft", label: SAMPLES_LABELS.draft },
              ...(comparable
                ? [
                    { value: "published", label: SAMPLES_LABELS.published },
                    { value: "compare", label: SAMPLES_LABELS.compare },
                  ]
                : []),
            ]}
          />
        ) : null}
      </div>
      {samples.length === 0 ? (
        <div
          className="flex min-w-0 flex-col items-start gap-2"
          data-theme-samples-empty=""
        >
          <Text variant="meta" tone="muted">
            {SAMPLES_LABELS.none}
          </Text>
          {/* A labelled control that is not the accent: the gray plate. */}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-haspopup="dialog"
            onClick={onChooseSamples}
          >
            {SAMPLES_LABELS.choose}
          </Button>
        </div>
      ) : (
        <>
          {publishedVersion === null ? (
            <Text variant="meta" tone="muted" data-theme-samples-unpublished="">
              {SAMPLES_LABELS.unpublished}
            </Text>
          ) : null}
          <ul
            className={
              scheme === "both" || shown === "compare"
                ? "grid grid-cols-2 gap-3"
                : "flex flex-col gap-3"
            }
          >
            {pictures.map((picture) => {
              const sample = byId.get(picture.sample)!;
              const theme =
                picture.version === "draft" ? draftTheme : published;
              const title = sample.title || DESIGN_IMPACT_LABELS.untitled;
              const versionWord = SAMPLES_LABELS[picture.version];
              const schemeWord = DESIGN_IMPACT_LABELS[picture.scheme];
              return (
                <li
                  key={picture.address}
                  className="flex min-w-0 flex-col gap-1"
                  data-picture={picture.address}
                  data-picture-version={picture.version}
                  data-picture-scheme={picture.scheme}
                  aria-label={SAMPLES_LABELS.picture(
                    title,
                    versionWord,
                    schemeWord,
                  )}
                >
                  <span className="truncate text-caption text-muted-foreground">
                    {title} · {versionWord} · {schemeWord}
                  </span>
                  {theme ? (
                    <ThemedSampleFigure
                      sample={sample}
                      theme={theme}
                      scheme={picture.scheme}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
