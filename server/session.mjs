/**
 * Local session contract. This reports the capabilities of the localhost workspace, not an
 * authenticated user or an organization's deployment role. A managed server must implement the same
 * versioned response from its own identity and policy services.
 */
export const LOCAL_SESSION = Object.freeze({
  version: 1,
  mode: "local",
  subject: null,
  deploymentRole: null,
  userAuthorizationEnforced: false,
  capabilities: {
    "workspace.read": { allowed: true, reason: "local-workspace" },
    "workspace.write": { allowed: true, reason: "local-workspace" },
    "catalog.read": { allowed: true, reason: "local-workspace" },
    "catalog.documentation.write": { allowed: true, reason: "local-workspace" },
    "mcp.connect": { allowed: true, reason: "local-workspace" },
    "role.manage": { allowed: false, reason: "managed-deployment-required" },
  },
});
