/**
 * Settings → Personal → API keys (DG-82, owner decisions of 2026-10-04).
 *
 * Each person manages their own keys: at most `limit` (5) active keys, each with a validity of
 * 7, 30, 90 or 180 days, a year, or no expiry, revocable at any time. An AI assistant (an MCP
 * client) that presents a key acts as that person, with everything the person may do.
 *
 * A new key's secret is shown exactly once, in the create dialog's own state (its
 * `createKeyFlow`): never in a shared store, storage, URL, toast or log. The dialog cannot be
 * dismissed while the create is out, and closing it drops the secret.
 */
import { organizationName } from "../../pack/wording";
import {
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Check, Copy, KeyRound, Plus, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogSection,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatePanel,
  Text,
  toast,
  useCopyToClipboard,
} from "@elabs-ai/components-ui";
import { KeyConnect } from "../../settings/key-connect";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import { PLAIN_TEXT } from "../guards";
import { formatWhen } from "../session";
import {
  API_KEY_NAME_MAX,
  API_KEY_VALIDITIES,
  type ApiKey,
  type ApiKeyValidity,
  type CreatedApiKey,
} from "./guards";
import { createKeyFlow } from "./create-flow";
import {
  API_KEY_ERRORS,
  activeKeyCount,
  apiKeysActions,
  createKeyErrorMessage,
  useApiKeys,
} from "./store";

export const API_KEY_LABELS = {
  title: "API keys",
  description:
    "Let an AI assistant connect to Atlas through MCP as you. A key can do everything you can do, so keep it secret.",
  create: "Create key…",
  loading: "Loading your API keys…",
  failed: "Your API keys could not be loaded",
  retry: "Try again",
  unavailable: API_KEY_ERRORS.unavailable,
  unavailableDetail:
    "Once your administrator enables them, you can create keys here.",
  empty: "You have no API keys yet.",
  count: (active: number, limit: number) => `${active} of ${limit} active keys`,
  atLimit: (limit: number) =>
    `You have ${limit} active keys, the most allowed. Revoke one to create another.`,
  paused: `Creating and revoking keys is paused while Atlas cannot reach the ${organizationName} directory.`,
  list: "Your API keys",
  active: "Active",
  expired: "Expired",
  created: "Created",
  expires: "Expires",
  expiredOn: "Expired",
  lastUsed: "Last used",
  never: "Never",
  noExpiry: "No expiry",
  revoke: "Revoke…",
  remove: "Remove…",
  revokeLabel: (name: string) => `Revoke ${name}`,
  removeLabel: (name: string) => `Remove ${name}`,
  revokeTitle: (name: string) => `Revoke “${name}”?`,
  revokeDescription:
    "Any AI assistant using this key loses access at once. This cannot be undone.",
  removeTitle: (name: string) => `Remove “${name}”?`,
  removeDescription: "The expired key is removed from your list.",
  confirmRevoke: "Revoke key",
  confirmRemove: "Remove key",
  revoked: (name: string) => `“${name}” revoked`,
  cancel: "Cancel",
  // The create dialog.
  createTitle: "Create an API key",
  createDescription:
    "Name the key after where you use it, so you recognise it later.",
  name: "Name",
  namePlaceholder: "Claude Code on my laptop",
  nameRequired: "Enter a name.",
  nameTooLong: `Use at most ${API_KEY_NAME_MAX} characters.`,
  validity: "Valid for",
  validities: {
    "7d": "7 days",
    "30d": "30 days",
    "90d": "90 days",
    "180d": "180 days",
    "1y": "1 year",
    never: "No expiry",
  } satisfies Record<ApiKeyValidity, string>,
  noExpiryRisk:
    "A key without expiry keeps working until you revoke it. If it leaks, whoever holds it can act as you. Prefer a limited validity.",
  submit: "Create key",
  creating: "Creating…",
  // The one-time secret.
  secretTitle: "Copy your new API key",
  secretDescription:
    "This is the only time Atlas shows this key. Copy it now and store it somewhere safe, such as your MCP client’s configuration.",
  secretWarning: "You won’t see this key again.",
  secretLabel: (name: string) => `Your new key “${name}”`,
  copy: "Copy key",
  copied: "Copied",
  copyFailed: "Copying is not available. Select the key and copy it yourself.",
  done: "Done",
  // The create answered after Settings had closed: the key exists, nobody saw its secret.
  notShown: (name: string) =>
    `“${name}” was created, but its key was not shown because Settings closed. Revoke it and create a new one.`,
} as const;

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** A contract `date-time` as a day in the reader's locale. */
export function formatDay(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DAY.format(date);
}

export function ApiKeysSection({
  paused = false,
  id,
}: {
  /** Directory-outage grace: the server refuses writes, so none are offered. */
  paused?: boolean;
  /** The section's DOM id (the MCP tab links here). */
  id?: string;
}) {
  const state = useApiKeys((s) => s);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);

  // Read whenever the section is shown (Settings opens on Personal; Radix mounts a section's
  // content each time it is selected), and again when the person comes back to the window,
  // for example after using a key in a terminal: "Last used" is the server's.
  useEffect(() => {
    void apiKeysActions.load();
    const refresh = () => {
      if (document.visibilityState !== "hidden") void apiKeysActions.refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const active = activeKeyCount(state.items);
  const atLimit = active >= state.limit;
  const ready = state.status === "ready" || state.items.length > 0;
  const canCreate = ready && !atLimit && !paused;

  return (
    <DialogSection
      id={id}
      // A link from the MCP connection tab moves focus here.
      tabIndex={id ? -1 : undefined}
      data-settings-section="api-keys"
      title={API_KEY_LABELS.title}
      description={API_KEY_LABELS.description}
      actions={
        ready ? (
          <Button
            size="sm"
            disabled={!canCreate}
            aria-haspopup="dialog"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" />
            {API_KEY_LABELS.create}
          </Button>
        ) : null
      }
    >
      {state.status === "unavailable" ? (
        <StatePanel
          kind="empty"
          icon={<KeyRound aria-hidden="true" />}
          title={API_KEY_LABELS.unavailable}
          description={API_KEY_LABELS.unavailableDetail}
          className="min-h-0 py-6"
        />
      ) : state.status === "error" && state.items.length === 0 ? (
        <StatePanel
          kind="error"
          title={API_KEY_LABELS.failed}
          description={state.error}
          className="min-h-0 py-6"
          actions={
            <Button
              variant="outline"
              onClick={() => void apiKeysActions.load()}
            >
              {API_KEY_LABELS.retry}
            </Button>
          }
        />
      ) : !ready ? (
        <StatePanel
          kind="loading"
          title={API_KEY_LABELS.loading}
          className="min-h-0 py-6"
        />
      ) : (
        <>
          <Text variant="meta" tone="muted" data-slot="api-keys-count">
            {API_KEY_LABELS.count(active, state.limit)}
          </Text>
          {paused ? (
            <Text variant="caption" tone="muted">
              {API_KEY_LABELS.paused}
            </Text>
          ) : atLimit ? (
            <Text variant="caption" tone="muted" data-slot="api-keys-at-limit">
              {API_KEY_LABELS.atLimit(state.limit)}
            </Text>
          ) : null}
          {state.status === "error" ? (
            <div role="alert" className="flex flex-wrap items-center gap-2">
              <Text variant="caption" tone="muted">
                {state.error}
              </Text>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void apiKeysActions.load()}
              >
                {API_KEY_LABELS.retry}
              </Button>
            </div>
          ) : null}
          {state.items.length === 0 ? (
            <Text tone="muted">{API_KEY_LABELS.empty}</Text>
          ) : (
            <ul
              aria-label={API_KEY_LABELS.list}
              className="flex flex-col gap-2"
            >
              {state.items.map((key) => (
                <ApiKeyRow
                  key={key.id}
                  apiKey={key}
                  disabled={paused}
                  onRevoke={() => setRevoking(key)}
                />
              ))}
            </ul>
          )}
        </>
      )}
      <CreateApiKeyDialog
        open={creating}
        onOpenChange={setCreating}
        limit={state.limit}
      />
      <RevokeApiKeyDialog
        apiKey={revoking}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
      />
    </DialogSection>
  );
}

function ApiKeyRow({
  apiKey,
  disabled,
  onRevoke,
}: {
  apiKey: ApiKey;
  disabled: boolean;
  onRevoke: () => void;
}) {
  const expired = apiKey.status === "expired";
  return (
    <li
      data-slot="api-key"
      className="flex flex-wrap items-start gap-3 rounded-md border border-border bg-card p-3 text-card-foreground"
    >
      <KeyRound
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 truncate font-medium" title={apiKey.name}>
            {apiKey.name}
          </span>
          <Badge variant={expired ? "secondary" : "success"}>
            {expired ? API_KEY_LABELS.expired : API_KEY_LABELS.active}
          </Badge>
        </div>
        <Text variant="code" as="div" translate="no" className="text-meta">
          {`${apiKey.prefix}…`}
        </Text>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-meta text-muted-foreground sm:grid-cols-[auto_1fr_auto_1fr_auto_1fr]">
          <dt>{API_KEY_LABELS.created}</dt>
          <dd className="text-foreground">
            <time dateTime={apiKey.createdAt}>
              {formatDay(apiKey.createdAt)}
            </time>
          </dd>
          <dt>{expired ? API_KEY_LABELS.expiredOn : API_KEY_LABELS.expires}</dt>
          <dd className="text-foreground">
            {apiKey.expiresAt ? (
              <time dateTime={apiKey.expiresAt}>
                {formatDay(apiKey.expiresAt)}
              </time>
            ) : (
              API_KEY_LABELS.noExpiry
            )}
          </dd>
          <dt>{API_KEY_LABELS.lastUsed}</dt>
          <dd className="text-foreground">
            {apiKey.lastUsedAt ? (
              <time dateTime={apiKey.lastUsedAt}>
                {formatWhen(apiKey.lastUsedAt)}
              </time>
            ) : (
              API_KEY_LABELS.never
            )}
          </dd>
        </dl>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={
          expired
            ? API_KEY_LABELS.removeLabel(apiKey.name)
            : API_KEY_LABELS.revokeLabel(apiKey.name)
        }
        onClick={onRevoke}
      >
        {expired ? API_KEY_LABELS.remove : API_KEY_LABELS.revoke}
      </Button>
    </li>
  );
}

/** A name the create request may carry: 1-64 characters of plain text. */
export function keyNameError(raw: string): string | null {
  const name = raw.trim();
  if (!name || !PLAIN_TEXT.test(name)) return API_KEY_LABELS.nameRequired;
  if ([...name].length > API_KEY_NAME_MAX) return API_KEY_LABELS.nameTooLong;
  return null;
}

function CreateApiKeyDialog({
  open,
  onOpenChange,
  limit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  limit: number;
}) {
  const id = useId();
  // The one-time secret lives in this flow only, and only while the dialog shows it.
  const [flow] = useState(() =>
    createKeyFlow((input) => apiKeysActions.create(input)),
  );
  const { pending, created } = useSyncExternalStore(
    flow.store.subscribe,
    flow.store.get,
    flow.store.get,
  );
  const [name, setName] = useState("");
  const [validity, setValidity] = useState<ApiKeyValidity>("30d");
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      flow.open();
      setName("");
      setValidity("30d");
      setNameError(null);
      setError(null);
    }
    // Closed, or unmounted with the create still out (Settings closed, browser Back): the
    // secret is forgotten and a late answer is dropped.
    return () => flow.close();
  }, [open, flow]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const problem = keyNameError(name);
    setNameError(problem);
    setError(null);
    if (problem) return;
    const outcome = await flow.submit({ name: name.trim(), validity });
    if (outcome.kind === "failed")
      setError(createKeyErrorMessage(outcome.error, limit));
    else if (outcome.kind === "dropped" && outcome.key)
      toast.warning(API_KEY_LABELS.notShown(outcome.key.name));
  };

  // While the create is out nothing closes the dialog: its answer carries the only copy of the
  // secret. Once the secret shows, only Done or the close button do, never a stray Escape or
  // click outside.
  const guarded = pending || created !== null;
  const common = {
    "data-slot": "api-key-create",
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
        <DialogShell size="md" {...secretDialogProps(true)}>
          <SecretBody created={created} />
        </DialogShell>
      ) : (
        <DialogShell
          size="md"
          {...common}
          title={API_KEY_LABELS.createTitle}
          description={API_KEY_LABELS.createDescription}
          bodyClassName="flex flex-col gap-4"
          onSubmit={(event) => void submit(event)}
          secondary={{ label: API_KEY_LABELS.cancel, disabled: pending }}
          primary={{
            label: pending ? API_KEY_LABELS.creating : API_KEY_LABELS.submit,
            busy: pending,
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-name`}>{API_KEY_LABELS.name}</Label>
            <Input
              id={`${id}-name`}
              name="name"
              autoComplete="off"
              value={name}
              placeholder={API_KEY_LABELS.namePlaceholder}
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
            <Label htmlFor={`${id}-validity`}>{API_KEY_LABELS.validity}</Label>
            <Select
              value={validity}
              onValueChange={(next) => setValidity(next as ApiKeyValidity)}
            >
              <SelectTrigger id={`${id}-validity`} className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {API_KEY_VALIDITIES.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {API_KEY_LABELS.validities[choice]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {validity === "never" ? (
              <Alert
                variant="warning"
                role="status"
                data-slot="api-key-no-expiry"
              >
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>
                  {API_KEY_LABELS.noExpiryRisk}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
          {error ? (
            <Alert variant="destructive" data-slot="api-key-create-error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogShell>
      )}
    </Dialog>
  );
}

/**
 * The secret's dialog: read-only, one Done. Only Done closes it while it is `guarded`, never a
 * stray Escape or a click outside.
 */
function secretDialogProps(guarded: boolean) {
  return {
    "data-slot": "api-key-create",
    variant: "read-only",
    title: API_KEY_LABELS.secretTitle,
    description: API_KEY_LABELS.secretDescription,
    closeLabel: API_KEY_LABELS.done,
    bodyClassName: "flex flex-col gap-4",
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (guarded) event.preventDefault();
    },
    onInteractOutside: (event: Event) => {
      if (guarded) event.preventDefault();
    },
  } as const;
}

/** The warning and the secret itself. */
export function SecretBody({ created }: { created: CreatedApiKey }) {
  const id = useId();
  const { copied, copy } = useCopyToClipboard();
  const [copyFailed, setCopyFailed] = useState(false);
  return (
    <div data-slot="api-key-secret" className="flex flex-col gap-4">
      <Alert variant="warning" role="note">
        <TriangleAlert aria-hidden="true" />
        <AlertDescription className="font-medium">
          {API_KEY_LABELS.secretWarning}
        </AlertDescription>
      </Alert>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-secret`}>
          {API_KEY_LABELS.secretLabel(created.key.name)}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-secret`}
            readOnly
            value={created.secret}
            translate="no"
            spellCheck={false}
            autoComplete="off"
            data-slot="api-key-secret-value"
            className="min-w-0 flex-1 font-mono"
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button
            variant="outline"
            onClick={() =>
              void copy(created.secret).then((ok) => setCopyFailed(!ok))
            }
          >
            {copied ? (
              <Check aria-hidden="true" />
            ) : (
              <Copy aria-hidden="true" />
            )}
            {copied ? API_KEY_LABELS.copied : API_KEY_LABELS.copy}
          </Button>
        </div>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? API_KEY_LABELS.copied : ""}
      </span>
      {copyFailed ? (
        <Text variant="caption" tone="muted" role="alert">
          {API_KEY_LABELS.copyFailed}
        </Text>
      ) : null}
      <KeyConnect secret={created.secret} />
    </div>
  );
}

function RevokeApiKeyDialog({
  apiKey,
  onOpenChange,
}: {
  apiKey: ApiKey | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    setPending(false);
  }, [apiKey]);
  const expired = apiKey?.status === "expired";
  const onConfirm = () => {
    if (!apiKey) return;
    setPending(true);
    setError(null);
    apiKeysActions.revoke(apiKey.id).then(
      () => {
        setPending(false);
        toast.success(API_KEY_LABELS.revoked(apiKey.name));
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
      open={apiKey !== null}
      onOpenChange={(open) => {
        if (!pending) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        title={
          apiKey
            ? expired
              ? API_KEY_LABELS.removeTitle(apiKey.name)
              : API_KEY_LABELS.revokeTitle(apiKey.name)
            : ""
        }
        description={
          expired
            ? API_KEY_LABELS.removeDescription
            : API_KEY_LABELS.revokeDescription
        }
        secondary={{ label: API_KEY_LABELS.cancel }}
        primary={{
          label: expired
            ? API_KEY_LABELS.confirmRemove
            : API_KEY_LABELS.confirmRevoke,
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
