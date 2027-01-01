/**
 * DG-312 — Settings → Administration → Announcements: write an email to everyone who uses
 * Atlas, see it exactly as it will arrive, send a test to oneself, send it (from the pressing
 * administrator's mailbox, in blind-copy batches the server makes) and follow the sent ones.
 *
 * - Composer: subject (one line, 255), message (10,000, the server's small Markdown: paragraphs,
 *   bold, italic, bullet and numbered lists, links) and, optionally, one release's notes.
 * - Preview: the server renders the draft (debounced) and the tab shows its HTML in a frame
 *   with `sandbox=""`, so nothing in it runs or reaches this page.
 * - Send to everyone… confirms with the recipient count and warns (without blocking) when the
 *   administrator has not tested this exact draft. The send's `Idempotency-Key` and the draft
 *   live in sessionStorage, so a reload or the consent sign-in sends again with the same key.
 * - Sent announcements: subject, date, sender (with the shared avatar), recipients, status, and
 *   for a failed or partly failed one what did not arrive, with Retry for its sender.
 *
 * Hiding the tab is presentation; the server answers a non-administrator 404 on every route.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MailWarning } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  ConfirmDialog,
  DialogSection,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatePanel,
  StatusBadge,
  Switch,
  Text,
  Textarea,
  toast,
} from "@elabs-ai/components-ui";
import {
  adminErrorMessage,
  AdminUnavailable,
  isAdminUnavailable,
  oneLineTextError,
  OneLineField,
  ADMIN_LABELS,
} from "../managed/admin/common";
import { isAbort, isManagedApiError } from "../managed/client";
import { LoadFailure } from "../managed/load-failure";
import { PersonButton } from "../managed/person-card";
import { formatWhen } from "../managed/session";
import { loginUrl } from "../managed/session-api";
import {
  ANNOUNCEMENT_LIMITS,
  announcementsClient,
  clearStoredComposer,
  homeDateLimits,
  homeUntilFor,
  localDateString,
  readStoredComposer,
  sameDraft,
  sendKeyFor,
  sessionDraftStorage,
  writeStoredComposer,
  type AnnouncementDraft,
  type AnnouncementOverview,
  type AnnouncementPreview,
  type AnnouncementSummary,
  type AnnouncementsClient,
  type StoredComposer,
} from "./announcements-client";
import {
  ANNOUNCEMENT_LABELS,
  ANNOUNCEMENT_REFUSAL_SENTENCES,
  ANNOUNCEMENT_STATUS_TONES,
} from "./announcements-labels";

/** How long the composer waits after the last keystroke before it asks for a new preview. */
export const PREVIEW_DEBOUNCE_MS = 600;
/** How long the consent notice shows before Atlas opens Microsoft's sign-in (as invitations). */
const CONSENT_NOTICE_MS = 1500;

type DraftStorage = Parameters<typeof readStoredComposer>[0];

/**
 * The sentence for a refused announcement request: the server's own sentence for the refusals
 * only this tab produces (a duplicate, another sender's retry, a too-long email, no email here)
 * and for the test limit (429), else the shared administrator sentence.
 */
export function announcementErrorMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (ANNOUNCEMENT_REFUSAL_SENTENCES.includes(error.message))
      return error.message;
    if (error.status === 429 && error.message.trim()) return error.message;
  }
  return adminErrorMessage(error);
}

/**
 * What a refused mail request means (as invitations and fix notices): `consent` when Microsoft
 * has not allowed Atlas to send for this administrator yet (403 `consent-required`, the consent
 * sign-in follows), `sign-in` when Atlas holds no Microsoft sign-in for them (403
 * `directory-sign-in-required`, Sign in again), otherwise the sentence to show.
 */
export function mailRefusal(
  error: unknown,
):
  | { kind: "consent" }
  | { kind: "sign-in" }
  | { kind: "message"; message: string } {
  if (isManagedApiError(error)) {
    if (error.code === "consent-required") return { kind: "consent" };
    if (error.code === "directory-sign-in-required") return { kind: "sign-in" };
  }
  return { kind: "message", message: announcementErrorMessage(error) };
}

/** `YYYY-MM-DD` as a person reads a day ("Dec 12, 2026"). */
export function homeDayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(year, month - 1, day).toLocaleDateString("en", {
    dateStyle: "medium",
  });
}

/**
 * The confirmation's words for `recipients` people, and the untested warning when it applies.
 * `homeDay` (DG-494): the day "show on Home until" names, or `null` when it is off.
 */
export function sendConfirmation(
  recipients: number,
  tested: boolean,
  homeDay: string | null = null,
) {
  return {
    title: ANNOUNCEMENT_LABELS.confirmTitle,
    description:
      ANNOUNCEMENT_LABELS.confirmDescription(recipients) +
      (homeDay ? ` ${ANNOUNCEMENT_LABELS.homeAlso(homeDay)}` : ""),
    confirmLabel: ANNOUNCEMENT_LABELS.confirmLabel(recipients),
    warning: tested ? null : ANNOUNCEMENT_LABELS.untested,
  };
}

/** The badge of one status: its words and tone. */
export function announcementStatus(status: AnnouncementSummary["status"]) {
  return {
    label: ANNOUNCEMENT_LABELS.status[status],
    tone: ANNOUNCEMENT_STATUS_TONES[status],
  };
}

/** Whether the row offers Retry: its sender's own announcement with batches that failed. */
export function mayRetry(item: AnnouncementSummary): boolean {
  return (
    item.mine &&
    (item.status === "failed" || item.status === "partly-failed") &&
    item.failedBatches > 0
  );
}

type OverviewState =
  | { status: "loading" }
  | { status: "error"; message: string; errorStatus: number | null }
  | { status: "ready"; overview: AnnouncementOverview };

type PreviewState =
  | { status: "idle" }
  | { status: "loading"; last: Shown | null }
  | { status: "ready"; shown: Shown }
  | { status: "error"; message: string };

/** A preview and the draft it shows. */
interface Shown {
  draft: AnnouncementDraft;
  preview: AnnouncementPreview;
}

type TestOutcome =
  { kind: "sent"; remaining: number } | { kind: "problem"; message: string };

function startConsent() {
  toast.info(ANNOUNCEMENT_LABELS.consent);
  const target = loginUrl(window.location, { consent: "mail" });
  window.setTimeout(() => window.location.assign(target), CONSENT_NOTICE_MS);
}

/** Settings → Administration → Announcements. */
export function AdminAnnouncementsTab({
  paused = false,
  selfId = null,
  client = announcementsClient(),
  storage = sessionDraftStorage(),
  newKey,
  debounceMs = PREVIEW_DEBOUNCE_MS,
  now = () => new Date(),
}: {
  paused?: boolean;
  /** The signed-in administrator: their draft is kept under their own key. */
  selfId?: string | null;
  client?: AnnouncementsClient;
  storage?: DraftStorage;
  /** Makes a send key (tests pin it). */
  newKey?: () => string;
  debounceMs?: number;
  /** The clock "show on Home until" counts from (tests pin it). */
  now?: () => Date;
}) {
  const id = useId();
  const [stored] = useState(() => readStoredComposer(storage, selfId));
  const [state, setState] = useState<OverviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [subject, setSubject] = useState(stored?.subject ?? "");
  const [text, setText] = useState(stored?.text ?? "");
  const [includeNotes, setIncludeNotes] = useState(
    stored?.includeNotes ?? false,
  );
  const [release, setRelease] = useState<string | null>(
    stored?.releaseVersion ?? null,
  );
  // DG-494: the switch is on while a day is kept; turning it on proposes a week ahead.
  const [homeDate, setHomeDate] = useState<string | null>(
    stored?.homeDate ?? null,
  );
  const [pending, setPending] = useState<StoredComposer["pending"]>(
    stored?.pending ?? null,
  );
  const [checked, setChecked] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ status: "idle" });
  const [busy, setBusy] = useState<"test" | "send" | null>(null);
  const [test, setTest] = useState<TestOutcome | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    // Set on every mount: StrictMode unmounts and mounts again once, and a flag only ever
    // cleared would drop every later answer (the test, the send, the retry) for good.
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    client.overview(request.signal).then(
      (overview) => {
        if (request.signal.aborted) return;
        setState({ status: "ready", overview });
        // The latest release unless the kept draft names one that is still offered.
        setRelease((current) =>
          current && overview.releases.some((r) => r.version === current)
            ? current
            : (overview.releases[0]?.version ?? null),
        );
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setState({
          status: "error",
          message: adminErrorMessage(error),
          errorStatus: isManagedApiError(error) ? error.status : null,
        });
      },
    );
    return () => request.abort();
  }, [client, attempt]);

  const overview = state.status === "ready" ? state.overview : null;
  const releaseVersion = includeNotes && release ? release : null;
  const draft = useMemo<AnnouncementDraft>(
    () => ({ subject: subject.trim(), text, releaseVersion }),
    [subject, text, releaseVersion],
  );
  const subjectError = oneLineTextError(subject, ANNOUNCEMENT_LIMITS.subject, {
    required: ANNOUNCEMENT_LABELS.subjectRequired,
    tooLong: ANNOUNCEMENT_LABELS.subjectTooLong,
  });
  const textLength = [...text].length;
  const textError = !text.trim()
    ? ANNOUNCEMENT_LABELS.messageRequired
    : textLength > ANNOUNCEMENT_LIMITS.text
      ? ANNOUNCEMENT_LABELS.messageTooLong
      : null;
  const valid = subjectError === null && textError === null;
  const homeOn = homeDate !== null;
  const homeUntil = homeDate === null ? null : homeUntilFor(homeDate, now());
  const homeError =
    homeOn && homeUntil === null ? ANNOUNCEMENT_LABELS.homeDateInvalid : null;
  const homeLimits = homeDateLimits(now());

  // Keep the draft (and the key of a pressed send) across a reload or the consent sign-in.
  useEffect(() => {
    if (!subject && !text && !pending) {
      clearStoredComposer(storage, selfId);
      return;
    }
    writeStoredComposer(storage, selfId, {
      subject,
      text,
      includeNotes,
      releaseVersion: release,
      ...(homeDate ? { homeDate } : {}),
      pending,
    });
  }, [
    storage,
    selfId,
    subject,
    text,
    includeNotes,
    release,
    homeDate,
    pending,
  ]);

  // The preview of a complete draft, a moment after the last change.
  useEffect(() => {
    if (!valid || !overview) {
      setPreview({ status: "idle" });
      return;
    }
    const request = new AbortController();
    setPreview((current) => ({
      status: "loading",
      last:
        current.status === "ready"
          ? current.shown
          : current.status === "loading"
            ? current.last
            : null,
    }));
    const timer = setTimeout(() => {
      client.preview(draft, request.signal).then(
        (result) => {
          if (!request.signal.aborted)
            setPreview({ status: "ready", shown: { draft, preview: result } });
        },
        (error: unknown) => {
          if (request.signal.aborted || isAbort(error)) return;
          setPreview({
            status: "error",
            message: announcementErrorMessage(error),
          });
        },
      );
    }, debounceMs);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [client, draft, valid, overview, debounceMs]);

  if (state.status === "error" && isAdminUnavailable(state.errorStatus))
    return <AdminUnavailable />;

  const shown =
    preview.status === "ready"
      ? preview.shown
      : preview.status === "loading"
        ? preview.last
        : null;
  const current = shown && sameDraft(shown.draft, draft) ? shown : null;
  const recipients = current?.preview.recipients ?? overview?.recipients ?? 1;
  const tested = current?.preview.tested ?? false;
  const email = overview?.email ?? false;
  const disabled = paused || busy !== null || !overview || !email;
  // DG-494: with email off the one send button saves for Home instead, and needs the switch on.
  const homeOnly = !email;
  const primaryDisabled =
    paused || busy !== null || !overview || (homeOnly && !homeOn);

  /** Starts the consent sign-in or shows Sign in again; else the sentence to show. */
  function refused(error: unknown): string | null {
    const refusal = mailRefusal(error);
    if (refusal.kind === "message") return refusal.message;
    if (refusal.kind === "consent") startConsent();
    else setSignIn(true);
    return null;
  }

  async function runTest() {
    setChecked(true);
    if (!valid || disabled) return;
    setBusy("test");
    setTest(null);
    setSignIn(false);
    const sent = draft;
    try {
      const result = await client.test(sent);
      if (!alive.current) return;
      if (result.status === "sent") {
        setTest({ kind: "sent", remaining: result.remaining });
        // This exact draft is now tested: the confirmation drops its warning.
        setPreview((p) =>
          p.status === "ready" && sameDraft(p.shown.draft, sent)
            ? {
                status: "ready",
                shown: {
                  ...p.shown,
                  preview: { ...p.shown.preview, tested: result.tested },
                },
              }
            : p,
        );
      } else
        setTest({
          kind: "problem",
          message:
            result.status === "uncertain"
              ? ANNOUNCEMENT_LABELS.testUncertain
              : ANNOUNCEMENT_LABELS.testFailed[result.reason ?? "unavailable"],
        });
    } catch (error) {
      if (!alive.current) return;
      const message = refused(error);
      if (message) setTest({ kind: "problem", message });
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  function askToSend() {
    setChecked(true);
    if (!valid || homeError !== null || primaryDisabled) return;
    setSignIn(false);
    // Nothing is emailed for Home alone, so it is saved at once, without the send's confirmation.
    if (homeOnly) void send();
    else setConfirming(true);
  }

  async function send() {
    if (busy || !valid || homeError !== null) return;
    if (homeOnly && homeUntil === null) return;
    const attemptKey = sendKeyFor(pending, { ...draft, homeUntil }, newKey);
    // Kept before the request leaves, so a reload mid-send resends with the same key.
    setPending(attemptKey);
    writeStoredComposer(storage, selfId, {
      subject,
      text,
      includeNotes,
      releaseVersion: release,
      ...(homeDate ? { homeDate } : {}),
      pending: attemptKey,
    });
    setBusy("send");
    try {
      const saved = homeOnly
        ? await client.saveHome(attemptKey.draft, attemptKey.key)
        : null;
      const summary = homeOnly
        ? null
        : await client.send(attemptKey.draft, attemptKey.key);
      clearStoredComposer(storage, selfId);
      if (!alive.current) return;
      setPending(null);
      setSubject("");
      setText("");
      setIncludeNotes(false);
      setHomeDate(null);
      setChecked(false);
      setTest(null);
      setConfirming(false);
      if (saved && homeDate)
        toast.success(ANNOUNCEMENT_LABELS.homeSaved(homeDayLabel(homeDate)));
      else if (
        summary &&
        (summary.status === "sent" || summary.status === "sending")
      )
        toast.success(ANNOUNCEMENT_LABELS.sent(summary.recipients));
      else
        toast.warning(ANNOUNCEMENT_LABELS.sentWithFailures, {
          description: ANNOUNCEMENT_LABELS.sentWithFailuresDetail,
        });
      setAttempt((n) => n + 1);
    } catch (error) {
      if (!alive.current) return;
      setConfirming(false);
      const message = refused(error);
      if (message)
        toast.error(
          homeOnly
            ? ANNOUNCEMENT_LABELS.homeSaveFailed
            : ANNOUNCEMENT_LABELS.sendFailed,
          { description: message },
        );
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function retry(item: AnnouncementSummary) {
    if (retrying) return;
    setRetrying(item.id);
    setSignIn(false);
    try {
      const summary = await client.retry(item.id);
      if (!alive.current) return;
      if (summary.status === "sent" || summary.status === "sending")
        toast.success(ANNOUNCEMENT_LABELS.retried);
      else
        toast.warning(ANNOUNCEMENT_LABELS.sentWithFailures, {
          description: ANNOUNCEMENT_LABELS.sentWithFailuresDetail,
        });
      setAttempt((n) => n + 1);
    } catch (error) {
      if (!alive.current) return;
      const message = refused(error);
      if (message)
        toast.error(ANNOUNCEMENT_LABELS.retryFailed, { description: message });
    } finally {
      if (alive.current) setRetrying(null);
    }
  }

  const homeDay = homeDate ? homeDayLabel(homeDate) : null;
  const confirmation = sendConfirmation(recipients, tested, homeDay);
  const nearLimit = textLength >= ANNOUNCEMENT_LIMITS.textCounterFrom;
  const releases = overview?.releases ?? [];

  return (
    <div
      className="flex flex-col gap-8"
      data-settings-section="admin-announcements"
    >
      {state.status === "loading" ? (
        <StatePanel
          kind="loading"
          size="sm"
          title={ANNOUNCEMENT_LABELS.loading}
          className="min-h-0 py-4"
        />
      ) : state.status === "error" ? (
        <LoadFailure
          neutral
          message={state.message}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : null}
      {overview && !overview.email ? (
        <Alert
          variant="info"
          role="status"
          data-slot="announcements-email-unavailable"
        >
          <MailWarning aria-hidden="true" />
          <AlertDescription>
            {ANNOUNCEMENT_LABELS.emailUnavailable}{" "}
            {ANNOUNCEMENT_LABELS.emailUnavailableDetail}
          </AlertDescription>
        </Alert>
      ) : null}
      {overview ? (
        <DialogSection
          data-settings-section="announcement-composer"
          title={ANNOUNCEMENT_LABELS.composer}
          description={ANNOUNCEMENT_LABELS.composerDescription}
        >
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              askToSend();
            }}
          >
            <OneLineField
              id={`${id}-subject`}
              name="subject"
              label={ANNOUNCEMENT_LABELS.subject}
              hint={ANNOUNCEMENT_LABELS.subjectHint}
              value={subject}
              max={ANNOUNCEMENT_LIMITS.subject}
              error={checked ? subjectError : null}
              disabled={paused || busy !== null}
              onChange={setSubject}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-text`}>
                {ANNOUNCEMENT_LABELS.message}
              </Label>
              <Textarea
                id={`${id}-text`}
                name="text"
                rows={10}
                value={text}
                disabled={paused || busy !== null}
                aria-invalid={
                  (checked && textError !== null) ||
                  textLength > ANNOUNCEMENT_LIMITS.text ||
                  undefined
                }
                aria-describedby={[
                  `${id}-text-hint`,
                  ...(nearLimit ? [`${id}-text-count`] : []),
                  ...(checked && textError ? [`${id}-text-error`] : []),
                ].join(" ")}
                onChange={(event) => setText(event.currentTarget.value)}
              />
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
                <Text variant="meta" tone="muted" id={`${id}-text-hint`}>
                  {ANNOUNCEMENT_LABELS.messageHint}
                </Text>
                {nearLimit ? (
                  <span
                    id={`${id}-text-count`}
                    data-slot="announcement-text-count"
                    className={
                      textLength > ANNOUNCEMENT_LIMITS.text
                        ? "shrink-0 text-meta font-medium tabular-nums text-destructive"
                        : "shrink-0 text-meta tabular-nums text-muted-foreground"
                    }
                  >
                    {ADMIN_LABELS.counter(textLength, ANNOUNCEMENT_LIMITS.text)}
                  </span>
                ) : null}
              </div>
              {checked && textError ? (
                <p
                  id={`${id}-text-error`}
                  role="alert"
                  className="text-meta text-destructive"
                >
                  {textError}
                </p>
              ) : null}
            </div>
            <div
              className="flex flex-col gap-2"
              data-slot="announcement-release"
            >
              <span className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-notes`}
                  checked={includeNotes}
                  disabled={paused || busy !== null || releases.length === 0}
                  onCheckedChange={(value) => setIncludeNotes(value === true)}
                />
                <Label htmlFor={`${id}-notes`}>
                  {ANNOUNCEMENT_LABELS.includeNotes}
                </Label>
              </span>
              {releases.length === 0 ? (
                <Text variant="meta" tone="muted">
                  {ANNOUNCEMENT_LABELS.noReleases}
                </Text>
              ) : (
                <Select
                  value={release ?? releases[0]!.version}
                  onValueChange={setRelease}
                  disabled={!includeNotes || paused || busy !== null}
                >
                  <SelectTrigger
                    id={`${id}-release`}
                    aria-label={ANNOUNCEMENT_LABELS.release}
                    data-slot="announcement-release-picker"
                    className="w-full sm:w-80"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {releases.map((r) => (
                      <SelectItem key={r.version} value={r.version}>
                        {ANNOUNCEMENT_LABELS.releaseOption(r.version, r.title)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="flex flex-col gap-2" data-slot="announcement-home">
              <span className="flex flex-wrap items-center gap-3">
                <Switch
                  id={`${id}-home`}
                  checked={homeOn}
                  disabled={paused || busy !== null}
                  aria-describedby={`${id}-home-hint`}
                  onCheckedChange={(on) => {
                    if (!on) return setHomeDate(null);
                    const week = now();
                    week.setDate(week.getDate() + 7);
                    setHomeDate(localDateString(week));
                  }}
                />
                <Label htmlFor={`${id}-home`}>
                  {ANNOUNCEMENT_LABELS.homeSwitch}
                </Label>
                <Input
                  type="date"
                  name="home-until"
                  aria-label={ANNOUNCEMENT_LABELS.homeDate}
                  aria-invalid={(checked && homeError !== null) || undefined}
                  aria-describedby={
                    checked && homeError ? `${id}-home-error` : undefined
                  }
                  className="w-auto"
                  value={homeDate ?? ""}
                  min={homeLimits.min}
                  max={homeLimits.max}
                  disabled={!homeOn || paused || busy !== null}
                  onChange={(event) => setHomeDate(event.currentTarget.value)}
                />
              </span>
              <Text variant="meta" tone="muted" id={`${id}-home-hint`}>
                {ANNOUNCEMENT_LABELS.homeHint}
              </Text>
              {checked && homeError ? (
                <p
                  id={`${id}-home-error`}
                  role="alert"
                  className="text-meta text-destructive"
                >
                  {homeError}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                data-slot="announcement-test"
                disabled={disabled}
                onClick={() => void runTest()}
              >
                {busy === "test"
                  ? ANNOUNCEMENT_LABELS.testing
                  : ANNOUNCEMENT_LABELS.test}
              </Button>
              <Button
                type="submit"
                data-slot="announcement-send"
                disabled={primaryDisabled}
              >
                {busy === "send"
                  ? homeOnly
                    ? ANNOUNCEMENT_LABELS.homeSaving
                    : ANNOUNCEMENT_LABELS.sending
                  : homeOnly
                    ? ANNOUNCEMENT_LABELS.homeSave
                    : ANNOUNCEMENT_LABELS.send}
              </Button>
            </div>
            {test ? (
              <div
                role="status"
                data-slot="announcement-test-result"
                data-outcome={test.kind}
                className="flex flex-wrap items-center gap-2"
              >
                {test.kind === "sent" ? (
                  <>
                    <StatusBadge
                      status={{
                        label: ANNOUNCEMENT_LABELS.testSent,
                        tone: "success",
                      }}
                      size="sm"
                    />
                    <Text as="span" variant="meta" tone="muted">
                      {ANNOUNCEMENT_LABELS.testsRemaining(test.remaining)}
                    </Text>
                  </>
                ) : (
                  <Text as="span" variant="meta" className="text-destructive">
                    {test.message}
                  </Text>
                )}
              </div>
            ) : null}
            {signIn ? (
              <div
                role="alert"
                data-slot="announcement-sign-in"
                className="flex flex-wrap items-center gap-2"
              >
                <Text as="span" variant="meta" className="text-destructive">
                  {ANNOUNCEMENT_LABELS.signIn}
                </Text>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    window.location.assign(loginUrl(window.location))
                  }
                >
                  {ANNOUNCEMENT_LABELS.signInAgain}
                </Button>
              </div>
            ) : null}
          </form>
        </DialogSection>
      ) : null}
      {overview ? (
        <DialogSection
          data-settings-section="announcement-preview"
          title={ANNOUNCEMENT_LABELS.preview}
          description={ANNOUNCEMENT_LABELS.previewDescription}
        >
          {preview.status === "error" ? (
            <p
              role="alert"
              data-slot="announcement-preview-error"
              className="text-meta text-destructive"
            >
              {preview.message}
            </p>
          ) : shown ? (
            <div className="flex flex-col gap-2">
              {shown.preview.releaseDetail === "brief" ||
              shown.preview.releaseDetail === "titles" ? (
                <Text
                  variant="meta"
                  tone="muted"
                  data-slot="announcement-release-detail"
                >
                  {shown.preview.releaseDetail === "brief"
                    ? ANNOUNCEMENT_LABELS.previewBrief
                    : ANNOUNCEMENT_LABELS.previewTitles}
                </Text>
              ) : null}
              {/* Scripts, forms, plugins and same-origin access all off: the email only shows. */}
              <iframe
                sandbox=""
                srcDoc={shown.preview.html}
                title={ANNOUNCEMENT_LABELS.previewFrame}
                data-slot="announcement-preview-frame"
                className="h-[32rem] w-full rounded-md border border-border bg-background"
              />
              {preview.status === "loading" ? (
                <Text variant="meta" tone="muted" role="status">
                  {ANNOUNCEMENT_LABELS.previewLoading}
                </Text>
              ) : null}
            </div>
          ) : preview.status === "loading" ? (
            <StatePanel
              kind="loading"
              size="sm"
              title={ANNOUNCEMENT_LABELS.previewLoading}
              className="min-h-0 py-4"
            />
          ) : (
            <Text tone="muted">{ANNOUNCEMENT_LABELS.previewEmpty}</Text>
          )}
        </DialogSection>
      ) : null}
      {overview ? (
        <DialogSection
          data-settings-section="announcement-history"
          title={ANNOUNCEMENT_LABELS.history}
          description={ANNOUNCEMENT_LABELS.historyDescription}
        >
          {overview.announcements.length === 0 ? (
            <Text tone="muted">{ANNOUNCEMENT_LABELS.historyEmpty}</Text>
          ) : (
            <ul
              aria-label={ANNOUNCEMENT_LABELS.history}
              className="flex flex-col divide-y divide-border"
            >
              {overview.announcements.map((item) => (
                <AnnouncementRow
                  key={item.id}
                  item={item}
                  retrying={retrying === item.id}
                  retryDisabled={paused || retrying !== null || !email}
                  onRetry={() => void retry(item)}
                />
              ))}
            </ul>
          )}
        </DialogSection>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && busy !== "send") setConfirming(false);
        }}
        title={confirmation.title}
        description={confirmation.description}
        confirmLabel={confirmation.confirmLabel}
        cancelLabel={ANNOUNCEMENT_LABELS.cancel}
        loading={busy === "send"}
        onConfirm={() => void send()}
      >
        {/* What is about to go out, since the preview is hidden behind the dialog. */}
        <div
          data-slot="announcement-confirm-summary"
          className="flex flex-col gap-0.5"
        >
          <Text className="break-words font-medium">{draft.subject}</Text>
          {draft.releaseVersion ? (
            <Text variant="meta" tone="muted">
              {ANNOUNCEMENT_LABELS.withNotes(draft.releaseVersion)}
            </Text>
          ) : null}
        </div>
        {confirmation.warning ? (
          <Alert
            variant="warning"
            role="status"
            data-slot="announcement-untested"
          >
            <MailWarning aria-hidden="true" />
            <AlertDescription>{confirmation.warning}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

/** One sent announcement: subject, status, sender, date, recipients and what did not arrive. */
export function AnnouncementRow({
  item,
  retrying = false,
  retryDisabled = false,
  onRetry,
}: {
  item: AnnouncementSummary;
  retrying?: boolean;
  retryDisabled?: boolean;
  onRetry?: () => void;
}) {
  const failed = item.status === "failed" || item.status === "partly-failed";
  return (
    <li
      data-slot="announcement-row"
      data-announcement={item.id}
      data-status={item.status}
      className="flex flex-col gap-1 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Text as="span" className="min-w-0 break-words font-medium">
          {item.subject}
        </Text>
        <StatusBadge status={announcementStatus(item.status)} size="sm" />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {/* The button is 24 px; the margin takes the room back. */}
          <span className="-m-0.5 inline-flex">
            <PersonButton
              person={{
                subjectId: item.sender.id,
                name: item.sender.displayName,
              }}
              size="xs"
              place="other"
              line={`${formatWhen(item.createdAt)} · ${ANNOUNCEMENT_LABELS.recipients(item.recipients)}`}
            />
          </span>
          <Text as="span" variant="meta" className="truncate">
            {item.sender.displayName}
          </Text>
        </span>
        <Text as="span" variant="meta" tone="muted">
          <time dateTime={item.createdAt}>{formatWhen(item.createdAt)}</time>
        </Text>
        <Text
          as="span"
          variant="meta"
          tone="muted"
          data-slot="announcement-recipients"
        >
          {ANNOUNCEMENT_LABELS.recipients(item.recipients)}
        </Text>
        {item.releaseVersion ? (
          <Text as="span" variant="meta" tone="muted">
            {ANNOUNCEMENT_LABELS.withNotes(item.releaseVersion)}
          </Text>
        ) : null}
      </div>
      {failed ? (
        <div
          data-slot="announcement-failures"
          className="flex flex-col gap-0.5"
        >
          {item.failedBatches > 0 ? (
            <Text variant="meta" className="text-destructive">
              {ANNOUNCEMENT_LABELS.failed(
                item.failedBatches,
                item.failedPeople,
              )}
              {item.failureReason
                ? ` ${ANNOUNCEMENT_LABELS.failureReason[item.failureReason]}`
                : ""}
            </Text>
          ) : null}
          {item.uncertainPeople > 0 ? (
            <Text variant="meta" tone="muted">
              {ANNOUNCEMENT_LABELS.uncertain(item.uncertainPeople)}
            </Text>
          ) : null}
        </div>
      ) : null}
      {mayRetry(item) ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          data-slot="announcement-retry"
          aria-label={ANNOUNCEMENT_LABELS.retryOf(item.subject)}
          disabled={retryDisabled}
          onClick={onRetry}
        >
          {retrying ? ANNOUNCEMENT_LABELS.retrying : ANNOUNCEMENT_LABELS.retry}
        </Button>
      ) : null}
    </li>
  );
}
