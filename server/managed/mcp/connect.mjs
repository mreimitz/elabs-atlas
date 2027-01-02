import { callScopedActor, createServiceContext } from "../service-context.mjs";
import { IdentityError } from "../identity-errors.mjs";

/**
 * The policy decision `mcp.connect` for every hosted MCP request (DG-82;
 * owner decision of 2026-10-04: only a person's own personal API key
 * connects, acting with exactly the person's permissions).
 *
 * `createMcpConnectGate({store, tenantId, clock})` returns `{authorize}`.
 * `authorize({actor, tx?})` runs in `tx` (a read transaction) or in one read
 * transaction of its own, and rechecks the actor
 * through the service context (for a key: its row, version, expiry, the
 * person's suspension and recorded loss of eligibility, the key's evidence;
 * a browser session goes to the session recheck), loads the actor's own
 * facts (those of `session.read`) and evaluates `mcp.connect`, which allows
 * an API-key actor and refuses every other credential. It resolves or
 * rejects with:
 *
 * - `IdentityError("authentication-required")` (401): the credential is no
 *   longer valid, or the policy refused (a browser session, any credential
 *   other than a key). The MCP route answers it with its one identical 401.
 * - `IdentityError("identity-unavailable")` (503): the store or the policy
 *   cannot decide.
 *
 * Every tool's own service still authorizes its action in its own
 * transaction; this decision only admits the request to the endpoint.
 */
export function createMcpConnectGate({ store, tenantId, clock } = {}) {
  const c = createServiceContext({ store, tenantId, clock });
  return Object.freeze({
    async authorize({ actor, tx } = {}) {
      const decide = async (t) => {
        const state = await c.authenticate(t, actor);
        const facts = await c.load(t, actor, state, "session.read", {
          kind: "session",
        });
        c.decide(facts, actor, state.now, "mcp.connect", { kind: "session" });
      };
      try {
        // In the caller's read transaction (the key authentication's own,
        // mcpBearerAuthentication) or in one of its own.
        if (tx) await decide(tx);
        else await c.store.read(decide);
      } catch (error) {
        // requireDecision publishes a refusal as not-found; a refused
        // credential and a refused connection are one 401 here.
        if (
          error?.code === "authentication-required" ||
          error?.code === "not-found"
        )
          throw new IdentityError("authentication-required");
        throw new IdentityError("identity-unavailable", { cause: error });
      }
    },
  });
}

/**
 * The composed bearer authentication of the hosted MCP endpoint:
 * `authenticateApiKey` (api-keys.mjs) turns the secret into the person's
 * actor, then `connect` (createMcpConnectGate().authorize) decides
 * `mcp.connect` for that actor, inside the transaction that read the key
 * when its stored evidence is fresh (one transaction per request instead of
 * two). The actor returned is a fresh call-scoped copy per request, so the
 * connect decision's credential check covers the call's later read
 * transactions and never another call. Rejections keep their IdentityError,
 * so the route answers 401 or 503 exactly as for the key authentication
 * alone.
 */
export function mcpBearerAuthentication({ authenticateApiKey, connect } = {}) {
  if (typeof authenticateApiKey !== "function" || typeof connect !== "function")
    throw new Error("Invalid MCP bearer authentication configuration.");
  return async (secret, { requestId } = {}) => {
    // The actor of this one request (one MCP message, so one tool call):
    // the connect decision's credential check is reused by the read
    // transactions of the same call (service-context.mjs, callScopedActor).
    let admitted = null;
    const actor = await authenticateApiKey(secret, {
      requestId,
      admit: async (tx, authenticated) => {
        const scoped = callScopedActor(authenticated);
        await connect({ actor: scoped, tx });
        admitted = scoped;
        return scoped;
      },
    });
    if (admitted !== null && actor === admitted) return actor;
    // An authenticator that did not run the admission: decide it now.
    const scoped = callScopedActor(actor);
    await connect({ actor: scoped });
    return scoped;
  };
}

/**
 * DG-592: the one function for an MCP tool whose call starts or continues work that outlives it
 * (`spreadsheet`: start, finish, commit, status, uploadLink). `check(actor, {requestId})` answers the
 * actor to go on with. It is the call's own, unless an early check of the key brought a newer one
 * (`refreshEarly` in api-keys.mjs); that one passes the mcp.connect decision again, as after any
 * other directory check. The tool hands this actor to the import services and works out its
 * `next` from it (`statusCallAdvice`). No other tool may call it.
 */
export function mcpEarlyCheck({ refreshEarly, connect } = {}) {
  if (typeof refreshEarly !== "function" || typeof connect !== "function")
    throw new Error("Invalid MCP early check configuration.");
  return async (actor, { requestId } = {}) => {
    const fresh = await refreshEarly(actor, { requestId });
    if (fresh === actor) return actor;
    const scoped = callScopedActor(fresh);
    await connect({ actor: scoped });
    return scoped;
  };
}
