// One module graph for the copy table tests (DG-199).
export {
  DELETE_COPY,
  PUBLISH_COPY,
  THEME_COPY,
  TRASH_COPY,
  proposeCopy,
} from "../../../src/shell/copy";
export {
  appThemes,
  DARK_THEME,
  LIGHT_THEME,
} from "../../../src/themes/app-theme";
export { APPEARANCE_LABELS } from "../../../src/settings/appearance-section";
export { DELETE_DOCUMENT_LABELS } from "../../../src/managed/delete-document";
export { DELETE_FOLDER_LABELS } from "../../../src/managed/delete-folder";
export { NAV_LABELS } from "../../../src/managed/nav-labels";
export { MANAGED_FILE_LABELS } from "../../../src/managed/document-permissions";
export { managedFileMenuEntries } from "../../../src/managed/document-chrome";
export { ITEM_ACTIONS } from "../../../src/managed/menu-entries";
export { PROPOSAL_LABELS } from "../../../src/managed/proposals";
export { PUBLISH_LABELS as PUBLIC_LABELS } from "../../../src/managed/publish-to-public";
export { PUBLISH_LABELS as COMPONENT_LABELS } from "../../../src/components/component-workflow";
export { SUBMIT_ONLY_LABELS } from "../../../src/managed/component-publication";
export {
  approvesOwnProposal,
  mayApprove,
  withProposeLabel,
} from "../../../src/managed/self-approval";
