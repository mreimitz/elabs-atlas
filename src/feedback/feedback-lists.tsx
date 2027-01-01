/**
 * DG-308 — the feedback lists in Settings. Personal → My feedback: what the person sent, with its
 * status (Sent, Filed, Failed, Closed on GitHub), date, issue link and a thumbnail of the
 * screenshot. Administration → Feedback: the GitHub repository and write-only token (Replace,
 * Clear, Save with the settings' ETag, Test connection) and every submission with its sender,
 * status, last error and Resend for a failed one. DG-309: a fixed submission says "Fixed in
 * <version>". Owner request 2026-11-05: the repository form is one compact card, the Fix notices
 * section is gone (the inbox note a release sends stays), and the submissions are a scrolling
 * list whose rows open the full submission (screenshot, every mark's comment, page) in a dialog.
 * Hiding the tab is presentation; the server answers a non-administrator 404 on every
 * administrator route.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronRight, CircleHelp } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogSection,
  DialogTitle,
  Input,
  Label,
  StatePanel,
  StatusBadge,
  Text,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { personInk } from "../comments/marks/ink";
import {
  ADMIN_PAGE_LIMIT,
  adminErrorMessage,
  isAdminUnavailable,
  AdminUnavailable,
  ListFooter,
  listState,
  useAdminList,
} from "../managed/admin/common";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
} from "../managed/client";
import { LoadFailure } from "../managed/load-failure";
import { PersonButton } from "../managed/person-card";
import { formatWhen } from "../managed/session";
import {
  feedbackClient,
  feedbackScreenshotUrl,
  type Feedback,
  type FeedbackClient,
  type FeedbackSettings,
  type FeedbackSettingsTest,
} from "./client";
import {
  FEEDBACK_LABELS,
  FEEDBACK_LIST_LABELS,
  FEEDBACK_STATUS_TONES,
} from "./labels";

/** The badge of one status: its words and tone. */
export function feedbackStatus(status: Feedback["status"]) {
  return {
    label: FEEDBACK_LABELS.status[status],
    tone: FEEDBACK_STATUS_TONES[status],
  };
}

/** The sender, with their face; it lies above the row's own click area, as the issue link does. */
function Submitter({ item }: { item: Feedback }) {
  const person = item.submitter;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="relative -m-0.5 inline-flex shrink-0">
        <PersonButton
          person={{ subjectId: person.id, name: person.displayName }}
          size="xs"
          place="other"
          line={FEEDBACK_LIST_LABELS.sentBy(formatWhen(item.createdAt))}
        />
      </span>
      <Text as="span" variant="meta" className="truncate">
        {person.displayName}
      </Text>
    </span>
  );
}

/** One submission: thumbnail, title, type, status, date and issue link (and more for admins). */
export function FeedbackRow({
  item,
  submitter,
  onOpen,
  children,
}: {
  item: Feedback;
  /** Show who sent it (the administrator list). */
  submitter?: boolean;
  /**
   * The whole row opens the submission (the administrator list): its title is the button, and
   * its click area covers the row; the issue link and Resend stay their own targets above it.
   */
  onOpen?: () => void;
  /** Extra lines and actions under the row (last error, Resend). */
  children?: ReactNode;
}) {
  return (
    <li
      data-slot="feedback-row"
      data-feedback={item.id}
      data-status={item.status}
      className={
        onOpen
          ? "relative flex items-start gap-3 px-3 py-3 transition-colors hover:bg-muted/60"
          : "flex items-start gap-3 py-3"
      }
    >
      <img
        src={feedbackScreenshotUrl(item.id)}
        alt={FEEDBACK_LIST_LABELS.screenshot(item.title)}
        loading="lazy"
        decoding="async"
        className="h-12 w-20 shrink-0 rounded-sm border border-border bg-muted object-cover object-top"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {onOpen ? (
            <button
              type="button"
              data-slot="feedback-open"
              aria-haspopup="dialog"
              aria-label={FEEDBACK_LIST_LABELS.open(item.title)}
              onClick={onOpen}
              className="min-w-0 break-words rounded-sm text-start text-body font-medium text-foreground focus-ring after:absolute after:inset-0 after:content-['']"
            >
              {item.title}
            </button>
          ) : (
            <Text as="span" className="min-w-0 break-words font-medium">
              {item.title}
            </Text>
          )}
          <StatusBadge status={feedbackStatus(item.status)} size="sm" />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {submitter ? <Submitter item={item} /> : null}
          <Text as="span" variant="meta" tone="muted">
            {FEEDBACK_LABELS.kinds[item.kind]}
          </Text>
          <Text as="span" variant="meta" tone="muted">
            <time dateTime={item.createdAt}>{formatWhen(item.createdAt)}</time>
          </Text>
          {item.issueUrl && item.issueNumber !== null ? (
            <a
              href={item.issueUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="relative rounded-sm text-meta underline underline-offset-2 focus-ring"
            >
              {FEEDBACK_LIST_LABELS.issue(item.issueNumber)}
            </a>
          ) : null}
          {item.fixedInVersion ? (
            <Text
              as="span"
              variant="meta"
              tone="muted"
              data-slot="feedback-fixed-in"
            >
              {FEEDBACK_LIST_LABELS.fixedIn(item.fixedInVersion)}
            </Text>
          ) : null}
        </div>
        {children}
      </div>
      {onOpen ? (
        <ChevronRight
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 self-center text-muted-foreground"
        />
      ) : null}
    </li>
  );
}

type MineState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: Feedback[] };

/** Settings → Personal → My feedback. */
export function MyFeedbackSection({
  client = feedbackClient(),
}: {
  client?: Pick<FeedbackClient, "mine">;
}) {
  const [state, setState] = useState<MineState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setState({ status: "loading" });
    client.mine(request.signal).then(
      (items) => {
        if (!request.signal.aborted) setState({ status: "ready", items });
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setState({ status: "error", message: managedErrorMessage(error) });
      },
    );
    return () => request.abort();
  }, [client, attempt]);
  return (
    <DialogSection
      data-settings-section="my-feedback"
      title={FEEDBACK_LIST_LABELS.mine}
      description={FEEDBACK_LIST_LABELS.mineDescription}
    >
      {state.status === "loading" ? (
        <StatePanel
          kind="loading"
          size="sm"
          title={FEEDBACK_LIST_LABELS.loading}
          className="min-h-0 py-4"
        />
      ) : state.status === "error" ? (
        <LoadFailure
          neutral
          message={state.message}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : state.items.length === 0 ? (
        <Text tone="muted">{FEEDBACK_LIST_LABELS.mineEmpty}</Text>
      ) : (
        <ul
          aria-label={FEEDBACK_LIST_LABELS.mine}
          className="flex flex-col divide-y divide-border"
        >
          {state.items.map((item) => (
            <FeedbackRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </DialogSection>
  );
}

/**
 * The ? beside the token's label: hover or focus lists the permissions GitHub must grant the
 * token (owner request 2026-11-05).
 */
function TokenPermissionsHelp() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={FEEDBACK_LIST_LABELS.tokenHelp}
            data-slot="feedback-token-help"
            className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-ring"
          >
            <CircleHelp aria-hidden="true" className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          align="start"
          className="max-w-xs"
          data-slot="feedback-token-permissions"
        >
          <span className="flex flex-col gap-1.5 py-0.5">
            <span className="font-medium">
              {FEEDBACK_LIST_LABELS.tokenPermissionsTitle}
            </span>
            <span className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              {FEEDBACK_LIST_LABELS.tokenPermissions.map(([name, grant]) => (
                <span key={name} className="contents">
                  <span className="font-medium">{name}</span>
                  <span>{grant}</span>
                </span>
              ))}
            </span>
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Settings → Administration → Feedback. */
export function AdminFeedbackTab({
  paused = false,
  client = feedbackClient(),
}: {
  paused?: boolean;
  client?: FeedbackClient;
}) {
  return (
    <div className="flex flex-col gap-8" data-settings-section="admin-feedback">
      <FeedbackSettingsSection paused={paused} client={client} />
      <FeedbackSubmissions paused={paused} client={client} />
    </div>
  );
}

type TokenChoice = "keep" | "replace" | "clear";

type SettingsState =
  | { status: "loading" }
  | { status: "error"; message: string; errorStatus: number | null }
  | { status: "ready"; settings: FeedbackSettings; etag: string | null };

function FeedbackSettingsSection({
  paused,
  client,
}: {
  paused: boolean;
  client: Pick<FeedbackClient, "settings" | "saveSettings" | "testSettings">;
}) {
  const id = useId();
  const [state, setState] = useState<SettingsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [repository, setRepository] = useState("");
  const [tokenChoice, setTokenChoice] = useState<TokenChoice>("keep");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [test, setTest] = useState<FeedbackSettingsTest | null>(null);

  useEffect(() => {
    const request = new AbortController();
    setState({ status: "loading" });
    client.settings(request.signal).then(
      ({ settings, etag }) => {
        if (request.signal.aborted) return;
        setState({ status: "ready", settings, etag });
        setRepository(settings.repository ?? "");
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setState({
          status: "error",
          message: managedErrorMessage(error),
          errorStatus: isManagedApiError(error) ? error.status : null,
        });
      },
    );
    return () => request.abort();
  }, [client, attempt]);

  if (state.status === "error" && isAdminUnavailable(state.errorStatus))
    return <AdminUnavailable />;

  const settings = state.status === "ready" ? state.settings : null;
  const trimmed = repository.trim();
  const repositoryChanged = settings
    ? trimmed !== (settings.repository ?? "")
    : false;
  const tokenChanged =
    tokenChoice === "clear" ||
    (tokenChoice === "replace" && token.trim() !== "");
  const dirty = repositoryChanged || tokenChanged;
  const validRepository =
    trimmed === "" || /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(trimmed);

  async function save() {
    if (state.status !== "ready" || !dirty || !validRepository || busy) return;
    setBusy("save");
    setProblem(null);
    setNotice(null);
    setTest(null);
    try {
      const next = await client.saveSettings(
        {
          repository: trimmed === "" ? null : trimmed,
          ...(tokenChoice === "clear"
            ? { token: null }
            : tokenChoice === "replace" && token.trim()
              ? { token: token.trim() }
              : {}),
        },
        state.etag,
      );
      setState({ status: "ready", settings: next.settings, etag: next.etag });
      setRepository(next.settings.repository ?? "");
      setTokenChoice("keep");
      setToken("");
      setNotice(FEEDBACK_LIST_LABELS.saved);
    } catch (error) {
      setProblem(adminErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function runTest() {
    if (busy || dirty) return;
    setBusy("test");
    setProblem(null);
    setNotice(null);
    try {
      setTest(await client.testSettings());
    } catch (error) {
      setProblem(adminErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  const disabled = paused || busy !== null;
  return (
    <DialogSection
      data-settings-section="feedback-settings"
      title={FEEDBACK_LIST_LABELS.adminSettings}
      description={FEEDBACK_LIST_LABELS.adminSettingsDescription}
    >
      {state.status === "loading" ? (
        <StatePanel
          kind="loading"
          size="sm"
          title={FEEDBACK_LIST_LABELS.loading}
          className="min-h-0 py-4"
        />
      ) : state.status === "error" ? (
        <LoadFailure
          neutral
          message={state.message}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        <form
          className="flex flex-col gap-3 rounded-md border border-border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-repository`}>
                {FEEDBACK_LIST_LABELS.repository}
              </Label>
              <Input
                id={`${id}-repository`}
                value={repository}
                onChange={(event) => setRepository(event.target.value)}
                placeholder={FEEDBACK_LIST_LABELS.repositoryPlaceholder}
                disabled={disabled}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!validRepository || undefined}
                aria-describedby={`${id}-repository-hint`}
              />
              <Text
                id={`${id}-repository-hint`}
                variant="meta"
                tone="muted"
                className={validRepository ? "sr-only" : "text-destructive"}
              >
                {FEEDBACK_LIST_LABELS.repositoryHint}
              </Text>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-center gap-1">
                <Label
                  htmlFor={
                    tokenChoice === "replace" ? `${id}-token` : undefined
                  }
                  id={`${id}-token-label`}
                >
                  {FEEDBACK_LIST_LABELS.token}
                </Label>
                <TokenPermissionsHelp />
              </div>
              {tokenChoice === "replace" ? (
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-token`}
                    type="password"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    disabled={disabled}
                    autoComplete="new-password"
                    spellCheck={false}
                    autoFocus
                    aria-describedby={`${id}-token-hint`}
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      setTokenChoice("keep");
                      setToken("");
                    }}
                  >
                    {FEEDBACK_LIST_LABELS.keepToken}
                  </Button>
                </div>
              ) : (
                <div className="flex min-h-9 flex-wrap items-center gap-2">
                  <Text
                    as="span"
                    data-slot="feedback-token-state"
                    tone={settings?.tokenSet ? "default" : "muted"}
                    className="me-auto"
                  >
                    {settings?.tokenSet
                      ? FEEDBACK_LIST_LABELS.tokenSet(settings.tokenHint)
                      : FEEDBACK_LIST_LABELS.tokenUnset}
                  </Text>
                  {tokenChoice === "keep" ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        onClick={() => setTokenChoice("replace")}
                      >
                        {FEEDBACK_LIST_LABELS.replaceToken}
                      </Button>
                      {settings?.tokenSet ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={disabled}
                          onClick={() => setTokenChoice("clear")}
                        >
                          {FEEDBACK_LIST_LABELS.clearToken}
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => setTokenChoice("keep")}
                    >
                      {FEEDBACK_LIST_LABELS.keepToken}
                    </Button>
                  )}
                </div>
              )}
              {tokenChoice === "clear" ? (
                <Text role="status" variant="meta" tone="muted">
                  {FEEDBACK_LIST_LABELS.tokenCleared}
                </Text>
              ) : null}
            </div>
          </div>
          <Text id={`${id}-token-hint`} variant="meta" tone="muted">
            {FEEDBACK_LIST_LABELS.tokenHint}
          </Text>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3">
            {dirty ? (
              <Text as="span" variant="meta" tone="muted">
                {FEEDBACK_LIST_LABELS.saveBeforeTest}
              </Text>
            ) : settings?.updatedBy && settings.updatedAt ? (
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="-m-0.5 inline-flex shrink-0">
                  <PersonButton
                    person={{
                      subjectId: settings.updatedBy.id,
                      name: settings.updatedBy.displayName,
                    }}
                    size="xs"
                    place="other"
                    line={FEEDBACK_LIST_LABELS.updatedBy(
                      settings.updatedBy.displayName,
                      formatWhen(settings.updatedAt),
                    )}
                  />
                </span>
                <Text as="span" variant="meta" tone="muted">
                  {FEEDBACK_LIST_LABELS.updatedBy(
                    settings.updatedBy.displayName,
                    formatWhen(settings.updatedAt),
                  )}
                </Text>
              </span>
            ) : null}
            <div className="ms-auto flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || dirty || !settings?.repository}
                onClick={() => void runTest()}
              >
                {busy === "test"
                  ? FEEDBACK_LIST_LABELS.testing
                  : FEEDBACK_LIST_LABELS.test}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={disabled || !dirty || !validRepository}
              >
                {busy === "save"
                  ? FEEDBACK_LIST_LABELS.saving
                  : FEEDBACK_LIST_LABELS.save}
              </Button>
            </div>
          </div>
          {problem ? (
            <p role="alert" className="text-meta text-destructive">
              {problem}
            </p>
          ) : null}
          {notice ? (
            <Text role="status" variant="meta" tone="muted">
              {notice}
            </Text>
          ) : null}
          {test ? (
            <div
              role="status"
              data-slot="feedback-test-result"
              data-ok={test.ok || undefined}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <StatusBadge
                status={{
                  label: test.ok
                    ? FEEDBACK_LIST_LABELS.testOk
                    : FEEDBACK_LIST_LABELS.testProblem(
                        test.problem ?? FEEDBACK_LABELS.status.failed,
                      ),
                  tone: test.ok ? "success" : "destructive",
                }}
                size="sm"
              />
              <Text as="span" variant="meta" tone="muted">
                {FEEDBACK_LIST_LABELS.testRights(
                  test.canWriteIssues,
                  test.canWriteContents,
                )}
              </Text>
            </div>
          ) : null}
        </form>
      )}
    </DialogSection>
  );
}

/** The tallest the submissions list grows before it scrolls inside the tab. */
export const SUBMISSIONS_MAX_HEIGHT_CLASS = "max-h-[26rem]";

/**
 * The detail's two panes from `lg` up (owner request 2026-11-05): the picture fills the left and
 * is never cropped; the comments, the page and any error share a column on the right that scrolls
 * by itself, so twenty marks never push the picture away. Narrower, the panes stack and the whole
 * body scrolls.
 */
export const DETAIL_PANES_CLASS =
  "flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-6 lg:overflow-hidden";

/**
 * One submission in full, for the administrator, in a near full-screen dialog: status, sender,
 * type, date, issue and release in the header; the marked screenshot on the left (a link opens it
 * full size); each mark's comment in order, the page it was sent from and the last error in a
 * column on the right that scrolls on its own; Resend for a failed one and Close in the footer.
 */
export function FeedbackDetail({
  item,
  resending,
  onResend,
  paused,
}: {
  item: Feedback;
  resending: boolean;
  onResend: () => void;
  paused: boolean;
}) {
  const screenshot = feedbackScreenshotUrl(item.id);
  const commentsId = useId();
  // The numbers wear the sender's ink, the colour their marks have on the screenshot.
  const markInk = {
    backgroundColor: personInk(item.submitter.id),
    color: "var(--card)",
  };
  return (
    <DialogShell
      variant="frame"
      size="full"
      // Header and footer at their height, the panes take the rest. brand-ui's own
      // `has-[dialog-body]` rows are not in Atlas's stylesheet, so the frame says it.
      className="grid-rows-[auto_minmax(0,1fr)_auto]"
      data-slot="feedback-detail"
      data-feedback={item.id}
    >
      {/* pe-8: the corner close button sits over the header's end. */}
      <DialogHeader className="pe-8">
        <DialogTitle className="break-words">{item.title}</DialogTitle>
        <DialogDescription>
          {FEEDBACK_LIST_LABELS.detailDescription}
        </DialogDescription>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1">
          <StatusBadge status={feedbackStatus(item.status)} size="sm" />
          <Submitter item={item} />
          <Text as="span" variant="meta" tone="muted">
            {FEEDBACK_LABELS.kinds[item.kind]}
          </Text>
          <Text as="span" variant="meta" tone="muted">
            <time dateTime={item.createdAt}>{formatWhen(item.createdAt)}</time>
          </Text>
          {item.issueUrl && item.issueNumber !== null ? (
            <a
              href={item.issueUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm text-meta underline underline-offset-2 focus-ring"
            >
              {FEEDBACK_LIST_LABELS.issue(item.issueNumber)}
            </a>
          ) : null}
          {item.fixedInVersion ? (
            <Text as="span" variant="meta" tone="muted">
              {FEEDBACK_LIST_LABELS.fixedIn(item.fixedInVersion)}
            </Text>
          ) : null}
        </div>
      </DialogHeader>
      {/* Not a tab stop: from lg up the body never scrolls (its panes do), and narrower the
          picture's link and the comments column already take focus inside it. */}
      <DialogBody
        tabIndex={-1}
        data-slot="feedback-detail-body"
        className={DETAIL_PANES_CLASS}
      >
        <div
          data-slot="feedback-detail-picture"
          className="relative shrink-0 lg:min-h-0"
        >
          <a
            href={screenshot}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={FEEDBACK_LIST_LABELS.openScreenshot}
            data-slot="feedback-detail-screenshot-link"
            // From lg the link fills its pane and the picture is contained in it: a wide
            // screenshot spans the width, a tall one the height, neither is cropped.
            className="flex items-center justify-center overflow-hidden rounded-md border border-border bg-muted focus-ring lg:absolute lg:inset-0"
          >
            <img
              src={screenshot}
              alt={FEEDBACK_LIST_LABELS.screenshot(item.title)}
              decoding="async"
              data-slot="feedback-detail-screenshot"
              className="block h-auto w-full lg:max-h-full lg:w-auto lg:max-w-full lg:object-contain"
            />
          </a>
        </div>
        <section
          role="region"
          aria-labelledby={commentsId}
          tabIndex={0}
          data-slot="feedback-detail-comments"
          className="flex flex-col gap-5 rounded-sm focus-ring lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pe-1"
        >
          {item.description ? (
            <section
              aria-label={FEEDBACK_LIST_LABELS.description}
              className="flex flex-col gap-2"
            >
              <h3 className="text-body font-medium">
                {FEEDBACK_LIST_LABELS.description}
              </h3>
              <Text
                as="p"
                className="whitespace-pre-wrap break-words"
                data-slot="feedback-detail-description"
              >
                {item.description}
              </Text>
            </section>
          ) : null}
          {item.lastError ? (
            <Text
              variant="meta"
              className="break-words text-destructive"
              data-slot="feedback-detail-last-error"
            >
              {FEEDBACK_LIST_LABELS.lastError(item.lastError)}
            </Text>
          ) : null}
          <div className="flex flex-col gap-2">
            <h3
              id={commentsId}
              // Stays in view while a long list scrolls under it.
              className="flex items-baseline gap-2 bg-card text-body font-medium lg:sticky lg:top-0 lg:z-10 lg:pb-1"
            >
              {FEEDBACK_LIST_LABELS.comments}
              <Text
                as="span"
                variant="meta"
                tone="muted"
                data-slot="feedback-detail-mark-count"
              >
                {item.marks.length}
              </Text>
            </h3>
            {item.marks.length === 0 ? (
              <Text variant="meta" tone="muted">
                {FEEDBACK_LIST_LABELS.noMarks}
              </Text>
            ) : (
              <ol
                className="flex flex-col gap-3"
                data-slot="feedback-detail-marks"
              >
                {item.marks.map((mark) => (
                  <li
                    key={mark.number}
                    data-mark={mark.number}
                    className="flex items-start gap-2.5"
                  >
                    <span
                      aria-hidden="true"
                      data-slot="feedback-detail-mark-number"
                      className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-caption font-semibold"
                      style={markInk}
                    >
                      {mark.number}
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <Text as="span" variant="meta" tone="muted">
                        {FEEDBACK_LIST_LABELS.mark(
                          mark.number,
                          FEEDBACK_LABELS.shapes[mark.shape],
                        )}
                      </Text>
                      <Text
                        as="span"
                        tone={mark.comment ? "default" : "muted"}
                        className="whitespace-pre-wrap break-words"
                      >
                        {mark.comment || FEEDBACK_LIST_LABELS.noComment}
                      </Text>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div className="flex flex-col gap-1 border-t border-border pt-4">
            <h3 className="text-body font-medium">
              {FEEDBACK_LIST_LABELS.page}
            </h3>
            {item.page.documentTitle ? (
              <Text className="break-words">{item.page.documentTitle}</Text>
            ) : null}
            <Text variant="meta" tone="muted" className="break-all">
              {item.page.url}
            </Text>
          </div>
        </section>
      </DialogBody>
      <DialogFooter>
        {item.status === "failed" ? (
          <Button
            type="button"
            variant="outline"
            disabled={paused || resending}
            aria-busy={resending || undefined}
            data-slot="feedback-detail-resend"
            onClick={onResend}
          >
            {resending
              ? FEEDBACK_LIST_LABELS.resending
              : FEEDBACK_LIST_LABELS.resend}
          </Button>
        ) : null}
        <DialogClose asChild>
          <Button
            type="button"
            variant="outline"
            data-slot="dialog-shell-close"
          >
            {FEEDBACK_LIST_LABELS.close}
          </Button>
        </DialogClose>
      </DialogFooter>
    </DialogShell>
  );
}

function FeedbackSubmissions({
  paused,
  client,
}: {
  paused: boolean;
  client: Pick<FeedbackClient, "adminList" | "resend">;
}) {
  const { pager, state } = useAdminList<Feedback>((cursor, signal) =>
    client.adminList({ cursor, limit: ADMIN_PAGE_LIMIT, signal }),
  );
  const [resending, setResending] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId
    ? (state.items.find((item) => item.id === openId) ?? null)
    : null;
  const status = listState(
    state,
    () => void pager.retry(),
    FEEDBACK_LIST_LABELS.loading,
  );

  async function resend(item: Feedback) {
    if (resending) return;
    setResending(item.id);
    try {
      pager.replace(await client.resend(item.id));
      toast.success(FEEDBACK_LIST_LABELS.resent);
    } catch (error) {
      toast.error(FEEDBACK_LIST_LABELS.resendFailed, {
        description: adminErrorMessage(error),
      });
    } finally {
      setResending(null);
    }
  }

  return (
    <DialogSection
      data-settings-section="feedback-submissions"
      title={FEEDBACK_LIST_LABELS.submissions}
      description={FEEDBACK_LIST_LABELS.submissionsDescription}
    >
      {status ??
        (state.items.length === 0 && !state.cursor ? (
          <Text tone="muted">{FEEDBACK_LIST_LABELS.submissionsEmpty}</Text>
        ) : (
          <ul
            aria-label={FEEDBACK_LIST_LABELS.submissions}
            data-slot="feedback-submissions-list"
            className={`flex flex-col divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border ${SUBMISSIONS_MAX_HEIGHT_CLASS}`}
          >
            {state.items.map((item) => (
              <FeedbackRow
                key={item.id}
                item={item}
                submitter
                onOpen={() => setOpenId(item.id)}
              >
                {item.lastError ? (
                  <Text
                    variant="meta"
                    tone="muted"
                    data-slot="feedback-last-error"
                    className="break-words"
                  >
                    {FEEDBACK_LIST_LABELS.lastError(item.lastError)}
                  </Text>
                ) : null}
                {item.status === "failed" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="relative self-start"
                    data-slot="feedback-resend"
                    aria-label={FEEDBACK_LIST_LABELS.resendOf(item.title)}
                    disabled={paused || resending !== null}
                    onClick={() => void resend(item)}
                  >
                    {resending === item.id
                      ? FEEDBACK_LIST_LABELS.resending
                      : FEEDBACK_LIST_LABELS.resend}
                  </Button>
                ) : null}
              </FeedbackRow>
            ))}
          </ul>
        ))}
      <ListFooter state={state} pager={pager} />
      <Dialog
        open={open !== null}
        onOpenChange={(next) => {
          if (!next) setOpenId(null);
        }}
      >
        {open ? (
          <FeedbackDetail
            item={open}
            paused={paused}
            resending={resending === open.id}
            onResend={() => void resend(open)}
          />
        ) : null}
      </Dialog>
    </DialogSection>
  );
}
