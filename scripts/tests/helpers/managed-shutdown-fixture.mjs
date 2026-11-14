/**
 * The development tenant and first development user, for the shutdown suite's
 * database rows. The provider module refuses to load without its flag, so the
 * flag is set only for this import. Kept here (not in the suite) because only
 * the development harnesses may import the provider.
 */
const flag = process.env.ATLAS_DEV_IDENTITY;
process.env.ATLAS_DEV_IDENTITY = "1";
const { DEVELOPMENT_TENANT_ID, DEVELOPMENT_USERS } =
  await import("../../../server/managed/dev-identity.mjs");
if (flag === undefined) delete process.env.ATLAS_DEV_IDENTITY;
else process.env.ATLAS_DEV_IDENTITY = flag;

export const tenantId = DEVELOPMENT_TENANT_ID;
export const alex = DEVELOPMENT_USERS[0];
