/**
 * The person as the server has them now, read when a command dialog opens: the command acts on
 * that version and sends its ETag as `If-Match` (DG-73).
 */
import { useEffect, useState } from "react";
import { isAbort, type Tagged } from "../client";
import { managedClient } from "../store";
import { adminErrorMessage } from "./common";
import type { AdminUser } from "./guards";

export type Fresh =
  | { kind: "loading" }
  | { kind: "error"; message: string; retry: () => void }
  | { kind: "ready"; tagged: Tagged<AdminUser> };

/** Read the person again when a command dialog opens: the command acts on that version. */
export function useFreshUser(user: AdminUser | null): Fresh {
  const [fresh, setFresh] = useState<Fresh>({ kind: "loading" });
  const [round, setRound] = useState(0);
  const id = user?.id ?? null;
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setFresh({ kind: "loading" });
    managedClient()
      .getAdminUser(id, controller.signal)
      .then(
        (tagged) => {
          if (!controller.signal.aborted) setFresh({ kind: "ready", tagged });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setFresh({
            kind: "error",
            message: adminErrorMessage(error),
            retry: () => setRound((n) => n + 1),
          });
        },
      );
    return () => controller.abort();
  }, [id, round]);
  return fresh;
}
