// One module graph for the managed editor and the locked-save listener it reports to.
export {
  createManagedEditing,
  managedPath,
} from "../../../src/managed/editing/managed-editing";
export { onLockedSave } from "../../../src/presence/lock-client";
