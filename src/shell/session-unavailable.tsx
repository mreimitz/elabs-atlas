/**
 * What a section that needs the person's session says when the gate could not read it (the probe
 * failed: 503 or network). One sentence pattern for every such section (DG-113 slice 9), in place
 * of the removed local mode's wording.
 */
import { Text } from "@elabs-ai/components-ui";

const COULD_NOT_LOAD = "Atlas couldn’t load your session";
const AGAIN = "Reload the page or sign in again.";

export const SESSION_UNAVAILABLE_LABELS = {
  mcp: `${COULD_NOT_LOAD}, so the MCP connection isn’t shown. ${AGAIN}`,
  apiKeys: `${COULD_NOT_LOAD}, so your API keys aren’t shown. ${AGAIN}`,
  activity: `${COULD_NOT_LOAD}, so your activity isn’t shown. ${AGAIN}`,
  access: `${COULD_NOT_LOAD}. ${AGAIN}`,
} as const;

export function SessionUnavailableNote({
  section,
  className,
}: {
  section: keyof typeof SESSION_UNAVAILABLE_LABELS;
  className?: string;
}) {
  return (
    <Text tone="muted" data-slot="session-unavailable" className={className}>
      {SESSION_UNAVAILABLE_LABELS[section]}
    </Text>
  );
}
