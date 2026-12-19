/**
 * DG-400 S4: what Settings → Administration → Provisioning decides without React, so it is
 * unit-tested on its own.
 *
 * - The create form's checks: a name of one line, 1 to 64 characters; whole days within the
 *   server's bounds (`PROVISIONING_TOKEN_RULES`).
 * - `createTokenFlow`: one create at a time and a secret shown exactly once (the same sequence
 *   as the personal API keys' `createKeyFlow`). The secret lives in the flow's state only while
 *   its dialog shows it; `open` and `close` forget it and retire any request still in flight,
 *   so a dialog never opens on an old secret and an answer that lands after the dialog closed
 *   is dropped, never stored.
 */
import { createStore, type Store } from "../state/create-store";
import {
  PROVISIONING_TOKEN_RULES,
  type CreatedProvisioningToken,
  type CreateProvisioningTokenInput,
  type ProvisioningToken,
} from "./provisioning-client";

/** The longest name the server accepts (CreateProvisioningTokenRequest.name). */
export const TOKEN_NAME_MAX = 64;
// One line of plain text: no control, line or paragraph separator characters.
const ONE_LINE = new RegExp(
  // eslint-disable-next-line no-control-regex -- the contract's pattern names these controls.
  "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
  "u",
);

export type TokenNameProblem = "required" | "too-long";

/** Why a typed name cannot be sent, or null. */
export function tokenNameProblem(raw: string): TokenNameProblem | null {
  const name = raw.trim();
  if (!name || !ONE_LINE.test(name)) return "required";
  if ([...name].length > TOKEN_NAME_MAX) return "too-long";
  return null;
}

/** The typed validity as whole days within the server's bounds, or null. */
export function tokenDays(raw: string): number | null {
  const { min, max } = PROVISIONING_TOKEN_RULES.days;
  if (!/^\d+$/.test(raw.trim())) return null;
  const days = Number(raw.trim());
  return days >= min && days <= max ? days : null;
}

/** Whether another token may be created next to these. */
export function atTokenLimit(items: readonly ProvisioningToken[]): boolean {
  return items.length >= PROVISIONING_TOKEN_RULES.limit;
}

export interface CreateTokenState {
  pending: boolean;
  /** The new token and its one-time secret, while the dialog shows them. */
  created: CreatedProvisioningToken | null;
}

export type CreateTokenOutcome =
  /** The secret is in `created` now. */
  | { kind: "shown"; token: ProvisioningToken }
  | { kind: "failed"; error: unknown }
  /** The dialog closed first. `token` exists on the server (`null`: the request failed). */
  | { kind: "dropped"; token: ProvisioningToken | null }
  /** A create is already out; nothing was sent. */
  | { kind: "busy" };

export interface CreateTokenFlow {
  store: Store<CreateTokenState>;
  /** A fresh form: no secret, and nothing in flight counts any more. */
  open(): void;
  /** Forget the secret; an answer still in flight is dropped when it lands. */
  close(): void;
  /** Never while the request is out. */
  mayClose(): boolean;
  submit(input: CreateProvisioningTokenInput): Promise<CreateTokenOutcome>;
}

export function createTokenFlow(
  create: (
    input: CreateProvisioningTokenInput,
  ) => Promise<CreatedProvisioningToken>,
): CreateTokenFlow {
  const store = createStore<CreateTokenState>({
    pending: false,
    created: null,
  });
  // Bumped by every open, close and submit: an answer for an older number is dropped.
  let request = 0;
  const reset = () => {
    request += 1;
    const { pending, created } = store.get();
    if (pending || created) store.set({ pending: false, created: null });
  };
  return {
    store,
    open: reset,
    close: reset,
    mayClose: () => !store.get().pending,
    async submit(input) {
      if (store.get().pending) return { kind: "busy" };
      request += 1;
      const mine = request;
      store.set({ pending: true, created: null });
      try {
        const created = await create(input);
        if (mine !== request) return { kind: "dropped", token: created.token };
        store.set({ pending: false, created });
        return { kind: "shown", token: created.token };
      } catch (error) {
        if (mine !== request) return { kind: "dropped", token: null };
        store.set({ pending: false });
        return { kind: "failed", error };
      }
    },
  };
}
