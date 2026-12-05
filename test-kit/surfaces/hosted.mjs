// Node façade `hosted`: store errors, invitation email, the tables-and-keys
// model import and the active pack's organization values, as a pack's checks
// call them. Re-exports only. The organization values belong to the pack the
// process loaded (ATLAS_PACK), read once per process.
export { StoreError } from "../../server/managed/store-errors.mjs";
export {
  EMAIL_ATTACHMENTS,
  inviteEmail,
} from "../../server/managed/atlas-email.mjs";
export {
  MODEL_IMPORT,
  erdFromTablesAndKeys,
} from "../../server/tables-and-keys-erd.mjs";
export {
  EMAIL_IMAGES,
  loadPackData,
  organizationName,
  organizationWebsite,
  productName,
  wording,
} from "../../server/managed/organization.mjs";
