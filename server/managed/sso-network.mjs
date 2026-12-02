import { AsyncLocalStorage } from "node:async_hooks";
import { probeAddressPolicy } from "./address-guard.mjs";
import { guardedFetch, ProbeLimitError } from "./guarded-fetch.mjs";

/**
 * DG-521: the network of the sign-in engine's single sign-on requests.
 *
 * Over OIDC the single sign-on plugin (@better-auth/sso) fetches the
 * provider's discovery document, token, keys (JWKS) and user info from the
 * server. It takes no fetch option: discovery, token and user info go
 * through @better-fetch/fetch, which reads `globalThis.fetch` on every
 * request, and the keys through jose with a fetch the plugin calls as the
 * global `fetch` on every request. Its own private-host check resolves the
 * name once without pinning the connection to it, and it skips trusted
 * origins, which the provider's origin is (better-auth.mjs `trustedOrigins`).
 *
 * So the engine runs each request of a deployment with OIDC single sign-on
 * inside `withSsoNetwork`, and `installSsoFetch` replaces `globalThis.fetch`
 * once with a wrapper that, inside that scope only, sends the request
 * through guardedFetch (guarded-fetch.mjs): the name is resolved and every
 * address checked (ATLAS_PROBE_PRIVATE_NETWORKS decides private networks;
 * loopback only for the development harness's stand-in provider), the
 * connection goes to the checked address (no second lookup, so no DNS
 * rebinding), and a redirect is refused. Inside the scope it fails closed:
 * a refusal is the request's error, never a retry over the plain fetch.
 * Outside the scope the wrapper passes every call to the fetch it replaced,
 * unchanged.
 */
const scope = new AsyncLocalStorage();
const WRAPPER = Symbol.for("atlas.sso-network.fetch");

/**
 * Replaces `target.fetch` (globalThis by default) with the scoped wrapper,
 * once: when it already is the wrapper, nothing changes. Returns the
 * wrapper. The engine calls it before it builds the plugin and again before
 * every guarded request, so a fetch replaced after the first install is
 * wrapped again.
 */
export function installSsoFetch(target = globalThis) {
  const current = target.fetch;
  if (current?.[WRAPPER] === true) return current;
  if (typeof current !== "function")
    throw new TypeError("The single sign-on network needs a fetch to wrap.");
  const wrapper = function fetch(...args) {
    const network = scope.getStore();
    if (!network) return Reflect.apply(current, this, args);
    return guarded(network, args[0], args[1]);
  };
  Object.defineProperty(wrapper, WRAPPER, { value: true });
  target.fetch = wrapper;
  return wrapper;
}

async function guarded(network, input, init) {
  // The plugin and jose pass an address (a string or URL); anything else
  // (a Request) is refused rather than sent unguarded.
  if (typeof input !== "string" && !(input instanceof URL))
    throw new ProbeLimitError("refused-request");
  return network(String(input), init ?? {});
}

/**
 * The guarded network for one engine. `privateNetworks` is
 * ATLAS_PROBE_PRIVATE_NETWORKS (`allow` or `deny`), `loopback` true only for
 * the development harness (identity-config.mjs isDevelopmentIdentityConfig).
 * `resolve` and `request` are guardedFetch's test seams.
 */
export function ssoNetwork({
  privateNetworks = "allow",
  loopback = false,
  resolve,
  request,
} = {}) {
  return guardedFetch({
    ...(resolve ? { resolve } : {}),
    ...(request ? { request } : {}),
    allowed: probeAddressPolicy({
      privateNetworks: privateNetworks === "deny" ? "deny" : "allow",
      loopback: loopback === true,
    }),
  });
}

/** Runs `fn` with every fetch inside it sent through `network`. */
export function withSsoNetwork(network, fn) {
  if (typeof network !== "function")
    throw new TypeError("withSsoNetwork needs a network.");
  installSsoFetch();
  return scope.run(network, fn);
}
