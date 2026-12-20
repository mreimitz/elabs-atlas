/**
 * DG-400 S4: Settings → Administration → Provisioning. A platform administrator connects the
 * organization's identity provider to Atlas over SCIM, so that people it removes or moves
 * between groups lose or change their access in Atlas at once.
 *
 * - The SCIM base address to enter in the identity provider, with Copy.
 * - The active provisioning tokens, newest first: name, prefix, created, expires, last used,
 *   each with Revoke… (a confirmation; the identity provider using it stops at once).
 * - "Create token…" (the screen's one accent): a name and a validity in days, then the secret,
 *   shown once with Copy. The secret lives in the dialog's own flow (`createTokenFlow`) only
 *   while the dialog shows it: never in a shared store, storage, URL, toast or log. The dialog
 *   cannot be dismissed while the create is out, and closing it drops the secret.
 * - At the token limit Create is off and the limit's sentence says why; the server's 409 says
 *   the same. The limit and the validity bounds come from `PROVISIONING_TOKEN_RULES` only.
 * - Where the server does not offer provisioning (no enterprise single sign-on: every route
 *   answers 404) the tab says so in plain words and offers nothing.
 */
import {
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Check, Copy, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogSection,
  Input,
  Label,
  Text,
  toast,
  useCopyToClipboard,
} from "@elabs-ai/components-ui";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
} from "../managed/client";
import { LoadFailure } from "../managed/load-failure";
import { formatWhen } from "../managed/session";
import { holdSessionEnd } from "../managed/session-end";
import { DialogShell } from "../shell/dialog-shell";
import {
  PROVISIONING_TOKEN_RULES,
  provisioningClient,
  scimBaseAddress,
  type CreatedProvisioningToken,
  type ProvisioningClient,
  type ProvisioningToken,
} from "./provisioning-client";
import {
  atTokenLimit,
  createTokenFlow,
  tokenDays,
  tokenNameProblem,
  TOKEN_NAME_MAX,
} from "./provisioning-model";

const { limit: LIMIT, days: DAYS } = PROVISIONING_TOKEN_RULES;

export const PROVISIONING_LABELS = {
  description:
    "Connect your organization’s identity provider over SCIM. When it removes someone or moves them between groups, their access to Atlas changes at once.",
  loading: "Loading the provisioning tokens…",
  unavailableTitle: "Provisioning",
  unavailable:
    "Provisioning works once Atlas signs people in through your organization’s identity provider with single sign-on.",
  addressTitle: "SCIM base address",
  addressDescription:
    "Enter this address in your identity provider’s provisioning settings, with a token below.",
  addressLabel: "SCIM base address",
  copyAddress: "Copy address",
  tokensTitle: "Tokens",
  tokensDescription: `Your identity provider presents a token with every request. Each one expires; at most ${LIMIT} can be active at once.`,
  create: "Create token…",
  list: "Provisioning tokens",
  empty: "No token yet. Create one for your identity provider.",
  count: (active: number) => `${active} of ${LIMIT} active tokens`,
  atLimit: `${LIMIT} tokens are active, the most allowed. Revoke one to create another.`,
  created: "Created",
  expires: "Expires",
  lastUsed: "Last used",
  never: "Never",
  revoke: "Revoke…",
  revokeLabel: (name: string) => `Revoke ${name}`,
  revokeTitle: (name: string) => `Revoke “${name}”?`,
  revokeDescription:
    "The identity provider using this token can no longer change who has access to Atlas. People keep the access they have. This cannot be undone.",
  confirmRevoke: "Revoke token",
  revoked: (name: string) => `“${name}” revoked`,
  cancel: "Cancel",
  // The create dialog.
  createTitle: "Create a provisioning token",
  createDescription:
    "Name the token after the identity provider that uses it, so you recognise it later.",
  name: "Name",
  namePlaceholder: "Company directory",
  nameRequired: "Enter a name on one line.",
  nameTooLong: `Use at most ${TOKEN_NAME_MAX} characters.`,
  days: "Valid for (days)",
  daysHint: `From ${DAYS.min} to ${DAYS.max} days.`,
  // The contract, "Groups decide admission": from the identity provider's first successful
  // SCIM write on (DG-617; lead decision 2026-12-19: say it plainly).
  admissionWarning:
    "From the first time your identity provider sends people or groups with a token, its groups decide who can sign in through single sign-on. Anyone signed in that way, you included, may then be signed out and needs to be in a mapped group. The owner’s email and password sign-in still works. The new token stays on screen until you close this dialog.",
  daysInvalid: `Enter a whole number of days from ${DAYS.min} to ${DAYS.max}.`,
  submit: "Create token",
  creating: "Creating…",
  // The one-time secret.
  secretTitle: "Copy your new token",
  secretDescription:
    "This is the only time Atlas shows this token. Copy it into your identity provider now.",
  secretWarning: "You won’t see this token again.",
  secretLabel: (name: string) => `Token “${name}”`,
  copy: "Copy token",
  copied: "Copied",
  copyFailed: "Copying is not available. Select the text and copy it yourself.",
  done: "Done",
  // The create answered after the dialog had closed: the token exists, nobody saw its secret.
  notShown: (name: string) =>
    `“${name}” was created, but its token was not shown because the dialog closed. Revoke it and create a new one.`,
} as const;

const P = PROVISIONING_LABELS;

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function formatDay(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DAY.format(date);
}

type Load =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "error"; message: string }
  | { status: "ready"; items: ProvisioningToken[] };

export function AdminProvisioningTab({
  paused = false,
  client = provisioningClient(),
  publicOrigin = typeof window === "undefined" ? "" : window.location.origin,
}: {
  /** Writes are paused (an outage): Create and Revoke wait. */
  paused?: boolean;
  client?: ProvisioningClient;
  /** This Atlas's address, for the SCIM base address. */
  publicOrigin?: string;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ProvisioningToken | null>(null);

  useEffect(() => {
    const request = new AbortController();
    client.list(request.signal).then(
      (items) => {
        if (!request.signal.aborted) setLoad({ status: "ready", items });
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setLoad(
          isManagedApiError(error) && error.status === 404
            ? { status: "unavailable" }
            : { status: "error", message: managedErrorMessage(error) },
        );
      },
    );
    return () => request.abort();
  }, [client, attempt]);

  const reload = () => setAttempt((n) => n + 1);

  if (load.status === "loading")
    return (
      <div data-settings-section="provisioning" data-state="loading">
        <Text tone="muted">{P.loading}</Text>
      </div>
    );
  if (load.status === "error")
    return (
      <div data-settings-section="provisioning" data-state="error">
        <LoadFailure neutral message={load.message} onRetry={reload} />
      </div>
    );
  if (load.status === "unavailable")
    return (
      <div data-settings-section="provisioning" data-state="unavailable">
        <DialogSection title={P.unavailableTitle}>
          <Text as="p" tone="muted" data-slot="provisioning-unavailable">
            {P.unavailable}
          </Text>
        </DialogSection>
      </div>
    );

  const { items } = load;
  const full = atTokenLimit(items);
  return (
    <div
      className="flex flex-col gap-8"
      data-settings-section="provisioning"
      data-state="ready"
    >
      <Text as="p" tone="muted" data-slot="provisioning-intro">
        {P.description}
      </Text>
      <ScimAddress address={scimBaseAddress(publicOrigin)} />
      <DialogSection
        title={P.tokensTitle}
        description={P.tokensDescription}
        actions={
          <Button
            size="sm"
            disabled={full || paused}
            aria-haspopup="dialog"
            data-action="create-provisioning-token"
            onClick={() => setCreating(true)}
          >
            {P.create}
          </Button>
        }
      >
        <Text variant="meta" tone="muted" data-slot="provisioning-count">
          {P.count(items.length)}
        </Text>
        {full ? (
          <Text
            as="p"
            variant="caption"
            tone="muted"
            data-slot="provisioning-at-limit"
          >
            {P.atLimit}
          </Text>
        ) : null}
        {items.length === 0 ? (
          <Text tone="muted" data-slot="provisioning-empty">
            {P.empty}
          </Text>
        ) : (
          <ul aria-label={P.list} className="flex flex-col">
            {items.map((token) => (
              <TokenRow
                key={token.id}
                token={token}
                disabled={paused}
                onRevoke={() => setRevoking(token)}
              />
            ))}
          </ul>
        )}
      </DialogSection>
      <CreateTokenDialog
        open={creating}
        onOpenChange={setCreating}
        client={client}
        onCreated={(token) =>
          setLoad((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  items: [
                    token,
                    ...current.items.filter((t) => t.id !== token.id),
                  ],
                }
              : current,
          )
        }
      />
      <RevokeTokenDialog
        token={revoking}
        client={client}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        onRevoked={(id) =>
          setLoad((current) =>
            current.status === "ready"
              ? {
                  status: "ready",
                  items: current.items.filter((t) => t.id !== id),
                }
              : current,
          )
        }
      />
    </div>
  );
}

/** A read-only value with its Copy button. */
function CopyField({
  id,
  label,
  value,
  copyLabel,
  slot,
}: {
  id: string;
  label: string;
  value: string;
  copyLabel: string;
  slot: string;
}) {
  const { copied, copy } = useCopyToClipboard();
  const [copyFailed, setCopyFailed] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          readOnly
          value={value}
          translate="no"
          spellCheck={false}
          autoComplete="off"
          data-slot={slot}
          className="min-w-0 flex-1 font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          variant="secondary"
          data-action={`copy-${slot}`}
          onClick={() => void copy(value).then((ok) => setCopyFailed(!ok))}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? P.copied : copyLabel}
        </Button>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? P.copied : ""}
      </span>
      {copyFailed ? (
        <Text variant="caption" tone="muted" role="alert">
          {P.copyFailed}
        </Text>
      ) : null}
    </div>
  );
}

function ScimAddress({ address }: { address: string }) {
  const id = useId();
  return (
    <DialogSection
      title={P.addressTitle}
      description={P.addressDescription}
      data-slot="provisioning-address"
    >
      <CopyField
        id={`${id}-address`}
        label={P.addressLabel}
        value={address}
        copyLabel={P.copyAddress}
        slot="scim-base-address"
      />
    </DialogSection>
  );
}

function TokenRow({
  token,
  disabled,
  onRevoke,
}: {
  token: ProvisioningToken;
  disabled: boolean;
  onRevoke: () => void;
}) {
  return (
    <li
      data-slot="provisioning-token"
      data-token-id={token.id}
      className="flex flex-wrap items-start gap-3 border-b border-rule py-3 last:border-b-0"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="min-w-0 truncate font-medium" title={token.name}>
          {token.name}
        </span>
        <Text variant="code" as="div" translate="no" className="text-meta">
          {`${token.prefix}…`}
        </Text>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-meta text-muted-foreground sm:grid-cols-[auto_1fr_auto_1fr_auto_1fr]">
          <dt>{P.created}</dt>
          <dd className="text-foreground">
            <time dateTime={token.createdAt}>{formatDay(token.createdAt)}</time>
          </dd>
          <dt>{P.expires}</dt>
          <dd className="text-foreground">
            <time dateTime={token.expiresAt}>{formatDay(token.expiresAt)}</time>
          </dd>
          <dt>{P.lastUsed}</dt>
          <dd className="text-foreground">
            {token.lastUsedAt ? (
              <time dateTime={token.lastUsedAt}>
                {formatWhen(token.lastUsedAt)}
              </time>
            ) : (
              P.never
            )}
          </dd>
        </dl>
      </div>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={P.revokeLabel(token.name)}
        data-action="revoke-provisioning-token"
        onClick={onRevoke}
      >
        {P.revoke}
      </Button>
    </li>
  );
}

/** The sentence for a refused create. */
export function createTokenErrorMessage(error: unknown): string {
  if (isManagedApiError(error) && error.code === "conflict") return P.atLimit;
  return managedErrorMessage(error);
}

function CreateTokenDialog({
  open,
  onOpenChange,
  client,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: ProvisioningClient;
  onCreated: (token: ProvisioningToken) => void;
}) {
  const id = useId();
  // The one-time secret lives in this flow only, and only while the dialog shows it.
  const [flow] = useState(() =>
    createTokenFlow((input) => client.create(input)),
  );
  const { pending, created } = useSyncExternalStore(
    flow.store.subscribe,
    flow.store.get,
    flow.store.get,
  );
  const [name, setName] = useState("");
  const [days, setDays] = useState(String(DAYS.default));
  const [nameError, setNameError] = useState<string | null>(null);
  const [daysError, setDaysError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // From the submit until the dialog closes, a session end waits. Creating a token no longer
  // signs anyone out (DG-617), but a session can still end while the dialog is open: the
  // provider's first SCIM write with any token makes groups decide admission, and a
  // suspension or the next re-check ends a session too. The secret shows only once, so the
  // sign-in screen must not take it away before it is copied.
  const [hold] = useState(() => {
    let release: (() => void) | null = null;
    return {
      take: () => void (release ??= holdSessionEnd()),
      release: () => {
        release?.();
        release = null;
      },
    };
  });

  useEffect(() => {
    if (open) {
      flow.open();
      setName("");
      setDays(String(DAYS.default));
      setNameError(null);
      setDaysError(null);
      setError(null);
    }
    // Closed, or unmounted with the create still out (Settings closed, browser Back): the
    // secret is forgotten, a late answer is dropped, and a deferred session end shows.
    return () => {
      flow.close();
      hold.release();
    };
  }, [open, flow, hold]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const nameProblem = tokenNameProblem(name);
    const validDays = tokenDays(days);
    setNameError(
      nameProblem === "required"
        ? P.nameRequired
        : nameProblem === "too-long"
          ? P.nameTooLong
          : null,
    );
    setDaysError(validDays === null ? P.daysInvalid : null);
    setError(null);
    if (nameProblem || validDays === null) return;
    hold.take();
    const outcome = await flow.submit({
      name: name.trim(),
      expiresInDays: validDays,
    });
    if (outcome.kind !== "shown") hold.release();
    if (outcome.kind === "shown") onCreated(outcome.token);
    else if (outcome.kind === "failed")
      setError(createTokenErrorMessage(outcome.error));
    else if (outcome.kind === "dropped" && outcome.token) {
      onCreated(outcome.token);
      toast.warning(P.notShown(outcome.token.name));
    }
  };

  // While the create is out nothing closes the dialog: its answer carries the only copy of the
  // secret. Once the secret shows, only Done or the close button do, never a stray Escape or
  // click outside.
  const guarded = pending || created !== null;
  const guards = {
    "data-slot": "provisioning-token-create",
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (guarded) event.preventDefault();
    },
    onInteractOutside: (event: Event) => {
      if (guarded) event.preventDefault();
    },
  } as const;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !flow.mayClose()) return;
        onOpenChange(next);
      }}
    >
      {created ? (
        // The same element type as the form below, so the dialog keeps its instance (and its
        // focus layer) when the secret replaces the form.
        <DialogShell
          size="md"
          {...guards}
          variant="read-only"
          title={P.secretTitle}
          description={P.secretDescription}
          closeLabel={P.done}
          bodyClassName="flex flex-col gap-4"
        >
          <SecretBody created={created} />
        </DialogShell>
      ) : (
        <DialogShell
          size="md"
          {...guards}
          title={P.createTitle}
          description={P.createDescription}
          bodyClassName="flex flex-col gap-4"
          onSubmit={(event) => void submit(event)}
          secondary={{ label: P.cancel, disabled: pending }}
          primary={{
            label: pending ? P.creating : P.submit,
            busy: pending,
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-name`}>{P.name}</Label>
            <Input
              id={`${id}-name`}
              name="name"
              autoComplete="off"
              value={name}
              placeholder={P.namePlaceholder}
              aria-invalid={nameError !== null || undefined}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(null);
              }}
            />
            {nameError ? (
              <p
                id={`${id}-name-error`}
                role="alert"
                className="text-meta text-destructive"
              >
                {nameError}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-days`}>{P.days}</Label>
            <Input
              id={`${id}-days`}
              name="expiresInDays"
              type="number"
              inputMode="numeric"
              min={DAYS.min}
              max={DAYS.max}
              step={1}
              value={days}
              className="w-full sm:w-40"
              aria-invalid={daysError !== null || undefined}
              aria-describedby={`${id}-days-hint`}
              onChange={(event) => {
                setDays(event.target.value);
                setDaysError(null);
              }}
            />
            <p
              id={`${id}-days-hint`}
              role={daysError ? "alert" : undefined}
              className={
                daysError
                  ? "text-meta text-destructive"
                  : "text-meta text-muted-foreground"
              }
            >
              {daysError ?? P.daysHint}
            </p>
          </div>
          <p
            data-slot="provisioning-token-admission-warning"
            className="text-meta text-muted-foreground"
          >
            {P.admissionWarning}
          </p>
          {error ? (
            <Alert
              variant="destructive"
              data-slot="provisioning-token-create-error"
            >
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogShell>
      )}
    </Dialog>
  );
}

/** The warning and the secret itself. */
function SecretBody({ created }: { created: CreatedProvisioningToken }) {
  const id = useId();
  return (
    <div data-slot="provisioning-token-secret" className="flex flex-col gap-4">
      <Alert variant="warning" role="note">
        <TriangleAlert aria-hidden="true" />
        <AlertDescription className="font-medium">
          {P.secretWarning}
        </AlertDescription>
      </Alert>
      <CopyField
        id={`${id}-secret`}
        label={P.secretLabel(created.token.name)}
        value={created.secret}
        copyLabel={P.copy}
        slot="provisioning-token-secret-value"
      />
    </div>
  );
}

function RevokeTokenDialog({
  token,
  client,
  onOpenChange,
  onRevoked,
}: {
  token: ProvisioningToken | null;
  client: ProvisioningClient;
  onOpenChange: (open: boolean) => void;
  onRevoked: (id: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    setPending(false);
  }, [token]);
  const onConfirm = () => {
    if (!token) return;
    setPending(true);
    setError(null);
    client.revoke(token.id).then(
      () => {
        setPending(false);
        onRevoked(token.id);
        toast.success(P.revoked(token.name));
        onOpenChange(false);
      },
      (caught: unknown) => {
        setPending(false);
        setError(managedErrorMessage(caught));
      },
    );
  };
  return (
    <Dialog
      open={token !== null}
      onOpenChange={(open) => {
        if (!pending) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        data-slot="provisioning-token-revoke"
        title={token ? P.revokeTitle(token.name) : ""}
        description={P.revokeDescription}
        secondary={{ label: P.cancel }}
        primary={{
          label: P.confirmRevoke,
          busy: pending,
          onClick: onConfirm,
        }}
      >
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
