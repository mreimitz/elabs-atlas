import { json } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
} from "./transport.mjs";

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/**
 * GET/HEAD /api/session: managed Session v2. Anonymous requests are 401 even
 * when services are unconfigured; a presented cookie that cannot be verified
 * is 503, never a synthetic employee or local fallback.
 */
export async function getSession({ req, res, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, sessions } = dependencies;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof sessions?.read !== "function"
  )
    throw new TransportError(
      503,
      "service-unavailable",
      "Managed services are unavailable.",
    );
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    json(req, res, 200, await sessions.read(actor));
  } catch (error) {
    // Clear only after a definitive denial for a presented cookie; outages
    // keep the cookie so a later retry can succeed.
    if (publicError(error).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw error;
  }
}
