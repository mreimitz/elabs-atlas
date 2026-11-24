/**
 * The new-key step of Settings → Personal → API keys (DG-383): which tool groups the assistant
 * will work on, and the Claude Code and Claude Desktop snippets with the key and the matching
 * `Atlas-Tool-Groups` header, ready to copy.
 *
 * It sits in the step that shows the one-time secret, not in the create form, because the
 * snippets can only carry the secret there, and the groups ride on the connection header, not on
 * the key (the create request has no groups). The secret reaches the snippets as a prop and
 * lives in React state only while that step shows: never stored, logged or sent. The ticks are
 * local state too, and start empty (the key's own groups apply, with no header).
 */
import { useId, useState } from "react";
import { Checkbox, DialogSection, Label, Text } from "@elabs-ai/components-ui";
import { CopySnippet } from "./copy-snippet";
import { hostedMcpConnection } from "./hosted-mcp";
import { PICKABLE_TOOL_GROUPS } from "./tool-groups";

export const KEY_CONNECT_LABELS = {
  groupsTitle: "What will the assistant work on?",
  groupsHint:
    "Finding, reading and writing diagrams and documents is always included. Tick more areas to add their tools. To change this later, edit the Atlas-Tool-Groups header in your client’s settings.",
  claudeCode: "Claude Code",
  claudeCodeHint: "Run this once in a terminal.",
  copyClaudeCode: "Copy Claude Code command with your key",
  claudeDesktop: "Claude Desktop",
  claudeDesktopHint:
    "Add this to claude_desktop_config.json, then restart Claude Desktop.",
  copyClaudeDesktop: "Copy Claude Desktop config with your key",
} as const;

export function KeyConnect({
  secret,
  origin = window.location.origin,
}: {
  secret: string;
  origin?: string;
}) {
  const id = useId();
  const [ticked, setTicked] = useState<readonly string[]>([]);
  // Always in the list's order, so the header does not depend on the order of the clicks.
  const groups = PICKABLE_TOOL_GROUPS.map((group) => group.name).filter(
    (name) => ticked.includes(name),
  );
  const { claudeCodeCommand, claudeDesktopConfig } = hostedMcpConnection(
    origin,
    { groups, secret },
  );
  return (
    <div data-slot="api-key-connect" className="flex flex-col gap-4">
      <fieldset
        data-slot="api-key-groups"
        className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
      >
        <legend className="p-0 font-medium">
          {KEY_CONNECT_LABELS.groupsTitle}
        </legend>
        <Text variant="meta" tone="muted">
          {KEY_CONNECT_LABELS.groupsHint}
        </Text>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {PICKABLE_TOOL_GROUPS.map((group) => (
            <li key={group.name} className="flex items-start gap-2">
              <Checkbox
                id={`${id}-${group.name}`}
                aria-describedby={`${id}-${group.name}-purpose`}
                className="mt-0.5"
                checked={ticked.includes(group.name)}
                onCheckedChange={(value) =>
                  setTicked((current) =>
                    value === true
                      ? [...current, group.name]
                      : current.filter((name) => name !== group.name),
                  )
                }
              />
              <div className="flex min-w-0 flex-col">
                <Label htmlFor={`${id}-${group.name}`}>{group.label}</Label>
                <Text
                  id={`${id}-${group.name}-purpose`}
                  variant="meta"
                  tone="muted"
                >
                  {group.purpose}
                </Text>
              </div>
            </li>
          ))}
        </ul>
      </fieldset>
      <DialogSection
        data-slot="api-key-claude-code"
        title={KEY_CONNECT_LABELS.claudeCode}
        description={KEY_CONNECT_LABELS.claudeCodeHint}
      >
        <CopySnippet
          text={claudeCodeCommand}
          copyLabel={KEY_CONNECT_LABELS.copyClaudeCode}
        />
      </DialogSection>
      <DialogSection
        data-slot="api-key-claude-desktop"
        title={KEY_CONNECT_LABELS.claudeDesktop}
        description={KEY_CONNECT_LABELS.claudeDesktopHint}
      >
        <CopySnippet
          text={claudeDesktopConfig}
          copyLabel={KEY_CONNECT_LABELS.copyClaudeDesktop}
        />
      </DialogSection>
    </div>
  );
}
