/**
 * DG-605: a design system's Logos page (`#m/design/<system>/logos`): the variant for light and for
 * dark grounds, the clear space, the sizes and downloads. A person who may change the design also
 * uploads a variant per ground. The page writes nothing itself: `onUpload` is the one write path
 * (the page hands the checked file over; the caller stores it and puts it into a theme draft), and
 * it is absent for a reader, a phone and the built-in system, which then see no upload control.
 */
import { useRef, useState } from "react";
import { EmptyState, IconButton, Spinner, cn } from "@elabs-ai/components-ui";
import { Upload } from "lucide-react";
import { DownloadLink } from "./system-artwork-page";
import { artworkFileRefusal } from "./theme-artwork-client";
import {
  servesBothGrounds,
  type Ground,
  type LogoVariant,
  type LogosPart,
} from "./system-artwork-logos-model";

export type UploadLogo = (ground: Ground, file: File) => Promise<void>;

const SIZE_CLASS: Record<string, string> = {
  small: "w-24",
  medium: "w-40",
  large: "w-60",
};

const GROUND_WORDS: Record<Ground, string> = {
  light: "Light ground",
  dark: "Dark ground",
};

function Variant({
  ground,
  variant,
  bothGrounds = false,
  onUpload,
}: {
  ground: Ground;
  variant: LogoVariant | null;
  /** Says "serves both grounds" under this slot (one slot only, so the state shows once). */
  bothGrounds?: boolean;
  onUpload?: UploadLogo;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = async (file: File | undefined) => {
    if (!file || !onUpload) return;
    const refusal = artworkFileRefusal(file, "logo");
    if (refusal) {
      setProblem(refusal);
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      await onUpload(ground, file);
    } catch (error) {
      setProblem(
        error instanceof Error && error.message
          ? error.message
          : "The logo could not be uploaded. Try again.",
      );
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <section
      className="flex flex-col gap-2"
      data-logo-variant={ground}
      aria-label={GROUND_WORDS[ground]}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-subtitle">{GROUND_WORDS[ground]}</h2>
        <span className="flex items-center gap-1">
          {variant ? (
            <DownloadLink
              href={variant.download.url}
              filename={variant.download.filename}
              label={`Download the ${ground} logo`}
            />
          ) : null}
          {onUpload ? (
            <>
              <IconButton
                label={
                  variant
                    ? `Replace the ${ground} logo`
                    : `Upload a ${ground} logo`
                }
                icon={busy ? <Spinner /> : <Upload />}
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={() => input.current?.click()}
              />
              <input
                ref={input}
                type="file"
                hidden
                tabIndex={-1}
                accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
                data-logo-upload={ground}
                onChange={(event) =>
                  void choose(event.currentTarget.files?.[0])
                }
              />
            </>
          ) : null}
        </span>
      </div>
      <div
        className={cn(
          "flex h-40 items-center justify-center rounded-lg border border-border p-6",
          ground === "dark" ? "bg-foreground" : "bg-background",
        )}
        data-ground={ground}
      >
        {variant ? (
          <img
            src={variant.url}
            alt={variant.label}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <p
            className={cn(
              "text-caption",
              ground === "dark" ? "text-background" : "text-muted-foreground",
            )}
          >
            No logo for {ground} backgrounds yet.
          </p>
        )}
      </div>
      {variant ? (
        <p className="text-caption text-muted-foreground">
          {variant.label}
          {bothGrounds ? " · serves both grounds" : ""}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-caption text-destructive-text">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

export function SystemLogosPage({
  part,
  onUpload,
}: {
  part: LogosPart;
  onUpload?: UploadLogo;
}) {
  const shown = part.light ?? part.dark ?? part.others[0] ?? null;
  // One logo serving both grounds fills both slots; its note shows once, under the light slot.
  const oneLogo =
    part.light !== null && part.dark !== null && part.light.id === part.dark.id;
  if (!shown && !onUpload)
    return (
      <EmptyState
        title="No logos yet"
        description="Logos added to this design system's theme appear here."
      />
    );
  return (
    <div
      className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-4"
      data-system-page="logos"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Variant
          ground="light"
          variant={part.light}
          bothGrounds={servesBothGrounds(part.light)}
          onUpload={onUpload}
        />
        <Variant
          ground="dark"
          variant={part.dark}
          bothGrounds={servesBothGrounds(part.dark) && !oneLogo}
          onUpload={onUpload}
        />
      </div>
      {shown ? (
        <>
          <section className="flex flex-col gap-2" data-logo-clear-space="">
            <h2 className="text-subtitle">Clear space</h2>
            <div className="flex items-center gap-4">
              <div className="rounded-md border border-dashed border-border p-5">
                <img
                  src={shown.url}
                  alt=""
                  className="h-10 max-w-40 object-contain"
                />
              </div>
              <p className="text-caption text-muted-foreground">
                {part.clearSpace.text}
              </p>
            </div>
          </section>
          <section className="flex flex-col gap-2" data-logo-sizes="">
            <h2 className="text-subtitle">Sizes</h2>
            <ul className="flex flex-wrap items-end gap-6">
              {part.sizes.map((size) => (
                <li key={size.id} className="flex flex-col gap-1">
                  <img
                    src={shown.url}
                    alt=""
                    className={cn(
                      "max-w-full object-contain",
                      SIZE_CLASS[size.id] ?? "w-40",
                    )}
                  />
                  <span className="text-caption text-muted-foreground">
                    {size.label} · {size.width} px
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-caption text-muted-foreground">
              Never smaller than {part.minWidth} px wide.
            </p>
          </section>
        </>
      ) : null}
      {part.others.length > 0 ? (
        <section className="flex flex-col gap-2" data-logo-others="">
          <h2 className="text-subtitle">Other logos</h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
            {part.others.map((variant) => (
              <li
                key={variant.id}
                className="flex flex-col gap-2 rounded-lg border border-border p-2"
              >
                <img
                  src={variant.url}
                  alt={variant.label}
                  className="h-16 object-contain"
                />
                <span className="flex items-center justify-between gap-1 text-caption">
                  {variant.label}
                  <DownloadLink
                    href={variant.download.url}
                    filename={variant.download.filename}
                    label={`Download ${variant.label}`}
                  />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
