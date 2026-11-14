/**
 * The request behind Settings → Personal → "Create key…" (DG-82): one create at a time, and a
 * secret that is shown exactly once. React-free, so the sequence is unit-tested on its own.
 *
 * - While the request is out the dialog may not be dismissed (`mayClose`), so its answer always
 *   has a dialog to land in.
 * - The secret lives in this flow's state only while its dialog shows it. `open` and `close`
 *   both forget it and retire any request still in flight, so a dialog never opens on an old
 *   secret.
 * - An answer that lands after that (the Settings dialog closed underneath, browser Back) is
 *   dropped, never stored. The caller learns which key was created, so it can say that the key
 *   exists but its secret was not shown.
 */
import { createStore, type Store } from "../../state/create-store";
import type { CreateApiKeyInput } from "../client";
import type { ApiKey, CreatedApiKey } from "./guards";

export interface CreateKeyState {
  pending: boolean;
  /** The new key and its one-time secret, while the dialog shows them. */
  created: CreatedApiKey | null;
}

export type CreateKeyOutcome =
  /** The secret is in `created` now. */
  | { kind: "shown" }
  | { kind: "failed"; error: unknown }
  /** The dialog closed first. `key` exists on the server (`null`: the request failed). */
  | { kind: "dropped"; key: ApiKey | null }
  /** A create is already out; nothing was sent. */
  | { kind: "busy" };

export interface CreateKeyFlow {
  store: Store<CreateKeyState>;
  /** A fresh form: no secret, and nothing in flight counts any more. */
  open(): void;
  /** Forget the secret; an answer still in flight is dropped when it lands. */
  close(): void;
  /** Never while the request is out. */
  mayClose(): boolean;
  submit(input: CreateApiKeyInput): Promise<CreateKeyOutcome>;
}

export function createKeyFlow(
  create: (input: CreateApiKeyInput) => Promise<CreatedApiKey>,
): CreateKeyFlow {
  const store = createStore<CreateKeyState>({ pending: false, created: null });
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
        if (mine !== request) return { kind: "dropped", key: created.key };
        store.set({ pending: false, created });
        return { kind: "shown" };
      } catch (error) {
        if (mine !== request) return { kind: "dropped", key: null };
        store.set({ pending: false });
        return { kind: "failed", error };
      }
    },
  };
}
