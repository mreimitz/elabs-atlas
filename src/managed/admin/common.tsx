/**
 * Shared pieces of the Administration tabs (DG-73 owner decisions of 2026-10-04): the people
 * list and its name order, the "not available" state, status and administrator badges, the
 * sentences for refused commands, the guard that keeps a dialog open while its command is in
 * flight, and the one-line audit text field. Administrators manage people and folder
 * ownership; they never see content through this surface.
 */
import { organizationName } from "../../pack/wording";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { Building2, ShieldCheck, UserX } from "lucide-react";
import {
  Badge,
  Button,
  Input,
  Label,
  StatePanel,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { isManagedApiError, managedErrorMessage } from "../client";
import { PLAIN_TEXT, type Page } from "../guards";
import {
  createPager,
  usePager,
  type Pager,
  type PagerOptions,
  type PagerState,
} from "../pager";
import { LoadFailure } from "../load-failure";
import { PersonAvatar } from "../person-avatar";
import { formatWhen } from "../session";
import { managedClient } from "../store";
import { LOADER_TIMEOUT_MS } from "../timed-loader";
import type { AdminUser, AdminUserFilter, Eligibility } from "./guards";

export const ADMIN_PAGE_LIMIT = 50;

export const ADMIN_LABELS = {
  unavailable: "Administration is not available",
  unavailableDetail:
    "Your administrator role may have changed, or your session has ended. Reload Atlas to check.",
  loading: "Loading…",
  retry: "Try again",
  more: "Load more",
  moreLoading: "Loading…",
  you: "You",
  active: "Active",
  suspended: "Suspended",
  eligibility: {
    eligible: "Directory: eligible",
    ineligible: "Directory: not eligible",
    unknown: "Directory: not checked yet",
  } satisfies Record<Eligibility, string>,
  group: "Company group",
  atlasGrant: "Granted in Atlas",
  groupHint: "Managed in the company directory",
  lastSignIn: (when: string) => `Last sign-in ${when}`,
  neverSignedIn: "Never signed in",
  suspendedOn: (when: string) => `Suspended ${when}`,
  sessions: (n: number) => `${n} active ${n === 1 ? "session" : "sessions"}`,
  apiKeys: (n: number) => `${n} active API ${n === 1 ? "key" : "keys"}`,
  paused: `Changes are paused while Atlas cannot reach the ${organizationName} directory. You can still look.`,
  partial:
    "Only the people loaded so far are shown. Load more to see everyone.",
  sortedPartial:
    "Sorted by name among the people loaded so far. Load more to see everyone.",
  changed: "This changed since you opened it. Close this dialog and try again.",
  personChanged: (name: string) =>
    `Someone changed ${name} since you opened this dialog. Close it and try again.`,
  oneLine: "Use one line of plain text, without line breaks or tabs.",
  /** The visible limit of a one-line field. */
  counter: (count: number, max: number) =>
    `${count.toLocaleString("en")} of ${max.toLocaleString("en")} characters`,
} as const;

// Locale-aware name order: "Émile" sorts with "E", "anna" with "Anna". Case and accents only
// break ties between otherwise equal names.
const NAME_BASE = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});
const NAME_VARIANT = new Intl.Collator(undefined, { numeric: true });

/**
 * People in name order (wave-2 review of DG-73): locale-aware, and stable whatever page a
 * person arrived in (the server pages by subject ID), because equal names fall back to the
 * Atlas subject ID. Returns a new array.
 */
export function byDisplayName<T extends Pick<AdminUser, "id" | "displayName">>(
  users: readonly T[],
): T[] {
  return [...users].sort(
    (a, b) =>
      NAME_BASE.compare(a.displayName, b.displayName) ||
      NAME_VARIANT.compare(a.displayName, b.displayName) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * The characters an audit text may not hold: C0 controls (tab and line breaks among them), DEL
 * and C1 controls. The server refuses them in a suspension reason (`SuspensionRequest`, one
 * line) and in a recovery reason or ticket (folder-services `auditText`) with a bare 400.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/u;

/**
 * A required one-line audit text (a reason, a ticket reference) of at most `max` characters,
 * or the sentence saying what to change. Surrounding whitespace is ignored; callers send the
 * trimmed text.
 */
export function oneLineTextError(
  raw: string,
  max: number,
  messages: { required: string; tooLong: string },
): string | null {
  const text = raw.trim();
  if (!text) return messages.required;
  if (CONTROL_CHARACTER.test(text) || !PLAIN_TEXT.test(text))
    return ADMIN_LABELS.oneLine;
  if ([...text].length > max) return messages.tooLong;
  return null;
}

/**
 * True when this administrator route is not available to the caller: 404 (not or no longer
 * an administrator) or 401 (the session ended; also the answer of a server without the route).
 */
export function isAdminUnavailable(status: number | null): boolean {
  return status === 404 || status === 401;
}

/**
 * What one command's refusals mean, in its own words. The mounted administration routes
 * (server/managed/routes/admin.mjs `adminError`) answer every refused rule 409 `conflict`
 * (self-suspension, self-grant, the last administrator, a handover to oneself or one that is no
 * longer needed) and a stale `If-Match` 412 (428 when missing); 403 is only a failed CSRF check.
 */
export interface RefusalSentences {
  /** 409 `conflict`: the rule the server refused, or a change at the same moment. */
  conflict?: string;
  /** 412/428: changed since the dialog read it. Default: `ADMIN_LABELS.changed`. */
  stale?: string;
  /** 400 `invalid-request`: what the input must look like. */
  invalid?: string;
}

/**
 * The sentence for a refused administrator command. A string is the 409 sentence alone. 404
 * means the caller is no longer an administrator (or the session ended); everything else,
 * 403 `csrf-invalid` among it, keeps the shared sentence.
 */
export function adminErrorMessage(
  error: unknown,
  sentences: string | RefusalSentences = {},
): string {
  const { conflict, stale, invalid }: RefusalSentences =
    typeof sentences === "string" ? { conflict: sentences } : sentences;
  if (isManagedApiError(error)) {
    if (error.code === "conflict" && conflict) return conflict;
    if (
      error.code === "precondition-failed" ||
      error.code === "precondition-required"
    )
      return stale ?? ADMIN_LABELS.changed;
    if (error.code === "invalid-request" && invalid) return invalid;
    if (error.status === 404)
      return `${ADMIN_LABELS.unavailable}. ${ADMIN_LABELS.unavailableDetail}`;
  }
  return managedErrorMessage(error);
}

/**
 * A command in flight keeps its dialog open (wave-2 review of DG-73: no silent failures).
 * `mayClose()` is false from `start()` until `finish()`, read synchronously, so an Escape, a
 * click outside, the close button or Cancel in the same moment cannot slip through a stale
 * render. Dialogs use it in their `onOpenChange`, `onEscapeKeyDown` and `onInteractOutside`,
 * and disable Cancel while `pending`.
 *
 * `alive()` is false once the dialog's component unmounted (Settings closed underneath it,
 * browser Back): a refusal that arrives then is reported as a toast instead of being lost.
 */
export function useCommandGuard() {
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const start = useCallback(() => {
    inFlight.current = true;
    setPending(true);
  }, []);
  const finish = useCallback(() => {
    inFlight.current = false;
    setPending(false);
  }, []);
  const mayClose = useCallback(() => !inFlight.current, []);
  const alive = useCallback(() => mounted.current, []);
  return { pending, start, finish, mayClose, alive };
}

/**
 * A required one-line audit text (a suspension or handover reason, a ticket reference) with
 * its limit always visible (wave-2 review of DG-73). A single-line input like the text the
 * server accepts (a pasted line break never arrives), the limit in the hint and as a running
 * count of characters (code points, as the server counts), and the field's message. Nothing
 * is cut off silently: an over-long text shows its count and is refused when submitted.
 */
export function OneLineField({
  id,
  name,
  label,
  hint,
  value,
  max,
  error,
  disabled,
  onChange,
}: {
  id: string;
  name: string;
  label: string;
  hint: string;
  value: string;
  max: number;
  error: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const count = [...value].length;
  const over = count > max;
  const described = [
    `${id}-hint`,
    `${id}-count`,
    ...(error ? [`${id}-error`] : []),
  ].join(" ");
  return (
    <div className="flex flex-col gap-2" data-slot="admin-one-line-field">
      <Label htmlFor={id}>{label}</Label>
      {/* One line, like the text the server accepts: Enter submits. */}
      <Input
        id={id}
        name={name}
        autoComplete="off"
        value={value}
        disabled={disabled}
        aria-invalid={error !== null || over || undefined}
        aria-describedby={described}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          onChange(event.target.value)
        }
      />
      {/* The count keeps its own column, however far the hint wraps. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
        <Text variant="meta" tone="muted" id={`${id}-hint`}>
          {hint}
        </Text>
        <span
          id={`${id}-count`}
          data-slot="admin-one-line-count"
          className={cn(
            "shrink-0 text-meta tabular-nums",
            over ? "font-medium text-destructive" : "text-muted-foreground",
          )}
        >
          {ADMIN_LABELS.counter(count, max)}
        </span>
      </div>
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-meta text-destructive"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The pager of every Administration list (DG-190): a page the server has not answered after
 * 8 seconds becomes "Could not load" with Retry. The clock is injectable for the tests.
 */
export function createAdminPager<T extends { id: string }>(
  fetchPage: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
  clock?: PagerOptions["clock"],
): Pager<T> {
  return createPager<T>(fetchPage, { timeoutMs: LOADER_TIMEOUT_MS, clock });
}

/** One cursor-paged list of people for a status filter, loaded on mount. */
export function useAdminPeople(status: AdminUserFilter): {
  pager: Pager<AdminUser>;
  state: PagerState<AdminUser>;
} {
  const pager = useMemo(
    () =>
      createAdminPager<AdminUser>((cursor, signal) =>
        managedClient().listAdminUsers({
          status,
          cursor,
          limit: ADMIN_PAGE_LIMIT,
          signal,
        }),
      ),
    [status],
  );
  const state = usePager<AdminUser>(pager);
  useEffect(() => {
    void pager.load();
    return () => pager.abort();
  }, [pager]);
  return { pager, state };
}

/** A paged list of anything (orphaned folders), loaded on mount. */
export function useAdminList<T extends { id: string }>(
  fetchPage: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
): { pager: Pager<T>; state: PagerState<T> } {
  const [pager] = useState(() => createAdminPager<T>(fetchPage));
  const state = usePager<T>(pager);
  useEffect(() => {
    void pager.load();
    return () => pager.abort();
  }, [pager]);
  return { pager, state };
}

export function AdminUnavailable() {
  return (
    <div data-slot="admin-unavailable">
      <StatePanel
        kind="empty"
        icon={<ShieldCheck aria-hidden="true" />}
        title={ADMIN_LABELS.unavailable}
        description={ADMIN_LABELS.unavailableDetail}
        className="min-h-0 py-8"
      />
    </div>
  );
}

/** The loading, refusal and "not available" states of a list, else `null`. */
export function listState<T>(
  state: PagerState<T>,
  onRetry: () => void,
  loading: string = ADMIN_LABELS.loading,
): ReactNode {
  if (state.status === "error" && isAdminUnavailable(state.errorStatus))
    return <AdminUnavailable />;
  if (state.status === "error" && state.items.length === 0)
    return (
      <div data-slot="admin-load-failure">
        <LoadFailure neutral message={state.error} onRetry={onRetry} />
      </div>
    );
  if (
    (state.status === "loading" || state.status === "idle") &&
    state.items.length === 0
  )
    return (
      <StatePanel kind="loading" title={loading} className="min-h-0 py-8" />
    );
  return null;
}

/** "Load more" and the inline error for a later page. */
export function ListFooter<T>({
  state,
  pager,
}: {
  state: PagerState<T>;
  pager: Pager<T & { id: string }>;
}) {
  return (
    <>
      {state.items.length > 0 && state.status === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <Text variant="caption" tone="muted">
            {state.error}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void pager.retry()}
          >
            {ADMIN_LABELS.retry}
          </Button>
        </div>
      ) : null}
      {state.cursor && state.status !== "error" ? (
        <Button
          variant="secondary"
          className="self-start"
          disabled={state.status === "loading"}
          onClick={() => void pager.load(true)}
        >
          {state.status === "loading"
            ? ADMIN_LABELS.moreLoading
            : ADMIN_LABELS.more}
        </Button>
      ) : null}
    </>
  );
}

export function StatusBadge({ user }: { user: Pick<AdminUser, "status"> }) {
  return user.status === "suspended" ? (
    <Badge variant="destructive">
      <UserX aria-hidden="true" className="size-3" />
      {ADMIN_LABELS.suspended}
    </Badge>
  ) : (
    <Badge variant="success">{ADMIN_LABELS.active}</Badge>
  );
}

/** Why someone is an administrator; nothing for an employee. */
export function AdministratorBadges({
  user,
}: {
  user: Pick<AdminUser, "administrator">;
}) {
  return (
    <>
      {user.administrator.group ? (
        <Badge variant="info" title={ADMIN_LABELS.groupHint}>
          <Building2 aria-hidden="true" className="size-3" />
          {ADMIN_LABELS.group}
        </Badge>
      ) : null}
      {user.administrator.atlas ? (
        <Badge variant="info">
          <ShieldCheck aria-hidden="true" className="size-3" />
          {ADMIN_LABELS.atlasGrant}
        </Badge>
      ) : null}
    </>
  );
}

/** The person's name with a "You" badge for the signed-in administrator. */
export function PersonName({
  user,
  self,
}: {
  user: Pick<AdminUser, "id" | "displayName">;
  self: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <PersonAvatar
        subjectId={user.id}
        name={user.displayName}
        className="shrink-0"
      />
      <span className="min-w-0 truncate font-medium" title={user.displayName}>
        {user.displayName}
      </span>
      {self ? <Badge variant="secondary">{ADMIN_LABELS.you}</Badge> : null}
    </span>
  );
}

/** One line of facts: last sign-in, suspension, sessions and keys. */
export function PersonFacts({ user }: { user: AdminUser }) {
  const facts = [
    user.lastSignInAt
      ? ADMIN_LABELS.lastSignIn(formatWhen(user.lastSignInAt))
      : ADMIN_LABELS.neverSignedIn,
    ...(user.suspendedAt
      ? [ADMIN_LABELS.suspendedOn(formatWhen(user.suspendedAt))]
      : []),
    ADMIN_LABELS.sessions(user.activeSessions),
    ADMIN_LABELS.apiKeys(user.activeApiKeys),
  ];
  return (
    <Text variant="meta" tone="muted">
      {facts.join(" · ")}
    </Text>
  );
}
