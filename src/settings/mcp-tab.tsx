/**
 * Settings → MCP connection. Local mode keeps the localhost endpoint help (DG-23/DG-35, no key).
 * A managed session shows the hosted endpoint (DG-82, `{origin}/mcp`, streamable HTTP) and how an
 * MCP client sends one of the person's API keys, as docs/managed-mcp.md ("Client setup")
 * describes it: a Claude Code command, a Claude Desktop configuration (the `mcp-remote` bridge,
 * because Claude Desktop's own file starts only local commands) and a JSON configuration, each with
 * a placeholder where the key goes (a real key is never shown or filled in here), and a link to
 * Personal → API keys.
 * It says plainly when keys, and with them hosted connections, are not available on this server
 * yet. Last, the Atlas skills (DG-333 "Served skill"): the version and build they describe and
 * one download per skill, a zip the person adds to their client's skills.
 */
import { useEffect, useState } from "react";
import { ArrowRight, Download, KeyRound } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  CommandChip,
  DialogSection,
  IconButton,
  Text,
} from "@elabs-ai/components-ui";
import {
  MCP_SKILL_LABELS,
  mcpSkillDownloadUrl,
  type McpSkills,
} from "../managed/mcp-skills";
import { managedClient } from "../managed/store";
import { CONNECT_LABELS, ConnectSections } from "../home/connect-dialog";
import { apiKeysActions, useApiKeys } from "../managed/api-keys/store";
import { CopySnippet } from "./copy-snippet";
import { API_KEY_PLACEHOLDER, hostedMcpConnection } from "./hosted-mcp";

export const MCP_LABELS = {
  title: "MCP connection",
  hostedDescription:
    "Connect an AI assistant (an MCP client) to this Atlas. It works as you, with everything you are allowed to do here.",
  serverUrl: "Server URL",
  serverUrlHint: "MCP over streamable HTTP.",
  copyServerUrl: "Copy server URL",
  authentication: "Your API key",
  authenticationHint:
    "Every connection sends one of your personal API keys. You can have at most 5 active keys.",
  authenticationBody: `Create a key under Personal → API keys, then put it where the snippets below say ${API_KEY_PLACEHOLDER}. Treat the key like a password: anyone holding it acts as you until it expires or you revoke it in Settings.`,
  manageKeys: "Manage API keys",
  keysUnavailable:
    "API keys are not available on this server yet, so assistants cannot connect to it yet.",
  claudeCode: "Claude Code",
  claudeCodeDescription: "Run this once in a terminal.",
  copyClaudeCode: "Copy Claude Code command",
  claudeDesktop: "Claude Desktop",
  claudeDesktopDescription:
    "Add this to claude_desktop_config.json, then restart Claude Desktop.",
  copyClaudeDesktopConfig: "Copy Claude Desktop config",
  jsonConfig: "JSON configuration",
  jsonConfigDescription:
    "For MCP clients that accept a remote server in an mcpServers file, such as a project’s .mcp.json. Claude Desktop does not; use its configuration above.",
  jsonConfigEnv: (value: string) =>
    `A client that reads environment variables can use "${value}" as the header value instead, so the key stays out of the file.`,
  copyJsonConfig: "Copy JSON configuration",
  otherClients: "Other MCP clients",
  otherClientsHint:
    "Use the streamable HTTP transport with the server URL above and this request header. Clients that can only sign in with OAuth cannot connect.",
  copyHeader: "Copy authorization header",
  copied: "Copied",
} as const;

export function McpTab({
  managed,
  onManageKeys,
  origin,
}: {
  managed: boolean;
  onManageKeys: () => void;
  /** The hosted Atlas address the snippets use; default: this page's origin. */
  origin?: string;
}) {
  if (!managed)
    return (
      <div className="flex flex-col gap-5">
        <Text tone="muted">{CONNECT_LABELS.description}</Text>
        <ConnectSections />
      </div>
    );
  return (
    <HostedMcpSections
      onManageKeys={onManageKeys}
      origin={origin ?? window.location.origin}
    />
  );
}

function HostedMcpSections({
  onManageKeys,
  origin,
}: {
  onManageKeys: () => void;
  origin: string;
}) {
  const keys = useApiKeys((state) => state.status);
  useEffect(() => {
    if (keys === "idle") void apiKeysActions.load();
  }, [keys]);
  const {
    url,
    header,
    claudeCodeCommand,
    claudeDesktopConfig,
    jsonConfig,
    envHeaderValue,
  } = hostedMcpConnection(origin);
  return (
    <div data-slot="hosted-mcp" className="flex flex-col gap-6">
      <DialogSection
        title={MCP_LABELS.title}
        description={MCP_LABELS.hostedDescription}
      >
        {keys === "unavailable" ? (
          <Alert
            variant="info"
            role="status"
            data-slot="hosted-mcp-unavailable"
          >
            <KeyRound aria-hidden="true" />
            <AlertDescription>{MCP_LABELS.keysUnavailable}</AlertDescription>
          </Alert>
        ) : null}
      </DialogSection>
      <DialogSection
        title={MCP_LABELS.serverUrl}
        description={MCP_LABELS.serverUrlHint}
      >
        <CommandChip
          hosts={[{ id: "server", label: MCP_LABELS.serverUrl, command: url }]}
          labels={{ copy: MCP_LABELS.copyServerUrl, copied: MCP_LABELS.copied }}
        />
      </DialogSection>
      <DialogSection
        title={MCP_LABELS.authentication}
        description={MCP_LABELS.authenticationHint}
      >
        <Text tone="muted">{MCP_LABELS.authenticationBody}</Text>
        <Button variant="outline" className="self-start" onClick={onManageKeys}>
          {MCP_LABELS.manageKeys}
          <ArrowRight aria-hidden="true" />
        </Button>
      </DialogSection>
      <DialogSection
        data-slot="hosted-mcp-claude-code"
        title={MCP_LABELS.claudeCode}
        description={MCP_LABELS.claudeCodeDescription}
      >
        <CopySnippet
          text={claudeCodeCommand}
          copyLabel={MCP_LABELS.copyClaudeCode}
        />
      </DialogSection>
      <DialogSection
        data-slot="hosted-mcp-claude-desktop"
        title={MCP_LABELS.claudeDesktop}
        description={MCP_LABELS.claudeDesktopDescription}
      >
        <CopySnippet
          text={claudeDesktopConfig}
          copyLabel={MCP_LABELS.copyClaudeDesktopConfig}
        />
      </DialogSection>
      <DialogSection
        data-slot="hosted-mcp-json"
        title={MCP_LABELS.jsonConfig}
        description={MCP_LABELS.jsonConfigDescription}
      >
        <CopySnippet text={jsonConfig} copyLabel={MCP_LABELS.copyJsonConfig} />
        <Text variant="meta" tone="muted">
          {MCP_LABELS.jsonConfigEnv(envHeaderValue)}
        </Text>
      </DialogSection>
      <DialogSection
        data-slot="hosted-mcp-other"
        title={MCP_LABELS.otherClients}
        description={MCP_LABELS.otherClientsHint}
      >
        <CopySnippet text={header} copyLabel={MCP_LABELS.copyHeader} />
      </DialogSection>
      <McpSkillsSection />
    </div>
  );
}

type SkillsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; listing: McpSkills };

/** Loads the skill listing once per opening of the tab. */
function McpSkillsSection() {
  const [state, setState] = useState<SkillsState>({ status: "loading" });
  useEffect(() => {
    const abort = new AbortController();
    managedClient()
      .mcpSkills(abort.signal)
      .then(
        (listing) => setState({ status: "ready", listing }),
        () => {
          if (!abort.signal.aborted) setState({ status: "failed" });
        },
      );
    return () => abort.abort();
  }, []);
  return <McpSkillsList state={state} />;
}

/** Starts the browser's download of one skill's zip (a same-origin attachment). */
function downloadSkill(name: string, fileName: string) {
  const link = document.createElement("a");
  link.href = mcpSkillDownloadUrl(name);
  link.download = fileName;
  link.click();
}

/** The skills section for one listing state; rendered on its own by the settings tests. */
export function McpSkillsList({ state }: { state: SkillsState }) {
  return (
    <DialogSection
      data-slot="hosted-mcp-skills"
      title={MCP_SKILL_LABELS.title}
      description={MCP_SKILL_LABELS.description}
    >
      {state.status === "loading" ? (
        <Text tone="muted">{MCP_SKILL_LABELS.loading}</Text>
      ) : state.status === "failed" ? (
        <Text tone="muted" role="status">
          {MCP_SKILL_LABELS.failed}
        </Text>
      ) : (
        <>
          <Text
            variant="meta"
            tone="muted"
            data-slot="hosted-mcp-skills-version"
          >
            {MCP_SKILL_LABELS.version(
              state.listing.version,
              state.listing.build,
            )}
          </Text>
          <ul className="flex flex-col divide-y divide-border">
            {state.listing.skills.map((skill) => (
              <li
                key={skill.name}
                data-mcp-skill={skill.name}
                className="flex items-start gap-3 py-2"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <Text className="font-medium">{skill.name}</Text>
                  <Text variant="meta" tone="muted" className="line-clamp-2">
                    {skill.description}
                  </Text>
                </div>
                <IconButton
                  label={MCP_SKILL_LABELS.download(skill.name)}
                  icon={<Download />}
                  variant="ghost"
                  size="icon-sm"
                  data-slot="hosted-mcp-skill-download"
                  onClick={() => downloadSkill(skill.name, skill.fileName)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </DialogSection>
  );
}
