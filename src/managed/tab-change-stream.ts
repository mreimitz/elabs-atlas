/**
 * DG-338 (C2): the page's one change stream (`change-stream.ts`) over the managed client. A
 * client without the route (a test's stand-in) counts as a server with the stream switched off.
 * The stream ends for good when the page's session ends (`session-end.ts`). DG-339: the page's
 * shared poll cadence follows it, so its background reads run on change events while it is up
 * and fall back to 60 s, and return to 30 s while it is down (`src/state/poll-cadence.ts`).
 */
import { createChangeStream, type ChangeStream } from "./change-stream";
import { ManagedApiError } from "./client";
import { onSessionEnded } from "./session-end";
import { sharedPollCadence } from "../state/poll-cadence";
import { managedClient } from "./store";

export const tabChangeStream: ChangeStream = createChangeStream({
  open: (lastEventId, signal) => {
    const client = managedClient();
    return typeof client.openEvents === "function"
      ? client.openEvents(lastEventId, signal)
      : Promise.reject(
          new ManagedApiError(
            503,
            "events-disabled",
            "The change stream is not enabled on this server.",
          ),
        );
  },
});

sharedPollCadence.follow(tabChangeStream);

onSessionEnded(() => tabChangeStream.stop());
