/**
 * `#dev/settings-preview` (development builds only; review round 2 of 2026-10-04). Without a
 * session Settings cannot show the sections that belong to a signed-in person: Personal → API
 * keys and My feedback, Activity, the hosted MCP connection and, for administrators, Users (with
 * roles and folder handover), Statistics, Feedback and Announcements. This page opens the real
 * Settings dialog with a sample session and answers every request its tabs make from
 * `createPreviewServer`, in memory: nothing is saved or sent anywhere. "Not offered" shows what Settings shows when a
 * server does not serve those routes.
 *
 * While the page is shown the managed client is the preview's own; leaving the page puts the
 * previous client back and forgets the sample keys. Inside a real managed session the page
 * refuses to run, so it can never stand in for that session's data.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Settings, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  SectionHeader,
  SegmentedField,
  StatePanel,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { createOperationsPreview } from "./operations-preview";
import { createProvisioningPreview } from "./provisioning-preview";
import {
  createSignInPreview,
  type SignInPreviewState,
} from "./sign-in-preview";
import { createManagedClient } from "../../managed/client";
import {
  createFeedbackClient,
  replaceFeedbackClient,
} from "../../feedback/client";
import {
  createStatsClient,
  replaceStatsClient,
} from "../../stats/stats-client";
import {
  createAnnouncementsClient,
  replaceAnnouncementsClient,
} from "../announcements-client";
import { createBrandSettingsClient } from "../brand-settings-client";
import { apiKeysActions } from "../../managed/api-keys/store";
import { configureManaged, managedClient } from "../../managed/store";
import { toHash } from "../../routes/use-hash";
import {
  SettingsDialog,
  type SettingsPreview,
} from "../../shell/settings-dialog";
import { useGateSession } from "../../shell/sign-in-screen";
import {
  PREVIEW_ORIGIN,
  createPreviewServer,
  previewSession,
  type PreviewRole,
} from "./preview-server";
import { RELEASE_NOTES } from "../release-notes";

/** About Atlas in the preview shows a released build, as on the hosted Atlas. */
const PREVIEW_RELEASE = {
  version: RELEASE_NOTES.find((note) => note.version)?.version ?? null,
  commit: "0123456789abcdef0123456789abcdef01234567",
};

export const PREVIEW_LABELS = {
  eyebrow: "Development preview",
  title: "Settings with sample data",
  description:
    "Try the Settings sections that need a signed-in person: your API keys, feedback and activity, the hosted MCP connection and, for administrators, Users (with roles and folder handover), Statistics, Feedback and Announcements.",
  notice: "Sample data only. Nothing you do here is saved or sent to a server.",
  noticeDetail:
    "This page runs without a session, so a sample server stands in for a hosted Atlas. When a server does not offer a section, Settings shows it as not available, which “Not offered” shows below.",
  viewAs: "View as",
  roles: {
    "platform-administrator": "Administrator",
    employee: "Employee",
  } satisfies Record<PreviewRole, string>,
  server: "Server",
  servers: { offered: "Offered", withheld: "Not offered" },
  serverHint:
    "Not offered: what Settings shows when the server does not offer API keys or Administration.",
  signIn: "Sign-in settings",
  signIns: {
    stored: "Stored",
    fixed: "Partly fixed",
    environment: "Environment only",
  } satisfies Record<SignInPreviewState, string>,
  signInHint:
    "Administration → Sign-in: every setting stored by setup, some fixed by environment keys, or all set by environment keys.",
  open: "Open Settings",
  back: "Back to Atlas",
  signOut: "This is a preview: signing out does nothing here.",
  managedOnly: "The preview runs only without a session",
  managedOnlyDetail:
    "You are signed in to a hosted Atlas: its Settings show what this server really offers.",
} as const;

type ServerMode = keyof typeof PREVIEW_LABELS.servers;

export function SettingsPreviewPage() {
  const gate = useGateSession();
  // Never inside a real managed session: its client and keys are that session's own.
  if (gate)
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background p-8 text-foreground">
        <StatePanel
          kind="empty"
          titleAs="h1"
          title={PREVIEW_LABELS.managedOnly}
          description={PREVIEW_LABELS.managedOnlyDetail}
          actions={
            <Button variant="outline" asChild>
              <a href={toHash({ kind: "home" })}>{PREVIEW_LABELS.back}</a>
            </Button>
          }
        />
      </main>
    );
  return <Preview />;
}

function Preview() {
  const [server] = useState(() => createPreviewServer({ latencyMs: 250 }));
  const [operations] = useState(() =>
    createOperationsPreview(
      () => server.offered && server.role === "platform-administrator",
    ),
  );
  const [provisioning] = useState(() =>
    createProvisioningPreview(
      () => server.offered && server.role === "platform-administrator",
    ),
  );
  const [brand] = useState(() => createBrandSettingsClient(server.fetch));
  const [signInShown, setSignInShown] = useState<SignInPreviewState>("stored");
  // A new sample deployment is a new client, so the Sign-in tab reads it again.
  const signIn = useMemo(
    () =>
      createSignInPreview(
        () => signInShown,
        () => server.offered && server.role === "platform-administrator",
      ),
    [server, signInShown],
  );
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<PreviewRole>(server.role);
  const [mode, setMode] = useState<ServerMode>("offered");
  const opener = useRef<HTMLButtonElement>(null);

  // The Settings sections read `managedClient()` and the statistics, feedback and announcements
  // clients: point all four at the sample server while this page is shown, and put the previous
  // ones back when it goes.
  useEffect(() => {
    const previous = managedClient();
    configureManaged({ client: createManagedClient(server.fetch) });
    const stats = replaceStatsClient(createStatsClient(server.fetch));
    const feedback = replaceFeedbackClient(createFeedbackClient(server.fetch));
    const announcements = replaceAnnouncementsClient(
      createAnnouncementsClient(server.fetch),
    );
    apiKeysActions.reset();
    setReady(true);
    return () => {
      configureManaged({ client: previous });
      replaceStatsClient(stats);
      replaceFeedbackClient(feedback);
      replaceAnnouncementsClient(announcements);
      apiKeysActions.reset();
    };
  }, [server]);

  // The page exists to show Settings: open it as soon as the sample server is in place.
  useEffect(() => {
    if (ready) setOpen(true);
  }, [ready]);

  const preview = useMemo<SettingsPreview>(
    () => ({
      session: previewSession(role),
      mcpOrigin: PREVIEW_ORIGIN,
      operationsClient: operations,
      signInClient: signIn,
      provisioningClient: provisioning,
      brandClient: brand,
      release: PREVIEW_RELEASE,
      signOut: async () => {
        toast.info(PREVIEW_LABELS.signOut);
      },
    }),
    [role, operations, signIn, provisioning, brand],
  );

  const chooseRole = (next: PreviewRole) => {
    server.role = next;
    setRole(next);
  };
  const chooseMode = (next: ServerMode) => {
    server.offered = next === "offered";
    // The keys list is read again on the next opening, from the chosen server.
    apiKeysActions.reset();
    setMode(next);
  };

  return (
    <main
      data-slot="settings-preview"
      className="min-h-dvh bg-background text-foreground"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8 sm:py-12">
        <SectionHeader
          as="h1"
          eyebrow={PREVIEW_LABELS.eyebrow}
          title={PREVIEW_LABELS.title}
          description={PREVIEW_LABELS.description}
        />
        <Alert variant="warning" data-slot="settings-preview-notice">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{PREVIEW_LABELS.notice}</AlertTitle>
          <AlertDescription>{PREVIEW_LABELS.noticeDetail}</AlertDescription>
        </Alert>
        <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
          <SegmentedField
            label={PREVIEW_LABELS.viewAs}
            value={role}
            onValueChange={(next) => chooseRole(next as PreviewRole)}
            options={(Object.keys(PREVIEW_LABELS.roles) as PreviewRole[]).map(
              (value) => ({
                value,
                label: PREVIEW_LABELS.roles[value],
              }),
            )}
          />
          <div className="flex max-w-sm flex-col gap-1">
            <SegmentedField
              label={PREVIEW_LABELS.server}
              value={mode}
              onValueChange={(next) => chooseMode(next as ServerMode)}
              options={(
                Object.keys(PREVIEW_LABELS.servers) as ServerMode[]
              ).map((value) => ({
                value,
                label: PREVIEW_LABELS.servers[value],
              }))}
            />
            <Text variant="meta" tone="muted">
              {PREVIEW_LABELS.serverHint}
            </Text>
          </div>
          <div className="flex max-w-sm flex-col gap-1">
            <SegmentedField
              label={PREVIEW_LABELS.signIn}
              value={signInShown}
              onValueChange={(next) =>
                setSignInShown(next as SignInPreviewState)
              }
              options={(
                Object.keys(PREVIEW_LABELS.signIns) as SignInPreviewState[]
              ).map((value) => ({
                value,
                label: PREVIEW_LABELS.signIns[value],
              }))}
            />
            <Text variant="meta" tone="muted">
              {PREVIEW_LABELS.signInHint}
            </Text>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button
            ref={opener}
            aria-haspopup="dialog"
            disabled={!ready}
            onClick={() => setOpen(true)}
          >
            <Settings aria-hidden="true" />
            {PREVIEW_LABELS.open}
          </Button>
          <Button variant="outline" asChild>
            <a href={toHash({ kind: "home" })}>
              <ArrowLeft aria-hidden="true" />
              {PREVIEW_LABELS.back}
            </a>
          </Button>
        </div>
      </div>
      {ready ? (
        <SettingsDialog
          open={open}
          onOpenChange={setOpen}
          preview={preview}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        />
      ) : null}
    </main>
  );
}
