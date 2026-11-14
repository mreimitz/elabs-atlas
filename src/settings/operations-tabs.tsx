import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  DialogSection,
  Input,
  Label,
  Switch,
  Text,
} from "@elabs-ai/components-ui";
import { ManagedApiError, managedErrorMessage } from "../managed/client";
import { LoadFailure } from "../managed/load-failure";
import {
  createTimedLoader,
  isLoaderTimeout,
  loaderErrorMessage,
  useTimedLoader,
  withDeadline,
} from "../managed/timed-loader";
import { operationProblem, operationStage } from "./operations-messages";
import {
  operationsAvailability,
  operationsClient,
  repositoryValid,
  type OperationsAvailability,
  type OperationsClient,
  type OperationsStatus,
} from "./operations-client";
import { wording } from "../pack/wording";

/** The release repository field's example (pack wording `release.repository`). */
const RELEASE_REPOSITORY_PLACEHOLDER = wording(
  "release.repository",
  "your-team/atlas",
);

type Kind = "updates" | "backup";

/**
 * DG-190: does this deployment offer Updates and GitHub backup? Asked once when an administrator
 * opens Settings, with the server's own answer to the status read: the route's explicit 404
 * `not-found` ("Local operations are not available on this deployment") is absence, any other
 * failure is a configured feature that failed (its tab shows "Could not load" with Retry). Not
 * "offered" until answered, so a tab never appears and then vanishes.
 */
export function useOperationsAvailability(
  enabled: boolean,
  client: OperationsClient = operationsClient,
): OperationsAvailability {
  const loader = useMemo(
    () => createTimedLoader((signal) => client.status(signal)),
    [client],
  );
  const state = useTimedLoader(loader);
  useEffect(() => {
    if (!enabled) return;
    void loader.load();
    return () => loader.abort();
  }, [enabled, loader]);
  return enabled ? operationsAvailability(state) : "unknown";
}
function errorText(error: unknown): string {
  if (isLoaderTimeout(error)) return loaderErrorMessage(error);
  if (error instanceof ManagedApiError && error.status === 404)
    return "Updates and GitHub backup are available only in the local Docker installation with its operations service enabled. This server does not offer them, or your administrator access has ended.";
  if (
    error instanceof ManagedApiError &&
    ![
      "network",
      "authentication-required",
      "csrf-invalid",
      "session-read-only",
      "service-unavailable",
      "invalid-response",
    ].includes(error.code)
  )
    return operationProblem(error.code);
  return managedErrorMessage(error);
}
function timestamp(value: string | null) {
  if (!value) return "Not yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}
export function operationBusy(status: OperationsStatus): boolean {
  return (
    status.updates.state === "installing" ||
    status.updates.state === "checking" ||
    status.backup.state === "running"
  );
}
const UPDATE_STATES = {
  idle: "Ready",
  checking: "Checking for releases…",
  installing: "Installing update…",
  succeeded: "Last operation succeeded",
  failed: "Action needed",
};
const BACKUP_STATES = {
  idle: "Ready",
  running: "Working…",
  succeeded: "Last operation succeeded",
  failed: "Action needed",
};

/** Mounted only for administrators; the server remains the authority for every action. */
export function OperationsTab({
  kind,
  paused,
  client = operationsClient,
}: {
  kind: Kind;
  paused: boolean;
  client?: OperationsClient;
}) {
  const id = useId();
  const [status, setStatus] = useState<OperationsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [repository, setRepository] = useState("");
  const [branch, setBranch] = useState("main");
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [approval, setApproval] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const alive = useRef(false);
  const inFlight = useRef(false);
  const current = useRef<OperationsStatus | null>(null);
  const initialized = useRef(false);
  const accept = (next: OperationsStatus) => {
    current.current = next;
    setStatus(next);
  };

  useEffect(() => {
    alive.current = true;
    let disposed = false;
    // Ends the read in flight when the tab closes, the client changes or Retry starts over.
    const requests = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (inFlight.current) {
        timer = setTimeout(() => void poll(), 3000);
        return;
      }
      try {
        const next = await withDeadline((signal) => client.status(signal), {
          signal: requests.signal,
        });
        if (disposed) return;
        if (inFlight.current) {
          timer = setTimeout(() => void poll(), 3000);
          return;
        }
        current.current = next;
        setStatus(next);
        setError(null);
        if (!operationBusy(next)) setNotice(null);
        if (!initialized.current) {
          setRepository(next[kind].repository);
          setBranch(next.backup.branch);
          setEnabled(next.backup.enabled);
          initialized.current = true;
        }
      } catch (caught) {
        if (disposed) return;
        setError(
          current.current?.updates.state === "installing" &&
            ((caught instanceof ManagedApiError &&
              (caught.status === 0 || caught.status >= 500)) ||
              isLoaderTimeout(caught))
            ? "Atlas is restarting or temporarily unavailable. Waiting to reconnect; do not start another installation."
            : errorText(caught),
        );
      }
      if (!disposed)
        timer = setTimeout(
          () => void poll(),
          current.current && operationBusy(current.current) ? 3000 : 15000,
        );
    }
    void poll();
    return () => {
      disposed = true;
      requests.abort();
      alive.current = false;
      clearTimeout(timer);
    };
  }, [client, kind, retry]);

  async function action(
    work: () => Promise<OperationsStatus>,
    message?: string,
  ) {
    if (inFlight.current || paused) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const next = await work();
      if (alive.current) {
        accept(next);
        setNotice(message ?? null);
      }
    } catch (caught) {
      if (alive.current) setError(errorText(caught));
    } finally {
      inFlight.current = false;
      if (alive.current) setPending(false);
    }
  }
  const isUpdates = kind === "updates";
  const title = isUpdates ? "Updates" : "GitHub backup";
  const config = status?.[kind];
  const dirty =
    !!status &&
    (repository !== config?.repository ||
      token !== "" ||
      (!isUpdates &&
        (branch !== status.backup.branch ||
          enabled !== status.backup.enabled)));
  const busy = pending || paused || (!!status && operationBusy(status));
  const valid =
    repositoryValid(repository.trim()) &&
    (isUpdates || branch.trim().length > 0);

  return (
    <div
      className="flex flex-col gap-8"
      data-settings-section={`operations-${kind}`}
    >
      <DialogSection
        title={title}
        description={
          isUpdates
            ? "Atlas checks GitHub for stable releases every day. Installing always needs your approval."
            : "Keep a nightly YAML backup in a dedicated private GitHub repository."
        }
      >
        {error && status ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        ) : null}
        {!status ? (
          error ? (
            <LoadFailure
              neutral
              message={error}
              onRetry={() => setRetry((value) => value + 1)}
            />
          ) : (
            <Text tone="muted">Loading configuration…</Text>
          )
        ) : (
          <>
            {paused ? (
              <p role="status" className="text-sm text-muted-foreground">
                Changes are paused while Atlas reconnects.
              </p>
            ) : null}
            {!isUpdates ? (
              <p className="rounded-md border border-border bg-muted p-3 text-sm">
                The backup includes YAML from the entire installation, including
                private diagrams and reusable components. Everyone with access
                to the backup repository can read that content. Use a dedicated
                private repository.
              </p>
            ) : null}
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!valid || busy || !dirty) return;
                const secret = token ? { token } : {};
                void action(async () => {
                  const next = isUpdates
                    ? await client.saveUpdates({
                        repository: repository.trim(),
                        ...secret,
                      })
                    : await client.saveBackup({
                        repository: repository.trim(),
                        branch: branch.trim(),
                        enabled,
                        ...secret,
                      });
                  if (alive.current) {
                    setToken("");
                    setRepository(next[kind].repository);
                    setBranch(next.backup.branch);
                    setEnabled(next.backup.enabled);
                  }
                  return next;
                }, "Settings saved.");
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-repository`}>
                  {isUpdates
                    ? "Release repository"
                    : "Private backup repository"}
                </Label>
                <Input
                  id={`${id}-repository`}
                  value={repository}
                  onChange={(event) => setRepository(event.target.value)}
                  placeholder={
                    isUpdates
                      ? RELEASE_REPOSITORY_PLACEHOLDER
                      : "your-team/atlas-backup"
                  }
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={`${id}-repository-hint`}
                  required
                />
                <p
                  id={`${id}-repository-hint`}
                  className="text-xs text-muted-foreground"
                >
                  Use owner/repository, without a URL.
                  {isUpdates
                    ? " Only install releases from a source you trust: they run code on this installation."
                    : " Public repositories are refused."}
                </p>
              </div>
              {!isUpdates ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`${id}-branch`}>Backup branch</Label>
                  <Input
                    id={`${id}-branch`}
                    value={branch}
                    onChange={(event) => setBranch(event.target.value)}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                </div>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-token`}>
                  GitHub access token{isUpdates ? " (optional)" : ""}
                </Label>
                <Input
                  id={`${id}-token`}
                  type="password"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  disabled={busy}
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-describedby={`${id}-token-hint`}
                  placeholder={
                    config?.tokenConfigured
                      ? "A token is saved"
                      : "Enter a fine-grained token"
                  }
                />
                <p
                  id={`${id}-token-hint`}
                  className="text-xs text-muted-foreground"
                >
                  {isUpdates
                    ? "Private repositories need a token with Contents read access."
                    : "Use a fine-grained token limited to this repository, with Contents read and write access."}{" "}
                  Tokens are encrypted on the server and are never returned to
                  the browser. Leave blank to keep the saved token.
                </p>
              </div>
              {!isUpdates ? (
                <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                  <div>
                    <Label htmlFor={`${id}-enabled`}>Nightly backup</Label>
                    <p className="text-xs text-muted-foreground">
                      Run at 02:00 UTC each night. A missed run catches up when
                      this installation is running again.
                    </p>
                  </div>
                  <Switch
                    id={`${id}-enabled`}
                    checked={enabled}
                    onCheckedChange={setEnabled}
                    disabled={busy}
                  />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={!dirty || !valid || busy}>
                  {pending ? "Working…" : "Save settings"}
                </Button>
                {dirty ? (
                  <span className="text-xs text-muted-foreground">
                    Save changes before checking or running.
                  </span>
                ) : null}
              </div>
            </form>
          </>
        )}
      </DialogSection>
      {status ? (
        <DialogSection title={isUpdates ? "Release status" : "Backup status"}>
          <div role="status" aria-live="polite" className="flex flex-col gap-2">
            <p className="font-medium">
              {isUpdates
                ? UPDATE_STATES[status.updates.state]
                : BACKUP_STATES[status.backup.state]}
            </p>
            {isUpdates &&
            status.updates.stage &&
            ["checking", "installing"].includes(status.updates.state) ? (
              <p className="text-sm text-muted-foreground">
                {operationStage(status.updates.stage)}
              </p>
            ) : null}
            {config?.error ? (
              <p className="text-sm text-muted-foreground">
                {operationProblem(config.error)}
              </p>
            ) : null}
          </div>
          <dl className="my-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            {isUpdates ? (
              <>
                <dt>Installed version</dt>
                <dd className="break-all">{status.updates.currentVersion}</dd>
                <dt>Latest available</dt>
                <dd className="break-all">
                  {status.updates.availableVersion ??
                    (status.updates.state === "failed"
                      ? "Check failed"
                      : status.updates.checkedAt
                        ? "No newer stable release"
                        : "Not checked yet")}
                </dd>
                <dt>Last checked</dt>
                <dd>{timestamp(status.updates.checkedAt)}</dd>
              </>
            ) : (
              <>
                <dt>Last backup</dt>
                <dd>{timestamp(status.backup.lastRunAt)}</dd>
                <dt>Last commit</dt>
                <dd className="break-all">
                  {status.backup.lastCommit ?? "No commit yet"}
                </dd>
                <dt>Nightly schedule</dt>
                <dd>{status.backup.enabled ? "Enabled" : "Disabled"}</dd>
              </>
            )}
          </dl>
          {isUpdates && status.updates.releaseUrl ? (
            <p className="mb-4 text-sm">
              <a
                className="underline underline-offset-4"
                href={status.updates.releaseUrl}
                target="_blank"
                rel="noreferrer"
              >
                Read release notes on GitHub
              </a>
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              disabled={busy || dirty || !valid}
              onClick={() =>
                void action(
                  isUpdates ? client.checkUpdates : client.checkBackup,
                  isUpdates
                    ? "Checking for releases…"
                    : "Checking repository access…",
                )
              }
            >
              {isUpdates ? "Check for updates" : "Check repository access"}
            </Button>
            {isUpdates ? (
              status.updates.availableVersion ? (
                <Button
                  disabled={busy || dirty}
                  aria-haspopup="dialog"
                  onClick={() => setApproval(status.updates.availableVersion)}
                >
                  Install update…
                </Button>
              ) : null
            ) : (
              <Button
                disabled={
                  busy || dirty || !valid || !status.backup.tokenConfigured
                }
                onClick={() => void action(client.runBackup)}
              >
                Back up now
              </Button>
            )}
          </div>
        </DialogSection>
      ) : null}
      <ConfirmDialog
        open={approval !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setApproval(null);
        }}
        title={`Install ${approval ?? "update"}?`}
        description="Atlas will download and install this release, then restart. Save your work first. Everyone using this installation will temporarily lose access. Keep this page open to follow progress and reconnect."
        confirmLabel="Install and restart"
        cancelLabel="Cancel"
        loading={pending}
        onConfirm={() => {
          if (
            !approval ||
            busy ||
            dirty ||
            status?.updates.availableVersion !== approval
          )
            return;
          const version = approval;
          setApproval(null);
          void action(() => client.install(version));
        }}
      />
    </div>
  );
}
