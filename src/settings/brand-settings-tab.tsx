/**
 * DG-610: Settings → Administration → Public. An administrator says whether off-brand assets,
 * and assets drawn with a folder design system, may be published to Public. Both are off until
 * saved.
 *
 * - Two switches in one form; "Save" is offered only when one differs from what is stored.
 * - A save someone else overtook (412) saves nothing: the stored values are read again and
 *   shown, with a sentence that says so.
 * - While writes are paused the switches and Save wait, under the sentence that says why.
 * - A route answered 404 (not or no longer an administrator) shows no settings.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  Button,
  DialogSection,
  Label,
  Switch,
  Text,
} from "@elabs-ai/components-ui";
import {
  ADMIN_LABELS,
  AdminUnavailable,
  isAdminUnavailable,
} from "../managed/admin/common";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
} from "../managed/client";
import { LoadFailure } from "../managed/load-failure";
import {
  brandSettingsClient,
  type BrandSettingsClient,
  type BrandSettingsRead,
  type BrandSettingsValues,
} from "./brand-settings-client";

export const BRAND_SETTINGS_LABELS = {
  title: "Public",
  description:
    "What may be published to Public. Sharing with people is not affected.",
  loading: "Loading the Public settings…",
  offBrand: "Allow off-brand assets in Public",
  offBrandHint:
    "Stories, documents and diagrams switched to off brand can be published to Public.",
  folderSystems: "Allow folder design systems in Public",
  folderSystemsHint:
    "Assets drawn with a folder’s design system can be published to Public. The design system itself stays outside Public.",
  save: "Save",
  saving: "Saving…",
  saved: "Saved.",
  stale:
    "Someone else changed these settings, so yours were not saved. The current settings are shown.",
} as const;

const T = BRAND_SETTINGS_LABELS;

const SETTINGS = [
  ["offBrandPublic", T.offBrand, T.offBrandHint],
  ["folderSystemsPublic", T.folderSystems, T.folderSystemsHint],
] as const;

type Load =
  | { status: "loading" }
  | { status: "error"; message: string; errorStatus: number | null }
  | { status: "ready"; read: BrandSettingsRead };

const failed = (error: unknown): Load => ({
  status: "error",
  message: managedErrorMessage(error),
  errorStatus: isManagedApiError(error) ? error.status : null,
});

export function AdminBrandSettingsTab({
  paused = false,
  client = brandSettingsClient(),
}: {
  /** Writes are paused (an outage): Save waits. */
  paused?: boolean;
  client?: BrandSettingsClient;
}) {
  const id = useId();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<BrandSettingsValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Counts finished saves. Focus goes back to Save while it can be pressed again (a failed
  // save), else to the first switch (Save is disabled once nothing differs). When neither can
  // take focus: to Retry after a failed re-read, else to the tab itself (writes paused, 404).
  const [settled, setSettled] = useState(0);
  const first = useRef<HTMLButtonElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const tab = useRef<HTMLDivElement>(null);

  const show = (read: BrandSettingsRead) => {
    setLoad({ status: "ready", read });
    setDraft(read.settings);
  };

  useEffect(() => {
    const request = new AbortController();
    setLoad({ status: "loading" });
    setNotice(null);
    setProblem(null);
    client.read(request.signal).then(
      (read) => {
        if (!request.signal.aborted) show(read);
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setLoad(failed(error));
      },
    );
    return () => request.abort();
  }, [client, attempt]);

  useEffect(() => {
    if (settled === 0) return;
    const usable = [submit.current, first.current].find(
      (control) => control && !control.disabled,
    );
    const retry = tab.current?.querySelector<HTMLElement>(
      '[data-slot="loader-retry"]',
    );
    (usable ?? retry ?? tab.current)?.focus();
  }, [settled]);

  const stored = load.status === "ready" ? load.read.settings : null;
  const dirty =
    stored !== null &&
    draft !== null &&
    SETTINGS.some(([key]) => draft[key] !== stored[key]);

  async function save() {
    if (load.status !== "ready" || !draft || !dirty || saving || paused) return;
    setSaving(true);
    setNotice(null);
    setProblem(null);
    try {
      show(await client.save(draft, load.read.etag));
      setNotice(T.saved);
    } catch (error) {
      if (isManagedApiError(error) && error.status === 412) {
        // Never save over the other change: show it, and let the person decide again.
        try {
          show(await client.read());
          setProblem(T.stale);
        } catch (reread) {
          setLoad(failed(reread));
        }
      } else if (isManagedApiError(error) && isAdminUnavailable(error.status)) {
        setLoad(failed(error));
      } else setProblem(managedErrorMessage(error));
    } finally {
      setSaving(false);
      setSettled((n) => n + 1);
    }
  }

  return (
    <div
      ref={tab}
      tabIndex={-1}
      className="rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {load.status === "error" && isAdminUnavailable(load.errorStatus) ? (
        <AdminUnavailable />
      ) : (
        <DialogSection
          data-settings-section="brand-settings"
          data-state={load.status}
          title={T.title}
          description={T.description}
        >
          {load.status === "loading" ? (
            <Text tone="muted">{T.loading}</Text>
          ) : load.status === "error" ? (
            <LoadFailure
              neutral
              message={load.message}
              onRetry={() => setAttempt((n) => n + 1)}
            />
          ) : draft ? (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              {paused ? <Text tone="muted">{ADMIN_LABELS.paused}</Text> : null}
              {SETTINGS.map(([key, label, hint], n) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <Label htmlFor={`${id}-${key}`}>{label}</Label>
                    <Text
                      id={`${id}-${key}-hint`}
                      variant="caption"
                      tone="muted"
                    >
                      {hint}
                    </Text>
                  </div>
                  <Switch
                    ref={n === 0 ? first : undefined}
                    id={`${id}-${key}`}
                    data-setting={key}
                    aria-describedby={`${id}-${key}-hint`}
                    checked={draft[key]}
                    disabled={saving || paused}
                    onCheckedChange={(on) => {
                      setNotice(null);
                      setProblem(null);
                      setDraft({ ...draft, [key]: on });
                    }}
                  />
                </div>
              ))}
              {problem ? (
                <p role="alert" className="text-meta text-destructive">
                  {problem}
                </p>
              ) : null}
              {/* One row, so the empty status line adds no gap above Save. */}
              <div className="flex items-center gap-4">
                {/* Always rendered: a live region that appears with its text can go unread. */}
                <p
                  role="status"
                  className="min-w-0 flex-1 text-meta text-muted-foreground"
                >
                  {notice ?? ""}
                </p>
                <Button
                  ref={submit}
                  type="submit"
                  size="sm"
                  disabled={!dirty || saving || paused}
                  data-action="save-brand-settings"
                >
                  {saving ? T.saving : T.save}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogSection>
      )}
    </div>
  );
}
