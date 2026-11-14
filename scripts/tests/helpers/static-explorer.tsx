// DG-153: the explorer's dialog as static markup. Radix portals a Dialog's content only once it
// has mounted, so a server render of the shell draws none of the open explorer. This draws the
// same body the shell's `Explorer` puts in its dialog, in a Dialog root (its title's context) and
// a stand-in for the content element (its id, slot and role), after the shell as the portal
// would place it. It draws nothing while the explorer is closed or the session is not hosted.
import { Dialog, SidebarProvider } from "@elabs-ai/components-ui";
import { EXPLORER_ID, ExplorerBody } from "../../../src/explorer/explorer";
import { useExplorer } from "../../../src/explorer/explorer-store";
import { useGateSession } from "../../../src/shell/sign-in-screen";

export function StaticExplorer() {
  const open = useExplorer((s) => s.open);
  const managed = useGateSession()?.version === 2;
  if (!open || !managed) return null;
  return (
    <SidebarProvider>
      <Dialog open>
        <div role="dialog" id={EXPLORER_ID} data-slot="explorer">
          <ExplorerBody onDocumentOpened={() => {}} />
        </div>
      </Dialog>
    </SidebarProvider>
  );
}
