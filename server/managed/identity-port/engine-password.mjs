import { hashPassword } from "better-auth/crypto";

/**
 * The identity engine's password rules, in one place for the engine's own
 * routes (better-auth.mjs) and the setup wizard's first administrator
 * (setup.mjs, DG-401). The engine's bounds are its defaults with the minimum
 * set by Atlas; its hasher is the engine's default (`emailAndPassword` sets
 * no `password.hash`), so a hash made here verifies at the engine's sign-in.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** Whether `value` is a password the engine accepts. */
export const passwordText = (value) =>
  typeof value === "string" &&
  value.length >= PASSWORD_MIN &&
  value.length <= PASSWORD_MAX;

/** The engine's hash of a password `passwordText` accepted. */
export const hashEnginePassword = (password) => hashPassword(password);
