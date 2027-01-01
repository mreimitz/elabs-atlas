// DG-397 (contract D, criteria 3, 5, 6 and 9): the Better Auth adapter of
// the identity port with the real engine (better-auth, pinned) on
// PostgreSQL, in a database of its own.
//
// The suite migrates a fresh database to schema 103, then 104, then 105,
// then the current schema, so it can prove that migration 104 relabels the
// development tenant's 'entra' rows (and no other) before the subject key
// becomes immutable, that migration 105 adds schema "auth" and no
// table of schema public, that migration 106 relabels the development
// tenant's 'entra' rows written after 104 (and no other) with the key
// immutable again afterwards; that migration 104's CHECK refuses an external
// subject with whitespace and its trigger keeps a subject key immutable;
// that the engine's own migration planner finds nothing to create or add;
// and, with the engine and Atlas's store connected as a runtime role holding
// exactly infra/azure/sql/20-runtime-grants.sql, that an owner sign-in with
// email and password ends in the standard three cookies, that Atlas logout
// leaves no engine session, that a personal API key works and stops when
// the person is no longer admitted, that deleting the engine account ends
// the Atlas session within the recheck window, that an invitation
// records the provider `better-auth`, and that a Google sign-in (Google's
// token endpoint a stub of fetch, no network) writes a user and an account
// without tokens and, when Google later verifies the email, updates only
// the user's emailVerified (the one column UPDATE of the grants). DG-397
// B1b: migration 107 adds auth.passkey (nothing in public), and the owner
// registers a passkey through Atlas's routes and signs in with it as the
// runtime role: three cookies, no engine session left, the counter moved.
// DG-399 (deliverables A and B1): single sign-on over OIDC and SAML as the
// runtime role, against test providers on 127.0.0.1 (scripts/tests/helpers/
// oidc-provider.mjs and saml-idp.mjs): admission by directory groups writes
// the engine user, account, auth."atlasSsoMember" and the Atlas subject, a
// refusal writes none, a known person refused loses the member row and, at
// the next re-check, their session and key; the SAML request and assertion
// IDs live in auth.verification under its runtime grants; the owner's
// password sign-in is the audited break-glass.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { hashPassword } from "better-auth/crypto";
import { migrateManaged } from "../migrate-managed.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  BETTER_AUTH_OWNER_GROUP,
  BETTER_AUTH_SSO_MEMBER_GROUP,
  validateBetterAuthIdentityConfig,
  validateDevelopmentBetterAuthIdentityConfig,
} from "../../server/managed/identity-config.mjs";
import {
  ENGINE_CLIENT_ADDRESS_HEADER,
  betterAuthOptions,
  createBetterAuthEngine,
  createBetterAuthIdentity,
  createBreakGlassAudit,
  createEmailInvitationAdmission,
  createPasswordResetSignOut,
} from "../../server/managed/identity-port/better-auth.mjs";
import {
  apiKeyEvidenceTiming,
  createApiKeyAuthentication,
  createApiKeyServices,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { adminError } from "../../server/managed/routes/admin.mjs";
import { createSignInSettingsServices } from "../../server/managed/sign-in-settings.mjs";
import {
  createAdminServices,
  invitationTokenHash,
} from "../../server/managed/admin-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { administratorEvidenceFrom } from "../../server/managed/composition.mjs";
import { createMail } from "../../server/managed/mail.mjs";
import { ManagedConfigError } from "../../server/managed/config.mjs";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { configWithStoredSetup } from "../../server/managed/setup-apply.mjs";
import { createDeploymentSettingSeal } from "../../server/managed/token-seal.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import {
  createSetupService,
  SetupValidationError,
  SETUP_COOKIE,
  setupRoute,
} from "../../server/managed/setup.mjs";
import { betterAuthInput } from "../tests/helpers/better-auth-fake.mjs";
import { readRuntimeGrants } from "../tests/helpers/runtime-grants.mjs";
import { startOidcProvider } from "../tests/helpers/oidc-provider.mjs";
import { keyWithCertificate } from "../saml-certificate.mjs";
import {
  IDP_ENTITY_ID,
  SAML_TEST_ORIGIN,
  responseXml,
  signAssertion,
  startIdp,
} from "../tests/helpers/saml-idp.mjs";
import {
  authenticator,
  b64,
  callRoute,
  jar,
} from "../tests/helpers/webauthn.mjs";
import { MIGRATION_FILES, prefixMigration } from "./migration-expectations.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrations = join(root, "server/managed/migrations");
const MINUTE = 60000;
const ORIGIN = betterAuthInput().origin;
const OWNER = {
  email: "olive.owner@example.test",
  password: "correct horse battery staple",
  name: "Olive Owner",
};
const ENGINE_COOKIE = "__Secure-atlas-engine.session_token";
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
const refused = (error) => error?.code === "authentication-required";
const permissionDenied = (error) => error?.code === "42501";

test("Better Auth on PostgreSQL: schema auth, the real engine, sessions, keys, invitations", async (t) => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const database = `atlas_ba_${suffix}`;
  const role = `atlas_ba_rt_${suffix}`;
  const rolePassword = randomUUID();
  const at = (user, password) => {
    const url = new URL(connectionString);
    if (user) {
      url.username = user;
      url.password = password;
    }
    url.pathname = `/${database}`;
    return url.href;
  };
  const suUrl = at();
  const runtimeUrl = at(role, rolePassword);
  const su = new pg.Client({ connectionString });
  await su.connect();
  await su.query(`CREATE DATABASE ${database}`);
  const db = new pg.Client({ connectionString: suUrl });
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse())
      await Promise.resolve()
        .then(cleanup)
        .catch(() => {});
    await db.end().catch(() => {});
    await su.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await su.query(`DROP ROLE IF EXISTS ${role}`);
    await su.end();
  });
  await db.connect();
  const publicTables = async () =>
    (
      await db.query(
        "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','f') ORDER BY 1",
      )
    ).rows.map((r) => r.relname);
  const authTables = async () =>
    (
      await db.query(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'auth' AND c.relkind = 'r' ORDER BY 1",
      )
    ).rows.map((r) => r.relname);

  // Schema 103 first, then 104, from a directory holding only the prefix.
  const at104 = MIGRATION_FILES.slice(0, 104);
  assert.equal(at104.at(-1), "104-subject-key-guards.sql");
  // The supported schema version is not pinned here (DG-597): the import of
  // migration-expectations.mjs already fails when it differs from the
  // migrations folder, so a new migration needs no edit here.
  const prefix = await mkdtemp(join(tmpdir(), "atlas-ba-migrations-"));
  cleanups.push(() => rm(prefix, { recursive: true, force: true }));
  for (const name of at104.slice(0, 103))
    await symlink(join(migrations, name), join(prefix, name));
  assert.deepEqual(
    await migrateManaged({
      connectionString: suUrl,
      ssl: false,
      directory: prefix,
    }),
    prefixMigration(at104.slice(0, 103)),
  );
  // At 103, rows as a development database and an Entra one hold them:
  // written without a key, so both read migration 103's default 'entra'.
  const DEVELOPMENT_TENANT = "de000000-0000-4000-8000-000000000000";
  const ENTRA_TENANT = randomUUID();
  const devRow = randomUUID(),
    entraRow = randomUUID();
  await db.query(
    "INSERT INTO public.subjects(id, tenant_id, object_id, display_name) VALUES ($1, $2, gen_random_uuid(), 'Dev person'), ($3, $4, gen_random_uuid(), 'Entra person')",
    [devRow, DEVELOPMENT_TENANT, entraRow, ENTRA_TENANT],
  );
  await symlink(join(migrations, at104[103]), join(prefix, at104[103]));
  assert.deepEqual(
    await migrateManaged({
      connectionString: suUrl,
      ssl: false,
      directory: prefix,
    }),
    prefixMigration(at104, 103),
  );
  await t.test(
    "migration 104 relabels the development tenant's 'entra' rows, no other row",
    async () => {
      const providers = Object.fromEntries(
        (
          await db.query(
            "SELECT id, identity_provider FROM public.subjects WHERE id = ANY($1)",
            [[devRow, entraRow]],
          )
        ).rows.map((r) => [r.id, r.identity_provider]),
      );
      assert.deepEqual(providers, {
        [devRow]: "development",
        [entraRow]: "entra",
      });
      // The key is immutable from here on: the relabel ran first.
      await assert.rejects(
        db.query(
          "UPDATE public.subjects SET identity_provider = 'entra' WHERE id = $1",
          [devRow],
        ),
        (error) => error.constraint === "subjects_key_immutable",
      );
      // The probe rows leave; the suite's later subtests see none of them.
      await db.query("DELETE FROM public.subjects WHERE id = ANY($1)", [
        [devRow, entraRow],
      ]);
    },
  );
  const before = await publicTables();
  // Public tables that migrations after 107 add on purpose (the subtests
  // below apply every migration): 110 (DG-397 B3) adds email_invitations;
  // 111 (DG-479) adds document_search_parts and search_lexicon; the DG-401
  // setup migration adds setup_state and deployment_settings; 118 (DG-488)
  // adds home_visits; 119 (DG-504) adds email_request_keys; the home-pins
  // migration (DG-493) adds home_pins; the Trash purge migration (DG-125)
  // adds trash_purges; the home-featured migration (DG-494) adds
  // home_featured; the home-announcement migration (DG-494) adds
  // home_announcements and home_announcement_dismissals; migration 138 (DG-547,
  // theme packages) adds the five package tables; migration 141 (DG-551) adds
  // design_transfers and design_transfer_files; 145 (DG-552) adds
  // design_samples; 147 (DG-549) adds theme_fonts; 148 (DG-557, the chart
  // conversion) adds its two records; 149 (DG-584, the row store of tables)
  // adds table_stores, table_rows with its 32 hash partitions,
  // table_row_changes and table_links (150, the table kind, and 151, the row
  // comment anchor, add none); 155 (DG-491, the home-setup migration) adds
  // home_setup_hidden; 156 (DG-543, the whiteboard merge) adds whiteboard_merges
  // (157, DG-229's story comment anchors, adds none); 158 (DG-150, the part
  // change queue) adds part_change_notices (160, DG-594's table change
  // pruning, adds none); 161 (DG-400, SCIM provisioning) adds
  // provisioning_tokens; 164 (DG-615, table erasure) adds table_erasures;
  // 166 (DG-615, row comments) adds table_erasure_runs (167, DG-615's
  // answers index, adds none); 168 (DG-611, folder design systems) adds
  // folder_design_systems; 169 (DG-629, copied design sources) adds
  // design_copy_sources; 170 (DG-610, brand settings) adds brand_settings;
  // 172 (DG-586, declined table offers) adds table_offer_dismissals (173,
  // DG-587's workbooks, adds none); 174 (DG-588, tables in Public) adds
  // table_publication_answers (175, DG-593's table under a chart, 176,
  // DG-591's table downloads, 177, DG-593's fixed copies, and 178, DG-610's redraw,
  // add none); 179 (DG-590, the answers of a form) adds form_answers (180,
  // DG-593's erasures in copies, and 181, the day of a copy, add none); 182
  // (DG-592, Excel and CSV imports) adds table_imports and table_import_parts
  // (183, DG-593's question whether a definition still stands, adds none);
  // 184 (DG-590, forms) adds published_forms (185 and 187, the origins of
  // a copy's cells, and 186, DG-592's workbook from an import, add none);
  // 188 (DG-592, the link that takes an import's parts) adds
  // table_import_links.
  const LATER_PUBLIC_TABLES = [
    "email_invitations",
    "document_search_parts",
    "search_lexicon",
    "setup_state",
    "deployment_settings",
    "home_visits",
    "how_to_build_visits",
    "email_request_keys",
    "home_pins",
    "trash_purges",
    "home_featured",
    "home_announcements",
    "home_announcement_dismissals",
    "design_package_memberships",
    "design_package_members",
    "design_package_draft_members",
    "design_package_proposal_members",
    "content_package_publications",
    "design_transfers",
    "design_transfer_files",
    "design_samples",
    "theme_fonts",
    "revision_conversions",
    "chart_conversions",
    "whiteboard_merges",
    "table_stores",
    "table_rows",
    ...Array.from({ length: 32 }, (_, i) => `table_rows_p${i}`),
    "table_row_changes",
    "table_links",
    "table_offer_dismissals",
    "table_publication_answers",
    "form_answers",
    "table_erasures",
    "table_erasure_runs",
    "home_setup_hidden",
    "part_change_notices",
    "provisioning_tokens",
    "subject_directory_blocks",
    "folder_design_systems",
    "design_copy_sources",
    "brand_settings",
    "table_imports",
    "table_import_parts",
    "table_import_links",
    "published_forms",
  ];
  const publicTablesBefore107 = async () => {
    const tables = await publicTables();
    for (const table of LATER_PUBLIC_TABLES)
      assert.ok(tables.includes(table), table);
    return tables.filter((table) => !LATER_PUBLIC_TABLES.includes(table));
  };

  await t.test(
    "migration 105: schema auth with the engine's tables; public gains no table",
    async () => {
      assert.deepEqual(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'auth'",
          )
        ).rows[0].n,
        0,
      );
      const at105 = MIGRATION_FILES.slice(0, 105);
      assert.equal(at105.at(-1), "105-identity-engine-schema.sql");
      await symlink(join(migrations, at105[104]), join(prefix, at105[104]));
      assert.deepEqual(
        await migrateManaged({
          connectionString: suUrl,
          ssl: false,
          directory: prefix,
        }),
        prefixMigration(at105, 104),
      );
      assert.deepEqual(await publicTables(), before);
      assert.deepEqual(await authTables(), [
        "account",
        "session",
        "user",
        "verification",
      ]);
    },
  );

  await t.test(
    "migration 106 relabels the development tenant's 'entra' rows written after 104, no other row, and the key stays immutable",
    async () => {
      // At 105, as the development seed wrote them before the 2026-11-30
      // fix: a person its grant named before they signed in, without a key,
      // so the column default 'entra'; beside them a development person who
      // signed in ('development') and an Entra tenant's person (no key).
      const named = randomUUID(),
        signedIn = randomUUID(),
        entra = randomUUID();
      await db.query(
        "INSERT INTO public.subjects(id, tenant_id, object_id, display_name) VALUES ($1, $2, gen_random_uuid(), 'Named first'), ($3, $4, gen_random_uuid(), 'Entra person')",
        [named, DEVELOPMENT_TENANT, entra, ENTRA_TENANT],
      );
      await db.query(
        "INSERT INTO public.subjects(id, tenant_id, object_id, display_name, identity_provider) VALUES ($1, $2, gen_random_uuid(), 'Signed in', 'development')",
        [signedIn, DEVELOPMENT_TENANT],
      );
      const providers = async () =>
        Object.fromEntries(
          (
            await db.query(
              "SELECT id, identity_provider, external_subject FROM public.subjects WHERE id = ANY($1)",
              [[named, signedIn, entra]],
            )
          ).rows.map((r) => [r.id, [r.identity_provider, r.external_subject]]),
        );
      assert.deepEqual(await providers(), {
        [named]: ["entra", null],
        [signedIn]: ["development", null],
        [entra]: ["entra", null],
      });
      // 105 cannot repair the named row: the key is immutable.
      await assert.rejects(
        db.query(
          "UPDATE public.subjects SET identity_provider = 'development' WHERE id = $1",
          [named],
        ),
        (error) => error.constraint === "subjects_key_immutable",
      );
      assert.deepEqual(
        await migrateManaged({ connectionString: suUrl, ssl: false }),
        prefixMigration(MIGRATION_FILES, 105),
      );
      assert.deepEqual(await providers(), {
        [named]: ["development", null],
        [signedIn]: ["development", null],
        [entra]: ["entra", null],
      });
      // The trigger is enabled again: no key changes after the relabel.
      for (const [id, provider] of [
        [named, "entra"],
        [entra, "development"],
      ])
        await assert.rejects(
          db.query(
            "UPDATE public.subjects SET identity_provider = $2 WHERE id = $1",
            [id, provider],
          ),
          (error) => error.constraint === "subjects_key_immutable",
        );
      assert.equal(
        (
          await db.query(
            "SELECT tgenabled FROM pg_trigger WHERE tgname = 'subjects_key_immutable' AND tgrelid = 'public.subjects'::regclass",
          )
        ).rows[0].tgenabled,
        "O",
      );
      await db.query("DELETE FROM public.subjects WHERE id = ANY($1)", [
        [named, signedIn, entra],
      ]);
    },
  );

  await t.test(
    "migration 107 adds auth.passkey with the plugin's columns, nothing in public",
    async () => {
      assert.equal(MIGRATION_FILES[106], "107-identity-engine-passkey.sql");
      assert.deepEqual(await publicTablesBefore107(), before);
      assert.deepEqual(await authTables(), [
        "account",
        // Migration 161 (DG-400), applied with every migration above.
        "atlasAssertedEmail",
        // Migration 113 (DG-399), applied with every migration above.
        "atlasSsoMember",
        "passkey",
        // Migration 161 (DG-400): the SCIM plugin's tables.
        "scimConnectionBinding",
        "scimGroup",
        "scimGroupMember",
        "scimIdentityTombstone",
        "scimProjectionGrant",
        "scimSubject",
        "scimUser",
        "session",
        "user",
        "verification",
      ]);
      const columns = (
        await db.query(
          "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'passkey' ORDER BY ordinal_position",
        )
      ).rows.map((r) => [r.column_name, r.data_type, r.is_nullable]);
      assert.deepEqual(columns, [
        ["id", "uuid", "NO"],
        ["name", "text", "YES"],
        ["publicKey", "text", "NO"],
        ["userId", "uuid", "NO"],
        ["credentialID", "text", "NO"],
        ["counter", "integer", "NO"],
        ["deviceType", "text", "NO"],
        ["backedUp", "boolean", "NO"],
        ["transports", "text", "YES"],
        ["createdAt", "timestamp with time zone", "YES"],
        ["aaguid", "text", "YES"],
      ]);
      // Deleting the user deletes their passkeys; one credential, one row.
      const constraints = (
        await db.query(
          "SELECT contype, confdeltype FROM pg_constraint WHERE conrelid = 'auth.passkey'::regclass AND contype IN ('f', 'p', 'u') ORDER BY contype",
        )
      ).rows.map((r) => `${r.contype}${r.confdeltype.trim()}`);
      assert.deepEqual(constraints, ["fc", "p", "u"]);
    },
  );

  await t.test(
    "migration 113 adds auth.atlasSsoMember, one row per engine user, gone with the user; nothing in public",
    async () => {
      assert.equal(MIGRATION_FILES[112], "113-identity-engine-sso-member.sql");
      assert.deepEqual(await publicTablesBefore107(), before);
      const columns = (
        await db.query(
          "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'atlasSsoMember' ORDER BY ordinal_position",
        )
      ).rows.map((r) => [r.column_name, r.data_type, r.is_nullable]);
      assert.deepEqual(columns, [
        ["id", "uuid", "NO"],
        ["userId", "uuid", "NO"],
        ["administrator", "boolean", "NO"],
        ["decidedAt", "timestamp with time zone", "NO"],
      ]);
      const constraints = (
        await db.query(
          "SELECT contype, confdeltype FROM pg_constraint WHERE conrelid = 'auth.\"atlasSsoMember\"'::regclass AND contype IN ('f', 'p', 'u') ORDER BY contype",
        )
      ).rows.map((r) => `${r.contype}${r.confdeltype.trim()}`);
      assert.deepEqual(constraints, ["fc", "p", "u"]);
    },
  );

  await t.test(
    "the engine's migration planner finds nothing to create or add",
    async () => {
      const { getMigrations } = await import("better-auth/db/migration");
      const { passkey } = await import("@better-auth/passkey");
      const pool = new pg.Pool({
        connectionString: suUrl,
        options: "-c search_path=auth",
      });
      try {
        const config = validateBetterAuthIdentityConfig(betterAuthInput());
        const planned = await getMigrations(
          betterAuthOptions(config, pool, { passkey }),
        );
        assert.deepEqual(
          {
            create: planned.toBeCreated.map((x) => x.table),
            add: planned.toBeAdded.map((x) => [x.table, Object.keys(x.fields)]),
          },
          { create: [], add: [] },
        );
        // DG-399: with single sign-on the engine plans nothing either. Atlas
        // configures its one provider from the environment (defaultSSO) and
        // drops the plugin's provider table from the schema it declares, so
        // the engine's schema check on PostgreSQL finds no missing table;
        // Atlas's member table (113) needs nothing more.
        const { sso } = await import("@better-auth/sso");
        const withSso = validateBetterAuthIdentityConfig(
          betterAuthInput({
            sso: {
              issuer: "https://idp.example.test",
              clientId: "atlas",
              clientSecret: "client-secret",
              admissionGroups: ["atlas-users"],
            },
          }),
        );
        const plannedSso = await getMigrations(
          betterAuthOptions(withSso, pool, { passkey, sso }),
        );
        assert.deepEqual(
          {
            create: plannedSso.toBeCreated.map((x) => x.table),
            add: plannedSso.toBeAdded.map((x) => [
              x.table,
              Object.keys(x.fields),
            ]),
          },
          { create: [], add: [] },
        );
        // DG-399 B2: and with SAML, whose request and used assertion IDs live
        // in the engine's verification table, the engine plans nothing either.
        const withSaml = validateBetterAuthIdentityConfig(
          betterAuthInput({
            sso: {
              protocol: "saml",
              entryPoint: "https://idp.example.test/sso",
              idpCert: keyWithCertificate("Atlas test IdP").pem,
              idpEntityId: IDP_ENTITY_ID,
              admissionGroups: ["atlas-users"],
            },
          }),
        );
        assert.equal(withSaml.sso.protocol, "saml");
        const plannedSaml = await getMigrations(
          betterAuthOptions(withSaml, pool, { passkey, sso }),
        );
        assert.deepEqual(
          {
            create: plannedSaml.toBeCreated.map((x) => x.table),
            add: plannedSaml.toBeAdded.map((x) => [
              x.table,
              Object.keys(x.fields),
            ]),
          },
          { create: [], add: [] },
        );
      } finally {
        await pool.end();
      }
      // And the engine's tables are still in auth, none in public.
      assert.deepEqual(await publicTablesBefore107(), before);
    },
  );

  // The runtime role, with exactly the reviewed grants file.
  await su.query(
    `CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${rolePassword}'`,
  );
  const grantsSql = (
    await readFile(join(root, "infra/azure/sql/20-runtime-grants.sql"), "utf8")
  ).replaceAll("atlas_runtime", role);
  await db.query(`BEGIN; ${grantsSql}; COMMIT;`);

  await t.test(
    "the runtime role holds exactly the reviewed schema auth grants",
    async () => {
      const expected = readRuntimeGrants().engine;
      const rows = (
        await db.query(
          "SELECT c.relname AS name, string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privileges, bool_or(a.is_grantable) AS grantable FROM pg_class c, aclexplode(c.relacl) a WHERE c.relnamespace = 'auth'::regnamespace AND a.grantee = $1::regrole GROUP BY 1 ORDER BY 1",
          [role],
        )
      ).rows;
      for (const row of rows) assert.equal(row.grantable, false, row.name);
      assert.deepEqual(
        Object.fromEntries(rows.map((r) => [r.name, r.privileges])),
        Object.fromEntries(
          Object.entries(expected.tables)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([table, p]) => [table, [...p].sort().join(",")]),
        ),
      );
      const schema = (
        await db.query(
          "SELECT has_schema_privilege($1, 'auth', 'USAGE') AS usage, has_schema_privilege($1, 'auth', 'CREATE') AS create, (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'auth') AS owner",
          [role],
        )
      ).rows[0];
      assert.deepEqual(
        { usage: schema.usage, create: schema.create },
        { usage: true, create: false },
      );
      assert.notEqual(schema.owner, role);
      const columnRows = (
        await db.query(
          "SELECT c.relname || '.' || at.attname AS name, string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privileges, bool_or(a.is_grantable) AS grantable FROM pg_attribute at JOIN pg_class c ON c.oid = at.attrelid, aclexplode(at.attacl) a WHERE c.relnamespace = 'auth'::regnamespace AND a.grantee = $1::regrole GROUP BY 1 ORDER BY 1",
          [role],
        )
      ).rows;
      for (const row of columnRows)
        assert.equal(row.grantable, false, row.name);
      assert.deepEqual(
        Object.fromEntries(columnRows.map((r) => [r.name, r.privileges])),
        Object.fromEntries(
          Object.entries(expected.columns)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([column, p]) => [column, [...p].sort().join(",")]),
        ),
      );
      const runtime = new pg.Client({ connectionString: runtimeUrl });
      await runtime.connect();
      try {
        // The passkey challenges (DG-397 B1b): read, insert, delete; never
        // update. A passkey: read, insert, its counter; nothing else.
        await runtime.query('SELECT 1 FROM "auth"."verification" WHERE false');
        await runtime.query('DELETE FROM "auth"."verification" WHERE false');
        await assert.rejects(
          runtime.query('UPDATE "auth"."verification" SET "value" = "value"'),
          permissionDenied,
        );
        await runtime.query(
          'UPDATE "auth"."passkey" SET "counter" = "counter" + 1 WHERE false',
        );
        await assert.rejects(
          runtime.query('UPDATE "auth"."passkey" SET "name" = "name"'),
          permissionDenied,
        );
        await assert.rejects(
          runtime.query('DELETE FROM "auth"."passkey"'),
          permissionDenied,
        );
        // DG-399: the member decision: read, insert, delete, re-decide its
        // two columns; never move it to another user.
        await runtime.query(
          'SELECT 1 FROM "auth"."atlasSsoMember" WHERE false',
        );
        await runtime.query('DELETE FROM "auth"."atlasSsoMember" WHERE false');
        await runtime.query(
          'UPDATE "auth"."atlasSsoMember" SET "administrator" = false, "decidedAt" = now() WHERE false',
        );
        await assert.rejects(
          runtime.query(
            'UPDATE "auth"."atlasSsoMember" SET "userId" = "userId"',
          ),
          permissionDenied,
        );
        await assert.rejects(
          runtime.query('UPDATE "auth"."user" SET "atlasOwner" = "atlasOwner"'),
          permissionDenied,
        );
        // The column UPDATEs the engine needs (a Google email verified later;
        // DG-400: SCIM changes a provisioned person's name and email).
        await runtime.query(
          'UPDATE "auth"."user" SET "emailVerified" = true, "updatedAt" = now() WHERE false',
        );
        await runtime.query(
          'UPDATE "auth"."user" SET "name" = "name", "email" = "email" WHERE false',
        );
        await assert.rejects(
          runtime.query('UPDATE "auth"."account" SET "accessToken" = NULL'),
          permissionDenied,
        );
        await assert.rejects(
          runtime.query('DELETE FROM "auth"."user"'),
          permissionDenied,
        );
        await assert.rejects(
          runtime.query('CREATE TABLE "auth"."x" (id int)'),
          permissionDenied,
        );
      } finally {
        await runtime.end();
      }
    },
  );

  let offset = 0;
  const clock = () => Date.now() + offset;
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const store = createPostgresStore({
    connectionString: runtimeUrl,
    ssl: false,
  });
  cleanups.push(() => store.close());
  // As createBetterAuthIdentity assembles it: a password reset ends the
  // person's Atlas sessions (DG-398, owner decision 2026-11-30).
  const engine = createBetterAuthEngine({
    config,
    database: { connectionString: runtimeUrl, ssl: false },
    signOut: createPasswordResetSignOut({
      store,
      tenantId: config.tenantId,
      clock,
    }),
  });
  cleanups.push(() => engine.close());
  const identity = createBetterAuthIdentity({
    config,
    store,
    clock,
    readinessCacheMs: 0,
    engine,
  });
  const engineSessions = async (userId) =>
    (
      await db.query(
        'SELECT count(*)::int AS n FROM "auth"."session" WHERE "userId" = $1',
        [userId],
      )
    ).rows[0].n;
  /**
   * Email and password through the engine's own route, as a browser does.
   * The adapter's route always passes the connection's address
   * (ENGINE_CLIENT_ADDRESS_HEADER); the engine allows 3 sign-ins per 10
   * seconds per address, so each sign-in here comes from its own client
   * (the limit itself: scripts/tests/managed-better-auth-google.test.mjs).
   */
  let clients = 0;
  const engineSignIn = async (
    email = OWNER.email,
    password = OWNER.password,
  ) => {
    clients += 1;
    const answer = await engine.handle(
      new Request(`${ORIGIN}/api/identity/better-auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          [ENGINE_CLIENT_ADDRESS_HEADER]: `198.51.100.${clients}`,
        },
        body: JSON.stringify({ email, password }),
      }),
    );
    const cookie = answer.headers
      .getSetCookie()
      .find((line) => line.startsWith(`${ENGINE_COOKIE}=`));
    return { status: answer.status, cookie: cookie?.split(";")[0] };
  };
  const signIn = async () => {
    const login = await identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies[0].value;
    const engineSession = await engineSignIn();
    assert.equal(engineSession.status, 200);
    assert.ok(engineSession.cookie, "the engine's session cookie");
    const callbackUrl = await identity.betterAuth.bridge({
      state,
      bindingToken,
      headers: new Headers({ cookie: engineSession.cookie }),
    });
    return identity.completeLogin({ callbackUrl, bindingToken });
  };

  let owner;
  await t.test(
    "the owner account (test means until DG-401): one, as the runtime role",
    async () => {
      owner = (await engine.createOwnerAccount(OWNER)).id;
      assert.match(owner, /^[0-9a-f-]{36}$/);
      const row = (
        await db.query(
          'SELECT "atlasOwner", "email" FROM "auth"."user" WHERE "id" = $1',
          [owner],
        )
      ).rows[0];
      assert.deepEqual(row, { atlasOwner: true, email: OWNER.email });
      await assert.rejects(
        engine.createOwnerAccount({
          ...OWNER,
          email: "second.owner@example.test",
        }),
      );
      // A wrong password gets no engine session.
      const wrong = await engineSignIn(OWNER.email, "wrong password here");
      assert.notEqual(wrong.status, 200);
      assert.equal(wrong.cookie, undefined);
    },
  );

  let first;
  await t.test(
    "sign-in ends in the standard three cookies; the bridge ends the engine session",
    async () => {
      first = await signIn();
      assert.deepEqual(
        first.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
        [
          ["__Host-atlas_session", true],
          ["__Host-atlas_csrf", true],
          ["__Host-atlas_login", false],
        ],
      );
      assert.equal(await engineSessions(owner), 0);
      const subject = (
        await db.query(
          "SELECT identity_provider, external_subject FROM public.subjects WHERE object_id = $1",
          [owner],
        )
      ).rows;
      assert.deepEqual(subject, [
        { identity_provider: "better-auth", external_subject: null },
      ]);
      const actor = await identity.authenticate(tokens(first));
      assert.equal(actor.objectId, owner);
      assert.deepEqual(actor.groupIds, [BETTER_AUTH_OWNER_GROUP]);
    },
  );

  await t.test(
    "passkey: the owner registers one through Atlas's routes and signs in with it, as the runtime role; no engine session remains",
    async () => {
      const atlas = tokens(await signIn());
      assert.equal(await engineSessions(owner), 0);
      const challenges = async () =>
        (await db.query('SELECT count(*)::int AS n FROM "auth"."verification"'))
          .rows[0].n;
      const registrationCall = (path, engineJar, body) =>
        callRoute(identity, "POST", path, {
          address: "203.0.113.200",
          headers: {
            origin: [ORIGIN],
            "x-csrf-token": [atlas.csrfToken],
            cookie: [
              [
                `__Host-atlas_session=${atlas.sessionToken}`,
                `__Host-atlas_csrf=${atlas.csrfToken}`,
                engineJar.header(),
              ]
                .filter(Boolean)
                .join("; "),
            ],
            ...(body ? { "content-type": ["application/json"] } : {}),
          },
          body,
        });
      const device = authenticator();
      const registrationJar = jar();
      const options = await registrationCall(
        "/api/identity/better-auth/passkey/registration/options",
        registrationJar,
      );
      assert.equal(options.status, 200, options.body);
      registrationJar.take(options.headers["Set-Cookie"]);
      assert.equal(await challenges(), 1);
      const registered = await registrationCall(
        "/api/identity/better-auth/passkey/registration",
        registrationJar,
        JSON.stringify({
          response: device.register({
            challenge: JSON.parse(options.body).challenge,
          }),
          name: "Olive's key",
        }),
      );
      assert.equal(registered.status, 200, registered.body);
      assert.equal(await challenges(), 0);
      assert.equal(await engineSessions(owner), 0);
      const stored = (
        await db.query(
          'SELECT "userId", "credentialID", "counter", "name" FROM "auth"."passkey"',
        )
      ).rows;
      assert.deepEqual(stored, [
        {
          userId: owner,
          credentialID: device.id,
          counter: 0,
          name: "Olive's key",
        },
      ]);
      // The passkey sign-in, through the bridge.
      const login = await identity.beginLogin({ returnPath: "/" });
      const state = new URL(login.authorizationUrl).searchParams.get("state");
      const bindingToken = login.cookies[0].value;
      const browser = jar();
      const signInOptions = await callRoute(
        identity,
        "GET",
        "/api/identity/better-auth/passkey/generate-authenticate-options",
        { address: "203.0.113.201" },
      );
      assert.equal(signInOptions.status, 200, signInOptions.body);
      browser.take(signInOptions.headers["Set-Cookie"]);
      const verified = await callRoute(
        identity,
        "POST",
        "/api/identity/better-auth/passkey/verify-authentication",
        {
          address: "203.0.113.201",
          headers: {
            origin: [ORIGIN],
            "content-type": ["application/json"],
            cookie: [browser.header()],
          },
          body: JSON.stringify({
            response: device.assert({
              challenge: JSON.parse(signInOptions.body).challenge,
              userHandle: b64(Buffer.from(owner)),
            }),
          }),
        },
      );
      assert.equal(verified.status, 200, verified.body);
      browser.take(verified.headers["Set-Cookie"]);
      assert.equal(await engineSessions(owner), 1);
      assert.equal(
        (await db.query('SELECT "counter" FROM "auth"."passkey"')).rows[0]
          .counter,
        1,
      );
      const bridged = await callRoute(
        identity,
        "GET",
        `/api/identity/better-auth/bridge?state=${state}`,
        {
          headers: {
            cookie: [browser.header({ "__Host-atlas_login": bindingToken })],
          },
        },
      );
      assert.equal(bridged.status, 303, bridged.body);
      const result = await identity.completeLogin({
        callbackUrl: bridged.headers.Location,
        bindingToken,
      });
      assert.deepEqual(
        result.cookies.map((cookie) => [cookie.name, cookie.maxAge > 0]),
        [
          ["__Host-atlas_session", true],
          ["__Host-atlas_csrf", true],
          ["__Host-atlas_login", false],
        ],
      );
      assert.equal(await engineSessions(owner), 0);
      assert.equal(await challenges(), 0);
      const actor = await identity.authenticate(tokens(result));
      assert.equal(actor.objectId, owner);
    },
  );

  await t.test("Atlas logout leaves no engine session", async () => {
    // Another browser signed in to the engine only.
    assert.equal((await engineSignIn()).status, 200);
    assert.equal(await engineSessions(owner), 1);
    await identity.logout({ origin: ORIGIN, ...tokens(first) });
    assert.equal(await engineSessions(owner), 0);
    await assert.rejects(identity.authenticate(tokens(first)), refused);
  });

  // Shared by administration and both key factories, as composition does.
  const credentialRevocations = registerApiKeyRevocation(
    createCredentialRevocations(),
  );
  const pepper = Buffer.alloc(32, 7);
  const settings = { store, tenantId: config.tenantId, clock };
  const keys = createApiKeyServices({
    ...settings,
    pepper,
    credentialRevocations,
  });
  const keyAuth = createApiKeyAuthentication({
    store,
    config,
    principals: identity.principals,
    pepper,
    credentialRevocations,
    clock,
  });

  let second, secret;
  await t.test("a personal API key works under this adapter", async () => {
    second = await signIn();
    const actor = await identity.authenticate(tokens(second));
    const created = await keys.create({
      actor,
      input: { name: "Laptop", validity: "30d" },
      requestId: randomUUID(),
    });
    secret = created.secret;
    const keyActor = await keyAuth.authenticateApiKey(secret, {
      requestId: randomUUID(),
    });
    assert.equal(keyActor.objectId, owner);
    assert.equal(keyActor.id, actor.id);
  });

  await t.test("an invitation records the provider better-auth", async () => {
    const invitee = (
      await db.query(
        `INSERT INTO "auth"."user" ("name", "email", "emailVerified", "updatedAt") VALUES ('Ivy Invitee', 'ivy@example.test', true, now()) RETURNING "id"`,
      )
    ).rows[0].id;
    // The owner as an administrator through group evidence of the owner's
    // one eligibility group (the shape DG-397's administrator question
    // proposes; composition does not configure it yet).
    const admin = createAdminServices({
      ...settings,
      directory: identity.principals,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId: config.tenantId,
        groupObjectId: BETTER_AUTH_OWNER_GROUP,
      }),
      credentialRevocations,
      invitationOrigin: ORIGIN,
      admissionPolicy: config.admissionPolicy,
      identityProvider: "better-auth",
    });
    await admin.invite({
      actor: await identity.authenticate(tokens(second)),
      input: {
        person: { type: "user", tenantId: config.tenantId, objectId: invitee },
      },
      requestId: randomUUID(),
    });
    assert.deepEqual(
      (
        await db.query(
          "SELECT identity_provider, external_subject FROM public.subjects WHERE object_id = $1",
          [invitee],
        )
      ).rows,
      [{ identity_provider: "better-auth", external_subject: null }],
    );
  });

  await t.test(
    "deleting the engine account ends the Atlas session and the API key",
    async () => {
      await db.query('DELETE FROM "auth"."user" WHERE "id" = $1', [owner]);
      const { freshForMs } = apiKeyEvidenceTiming(config);
      offset += Math.max(config.recheckWindowMs, freshForMs) + MINUTE;
      await assert.rejects(identity.authenticate(tokens(second)), refused);
      await assert.rejects(
        keyAuth.authenticateApiKey(secret, { requestId: randomUUID() }),
        refused,
      );
      await identity.settleBackgroundRechecks?.();
    },
  );

  await t.test(
    "migration 104: the external subject CHECK and the immutable subject key",
    async () => {
      const subject = (
        await db.query("SELECT id FROM public.subjects WHERE object_id = $1", [
          owner,
        ])
      ).rows[0].id;
      // A new person of the same tenant whose external subject holds a
      // space. Only the key columns are given: a new row starts in the
      // initial administration state (migration 009's insert guard), so a
      // copy of the signed-in owner's row would be refused by that guard
      // before the CHECK is reached.
      await assert.rejects(
        db.query(
          "INSERT INTO public.subjects(id, tenant_id, object_id, display_name, identity_provider, external_subject) SELECT gen_random_uuid(), tenant_id, gen_random_uuid(), 'Probe', 'better-auth', 'a b' FROM public.subjects WHERE id = $1",
          [subject],
        ),
        (error) =>
          error.code === "23514" &&
          error.constraint === "subjects_external_subject_text",
      );
      for (const assignment of [
        "identity_provider = 'entra'",
        "external_subject = 'someone-else'",
      ])
        await assert.rejects(
          db.query(`UPDATE public.subjects SET ${assignment} WHERE id = $1`, [
            subject,
          ]),
          (error) =>
            error.code === "23514" &&
            error.constraint === "subjects_key_immutable",
          assignment,
        );
      // Other columns still change.
      await db.query(
        "UPDATE public.subjects SET display_name = display_name WHERE id = $1",
        [subject],
      );
    },
  );

  await t.test(
    "Google through the engine as the runtime role: only an open email invitation and a verified address create a user; a refused sign-in leaves no engine row",
    async (st) => {
      const google = { clientId: "atlas-test.apps.example", clientSecret: "g" };
      const tokenEndpoint = "https://oauth2.googleapis.com/token";
      // Google's token endpoint, faked: every other outbound request fails.
      const claims = {
        sub: "google-sub-db",
        email: "gina.google@example.test",
        name: "Gina Google",
        email_verified: true,
      };
      const calls = [];
      const original = globalThis.fetch;
      globalThis.fetch = async (input) => {
        const url =
          typeof input === "string" ? input : (input.url ?? String(input));
        calls.push(url);
        if (url !== tokenEndpoint)
          throw new Error(`no network in tests: ${url}`);
        const now = Math.floor(Date.now() / 1000);
        const part = (value) =>
          Buffer.from(JSON.stringify(value)).toString("base64url");
        return new Response(
          JSON.stringify({
            access_token: "google-access",
            refresh_token: "google-refresh",
            expires_in: 3600,
            token_type: "Bearer",
            scope: "openid email profile",
            id_token: [
              part({ alg: "none", typ: "JWT" }),
              part({
                iss: "https://accounts.google.com",
                aud: google.clientId,
                iat: now,
                exp: now + 3600,
                ...claims,
              }),
              "",
            ].join("."),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      };
      st.after(() => {
        globalThis.fetch = original;
      });
      const googleConfig = validateBetterAuthIdentityConfig(
        betterAuthInput({ google }),
      );
      // DG-397 B3: the admission over the Atlas store, as composition
      // builds it (createBetterAuthIdentity without an injected engine).
      const googleEngine = createBetterAuthEngine({
        config: googleConfig,
        database: { connectionString: runtimeUrl, ssl: false },
        admission: createEmailInvitationAdmission({
          store,
          tenantId: googleConfig.tenantId,
        }),
      });
      cleanups.push(() => googleEngine.close());
      const googleIdentity = createBetterAuthIdentity({
        config: googleConfig,
        store,
        clock,
        readinessCacheMs: 0,
        engine: googleEngine,
      });
      const base = `${ORIGIN}/api/identity/better-auth`;
      // What the adapter's route sends the engine (socialBody, headersOf).
      const googleSignIn = async () => {
        const login = await googleIdentity.beginLogin({ returnPath: "/" });
        const state = new URL(login.authorizationUrl).searchParams.get("state");
        clients += 1;
        const start = await googleEngine.handle(
          new Request(`${base}/sign-in/social`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: ORIGIN,
              [ENGINE_CLIENT_ADDRESS_HEADER]: `198.51.100.${clients}`,
            },
            body: JSON.stringify({
              provider: "google",
              callbackURL: `/api/identity/better-auth/bridge?state=${state}`,
              errorCallbackURL: "/api/identity/better-auth/error",
            }),
          }),
        );
        assert.equal(start.status, 200, await start.clone().text());
        const authorize = new URL((await start.json()).url);
        const cookie = start.headers
          .getSetCookie()
          .map((line) => line.split(";")[0])
          .join("; ");
        const callback = await googleEngine.handle(
          new Request(
            `${base}/callback/google?code=google-code&state=${authorize.searchParams.get("state")}`,
            {
              headers: {
                cookie,
                [ENGINE_CLIENT_ADDRESS_HEADER]: `198.51.100.${clients}`,
              },
            },
          ),
        );
        const location = new URL(callback.headers.get("location"), ORIGIN);
        const session = callback.headers
          .getSetCookie()
          .find((line) => line.startsWith(`${ENGINE_COOKIE}=`));
        return {
          status: callback.status,
          location,
          session: session?.split(";")[0],
          state,
          bindingToken: login.cookies[0].value,
        };
      };
      const userRow = async () =>
        (
          await db.query(
            'SELECT "id", "emailVerified", "updatedAt", "name", "atlasOwner" FROM "auth"."user" WHERE "email" = $1',
            [claims.email],
          )
        ).rows;
      const accountRows = async (userId) =>
        (
          await db.query(
            'SELECT "providerId", "accountId", "accessToken", "refreshToken", "idToken", "accessTokenExpiresAt", "refreshTokenExpiresAt", "updatedAt" FROM "auth"."account" WHERE "userId" = $1',
            [userId],
          )
        ).rows;

      const admin = createAdminServices({
        ...settings,
        directory: identity.principals,
        administratorEvidence: createGroupAdministratorEvidence({
          tenantId: config.tenantId,
          groupObjectId: BETTER_AUTH_OWNER_GROUP,
        }),
        credentialRevocations,
        // As composition wires it: ATLAS_MAIL unset under Better Auth is
        // the "none" adapter (without it the services fall back to the
        // Entra mailbox send, which this deployment has not).
        mail: createMail({ config: undefined, identityKind: "better-auth" }),
        invitationOrigin: ORIGIN,
        admissionPolicy: config.admissionPolicy,
        identityProvider: "better-auth",
      });
      // The owner's engine user was deleted above: a new owner account
      // (the owner claim) signs in and is the inviting administrator.
      await engine.createOwnerAccount(OWNER);
      const actor = await identity.authenticate(tokens(await signIn()));
      const inviteEmail = (email) =>
        admin.inviteEmail({ actor, input: { email }, requestId: randomUUID() });
      const engineRows = async () =>
        (
          await db.query(
            'SELECT (SELECT count(*)::int FROM "auth"."user") AS users, (SELECT count(*)::int FROM "auth"."account") AS accounts, (SELECT count(*)::int FROM "auth"."session") AS sessions',
          )
        ).rows[0];
      const invitationRow = async (id) =>
        (
          await db.query(
            "SELECT email, invited_by, cancelled_at, consumed_at, consumed_by FROM public.email_invitations WHERE id = $1",
            [id],
          )
        ).rows[0];
      // Atlas's own records a refusal must not leave behind: subjects,
      // subject invitations and consumed email invitations.
      const atlasRows = async () =>
        (
          await db.query(
            "SELECT (SELECT count(*)::int FROM public.subjects) AS subjects, (SELECT count(*)::int FROM public.subject_invitations) AS subject_invitations, (SELECT count(*)::int FROM public.email_invitations WHERE consumed_at IS NOT NULL) AS consumed_email_invitations",
          )
        ).rows[0];
      // A refused creation: the engine's error redirect, no engine session,
      // not one row more in auth.user, auth.account or auth.session, and
      // none in public.subjects or public.subject_invitations either.
      const refusedSignIn = async (label) => {
        const before = await engineRows();
        const atlasBefore = await atlasRows();
        const attempt = await googleSignIn();
        assert.equal(attempt.status, 302, label);
        assert.equal(
          attempt.location.pathname,
          "/api/identity/better-auth/error",
          `${label}: ${attempt.location.href}`,
        );
        assert.equal(attempt.session, undefined, label);
        assert.deepEqual(await engineRows(), before, label);
        assert.deepEqual(await atlasRows(), atlasBefore, label);
        assert.deepEqual(await userRow(), [], label);
      };

      // Not invited, verified by Google: refused, nothing written.
      await refusedSignIn("uninvited");

      // The administrator invites the address in other letter case.
      const invited = await inviteEmail(" Gina.Google@Example.TEST ");
      assert.equal(invited.status, 201);
      assert.equal(invited.value.email, claims.email);
      assert.equal(invited.value.invitedBy, actor.id);
      // A second open invitation for the address: the service's conflict,
      // and directly the partial unique index of schema 110.
      await assert.rejects(
        inviteEmail("gina.google@example.test"),
        (error) => error?.code === "conflict",
      );
      await assert.rejects(
        db.query(
          "INSERT INTO public.email_invitations(id, tenant_id, email, invited_by) VALUES (gen_random_uuid(), $1, $2, $3)",
          [config.tenantId, claims.email, actor.id],
        ),
        (error) =>
          error.code === "23505" &&
          error.constraint === "email_invitations_open",
      );
      // History is permanent.
      await assert.rejects(
        db.query("DELETE FROM public.email_invitations WHERE id = $1", [
          invited.value.id,
        ]),
        (error) => error.code === "23514",
      );
      assert.deepEqual(
        (await admin.listEmailInvitations({ actor })).items.map((i) => i.id),
        [invited.value.id],
      );

      // DG-398 (schema 116): without mail the answer carries the one-time
      // link to copy; the row keeps only its token's SHA-256 hash, which
      // never changes, and the audit names neither.
      assert.equal(invited.value.delivery, "copy-link");
      const linkOf = (answer) => {
        const url = new URL(answer.value.link);
        assert.equal(url.origin, ORIGIN);
        assert.equal(url.pathname, "/sign-in");
        const [id, token] = url.hash.slice("#invitation=".length).split(".");
        assert.equal(id, answer.value.id);
        return token;
      };
      const firstToken = linkOf(invited);
      const storedHash = async (id) =>
        (
          await db.query(
            "SELECT token_hash FROM public.email_invitations WHERE id = $1",
            [id],
          )
        ).rows[0].token_hash;
      assert.equal(
        await storedHash(invited.value.id),
        invitationTokenHash(firstToken),
      );
      await assert.rejects(
        db.query(
          "UPDATE public.email_invitations SET token_hash = $2 WHERE id = $1",
          [invited.value.id, "0".repeat(64)],
        ),
        (error) => error.code === "23514",
      );
      await assert.rejects(
        db.query(
          "INSERT INTO public.email_invitations(id, tenant_id, email, invited_by, token_hash) VALUES (gen_random_uuid(), $1, $2, $3, $4)",
          [config.tenantId, "hash.case@example.test", actor.id, "ABC"],
        ),
        (error) => error.code === "23514",
      );

      // The invited person accepts the link with a password: the real
      // admission over the store (runtime role) records them, the engine
      // user's address is verified and its password account exists.
      const ivy = await inviteEmail("ivy.invited@example.test");
      const ivyToken = linkOf(ivy);
      const accept = (invitationId, token) =>
        googleEngine.acceptInvitation({
          invitationId,
          token,
          password: "a-long-enough-password",
        });
      const atlasBeforeAccept = await atlasRows();
      assert.notEqual(
        (await accept(ivy.value.id, firstToken)).status,
        "accepted",
        "another invitation's token",
      );
      assert.notEqual(
        (await accept(ivy.value.id, "A".repeat(43))).status,
        "accepted",
        "a wrong token",
      );
      assert.deepEqual(await atlasRows(), atlasBeforeAccept);
      assert.deepEqual(await accept(ivy.value.id, ivyToken), {
        status: "accepted",
        email: "ivy.invited@example.test",
      });
      const [ivyUser] = (
        await db.query(
          'SELECT "id", "emailVerified" FROM "auth"."user" WHERE "email" = $1',
          ["ivy.invited@example.test"],
        )
      ).rows;
      assert.equal(ivyUser.emailVerified, true);
      assert.deepEqual(
        (
          await db.query(
            'SELECT "providerId", "password" IS NOT NULL AS "hasPassword" FROM "auth"."account" WHERE "userId" = $1',
            [ivyUser.id],
          )
        ).rows,
        [{ providerId: "credential", hasPassword: true }],
      );
      assert.notEqual((await invitationRow(ivy.value.id)).consumed_at, null);
      assert.notEqual(
        (await accept(ivy.value.id, ivyToken)).status,
        "accepted",
        "a used link",
      );
      const auditText = JSON.stringify(
        (
          await db.query(
            "SELECT * FROM public.audit WHERE action LIKE 'admin.email-invitation.%'",
          )
        ).rows,
      );
      for (const secret of [
        firstToken,
        ivyToken,
        invitationTokenHash(firstToken),
        invitationTokenHash(ivyToken),
      ])
        assert.ok(!auditText.includes(secret));

      // Invited, but Google does not mark the address verified: refused,
      // the invitation stays open.
      claims.email_verified = false;
      await refusedSignIn("unverified");
      assert.equal((await invitationRow(invited.value.id)).consumed_at, null);

      // Invited and verified: the engine creates the user and its google
      // account (no token), with the ID the admission recorded.
      claims.email_verified = true;
      const first = await googleSignIn();
      assert.equal(first.status, 302);
      assert.equal(
        first.location.pathname,
        "/api/identity/better-auth/bridge",
        first.location.href,
      );
      assert.ok(first.session, "the engine's session cookie");
      const [created, ...more] = await userRow();
      assert.equal(more.length, 0);
      assert.equal(created.emailVerified, true);
      assert.equal(created.atlasOwner, false);
      const [account, ...otherAccounts] = await accountRows(created.id);
      assert.equal(otherAccounts.length, 0);
      assert.deepEqual(
        { ...account, updatedAt: undefined },
        {
          providerId: "google",
          accountId: claims.sub,
          accessToken: null,
          refreshToken: null,
          idToken: null,
          accessTokenExpiresAt: null,
          refreshTokenExpiresAt: null,
          updatedAt: undefined,
        },
      );
      // The invitation is consumed by the person, who holds an ordinary
      // invitation by the inviting administrator, audited.
      const subject = (
        await db.query(
          "SELECT id, identity_provider, display_name FROM public.subjects WHERE tenant_id = $1 AND object_id = $2",
          [config.tenantId, created.id],
        )
      ).rows[0];
      assert.equal(subject.identity_provider, "better-auth");
      assert.equal(subject.display_name, "Gina Google");
      const consumed = await invitationRow(invited.value.id);
      assert.equal(consumed.consumed_by, subject.id);
      assert.notEqual(consumed.consumed_at, null);
      assert.equal(consumed.cancelled_at, null);
      assert.deepEqual(
        (
          await db.query(
            "SELECT invited_by, cancelled_at FROM public.subject_invitations WHERE subject_id = $1",
            [subject.id],
          )
        ).rows,
        [{ invited_by: actor.id, cancelled_at: null }],
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM public.audit WHERE action = 'admin.email-invitation.accept' AND resource_id = $1 AND actor_id = $2",
            [subject.id, actor.id],
          )
        ).rows[0].n,
        1,
      );
      assert.deepEqual((await admin.listEmailInvitations({ actor })).items, []);
      // The bridge reads and ends that engine session as the runtime role,
      // and the invited person is admitted.
      const callbackUrl = await googleIdentity.betterAuth.bridge({
        state: first.state,
        bindingToken: first.bindingToken,
        headers: new Headers({ cookie: first.session }),
      });
      assert.equal(await engineSessions(created.id), 0);
      const admitted = await googleIdentity.completeLogin({
        callbackUrl,
        bindingToken: first.bindingToken,
      });
      assert.equal(
        (await googleIdentity.authenticate(tokens(admitted))).id,
        subject.id,
      );

      // A later sign-in of a user whose emailVerified is false (set here as
      // the superuser: Google creation now needs a verified address) updates
      // only emailVerified and updatedAt, never the account row.
      await db.query(
        'UPDATE "auth"."user" SET "emailVerified" = false WHERE "id" = $1',
        [created.id],
      );
      const [unverified] = await userRow();
      claims.name = "Gina Renamed";
      const renewed = await googleSignIn();
      assert.equal(renewed.status, 302);
      assert.equal(
        renewed.location.pathname,
        "/api/identity/better-auth/bridge",
        renewed.location.href,
      );
      const [updated, ...again] = await userRow();
      assert.equal(again.length, 0);
      assert.equal(updated.id, created.id);
      assert.equal(updated.emailVerified, true);
      assert.equal(updated.name, created.name);
      assert.ok(
        updated.updatedAt.getTime() > unverified.updatedAt.getTime(),
        `${updated.updatedAt.toISOString()} > ${unverified.updatedAt.toISOString()}`,
      );
      assert.deepEqual(await accountRows(created.id), [account]);

      // An already consumed invitation admits nobody again: with the engine
      // user gone, the same address is refused.
      await db.query('DELETE FROM "auth"."account" WHERE "userId" = $1', [
        created.id,
      ]);
      await db.query('DELETE FROM "auth"."session" WHERE "userId" = $1', [
        created.id,
      ]);
      await db.query('DELETE FROM "auth"."user" WHERE "id" = $1', [created.id]);
      await refusedSignIn("consumed");

      // A cancelled invitation admits nobody either.
      const cancelledInvitation = await inviteEmail("cara@example.test");
      const cancelled = await admin.cancelEmailInvitation({
        actor,
        invitationId: cancelledInvitation.value.id,
        requestId: randomUUID(),
      });
      assert.equal(cancelled.value.id, cancelledInvitation.value.id);
      assert.notEqual(
        (await invitationRow(cancelledInvitation.value.id)).cancelled_at,
        null,
      );
      await assert.rejects(
        admin.cancelEmailInvitation({
          actor,
          invitationId: cancelledInvitation.value.id,
          requestId: randomUUID(),
        }),
        (error) => error?.code === "not-found",
      );
      claims.sub = "google-sub-cara";
      claims.email = "cara@example.test";
      claims.name = "Cara";
      await refusedSignIn("cancelled");
      // Six Google sign-ins (uninvited, unverified, first, renewed,
      // consumed, cancelled): each one token exchange and nothing else.
      assert.equal(calls.length, 6);
      assert.deepEqual(calls, Array(6).fill(tokenEndpoint));
    },
  );

  await t.test(
    "a password reset under the runtime role changes only the password (the column grant), ends every Atlas session of the person and leaves the personal API key working (DG-398)",
    async () => {
      // A system sender that records the reset email (mail.mjs's port shape).
      const sent = [];
      engine.attachMail(
        Object.freeze({
          adapter: "smtp",
          capabilities: { sendAsPerson: false, sendAsSystem: true },
          personMailbox: false,
          triggered: { kind: "system", able: true, single: true, bulk: true },
          bulk: true,
          async send(request) {
            sent.push(request);
            return { accepted: true, recipient: OWNER.email };
          },
          async ready() {
            return true;
          },
        }),
      );
      const engineCall = (path, body, address) =>
        engine.handle(
          new Request(`${ORIGIN}/api/identity/better-auth/${path}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: ORIGIN,
              [ENGINE_CLIENT_ADDRESS_HEADER]: address,
            },
            body: JSON.stringify(body),
          }),
        );
      const first = await signIn();
      const other = await signIn();
      const actor = await identity.authenticate(tokens(first));
      await identity.authenticate(tokens(other));
      const key = await keys.create({
        actor,
        input: { name: "Reset survivor", validity: "30d" },
        requestId: randomUUID(),
      });
      const ownerId = actor.objectId;
      const passwordOf = async () =>
        (
          await db.query(
            `SELECT "password" FROM "auth"."account" WHERE "userId" = $1 AND "providerId" = 'credential'`,
            [ownerId],
          )
        ).rows[0].password;
      const before = await passwordOf();
      const asked = await engineCall(
        "request-password-reset",
        { email: OWNER.email },
        "198.51.100.250",
      );
      assert.equal(asked.status, 200);
      // The send does not hold up the answer.
      for (let i = 0; i < 100 && sent.length === 0; i += 1)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(sent.length, 1);
      const token = /#reset=([A-Za-z0-9_-]+)/.exec(sent[0].html)[1];
      const reset = await engineCall(
        "reset-password",
        { token, newPassword: "owner-password-after-reset" },
        "198.51.100.251",
      );
      assert.equal(reset.status, 200, await reset.text());
      // The runtime role updated the password column (its column-limited grant).
      assert.notEqual(await passwordOf(), before);
      assert.equal(await engineSessions(ownerId), 0);
      // Both Atlas browser sessions are refused; the API key still works.
      for (const session of [first, other])
        await assert.rejects(identity.authenticate(tokens(session)), refused);
      const keyActor = await keyAuth.authenticateApiKey(key.secret, {
        requestId: randomUUID(),
      });
      assert.equal(keyActor.id, actor.id);
      // The new password signs in.
      assert.equal(
        (await engineSignIn(OWNER.email, "owner-password-after-reset")).status,
        200,
      );
    },
  );

  // DG-399 (deliverables A and B1, criteria 2 and 4): single sign-on through
  // the engine as the runtime role, against the test OIDC provider and the
  // test SAML provider on 127.0.0.1. Admission by directory groups writes
  // the engine user, its account, auth."atlasSsoMember" and the Atlas
  // subject; a refusal writes none of them; a later refusal of a known
  // person deletes the member row, so the next re-check ends their session
  // and key; the owner's password sign-in is the audited break-glass.
  await t.test(
    "single sign-on as the runtime role: OIDC and SAML admit by groups, a refusal writes nothing, a known person refused loses access at the next re-check, the owner's password sign-in is audited",
    async (st) => {
      const SSO_ORIGIN = SAML_TEST_ORIGIN;
      const PREFIX = "/api/identity/better-auth";
      const SSO_GROUPS = {
        admissionGroups: ["atlas-users"],
        administratorGroups: ["atlas-admins"],
      };
      const client = { clientId: "atlas-sso-db", clientSecret: "sso-db" };
      const provider = await startOidcProvider(st, client);
      const idp = await startIdp(st);
      const ssoInput = (sso) =>
        betterAuthInput({
          origin: SSO_ORIGIN,
          callbackUrl: `${SSO_ORIGIN}/api/auth/callback`,
          sso,
        });
      const assemble = (sso) => {
        const ssoConfig = validateDevelopmentBetterAuthIdentityConfig(
          ssoInput(sso),
        );
        assert.equal(ssoConfig.tenantId, config.tenantId);
        // As composition builds it: the break-glass audit over the store.
        const realEngine = createBetterAuthEngine({
          config: ssoConfig,
          database: { connectionString: runtimeUrl, ssl: false },
          breakGlass: createBreakGlassAudit({
            store,
            tenantId: ssoConfig.tenantId,
          }),
        });
        // The adapter answers any uncoded engine error as a bare 503: a
        // thrown error or a 5xx answer is printed here (silent when green),
        // then passed on unchanged. It found the missing provider table.
        const ssoEngine = Object.freeze({
          ...realEngine,
          async handle(request) {
            try {
              const answer = await realEngine.handle(request);
              if (answer.status >= 500)
                console.error(
                  "single sign-on engine answer",
                  request.method,
                  new URL(request.url).pathname,
                  answer.status,
                  await answer.clone().text(),
                );
              return answer;
            } catch (error) {
              console.error(
                "single sign-on engine threw",
                request.method,
                new URL(request.url).pathname,
                {
                  message: error?.message,
                  code: error?.code,
                  status: error?.status ?? error?.statusCode,
                  body: error?.body,
                  cause: error?.cause,
                },
                error?.stack,
              );
              throw error;
            }
          },
        });
        cleanups.push(() => ssoEngine.close());
        const ssoIdentity = createBetterAuthIdentity({
          config: ssoConfig,
          store,
          clock,
          readinessCacheMs: 0,
          engine: ssoEngine,
        });
        const ssoKeys = createApiKeyAuthentication({
          store,
          config: ssoConfig,
          principals: ssoIdentity.principals,
          pepper,
          credentialRevocations,
          clock,
        });
        return { ssoConfig, ssoEngine, ssoIdentity, ssoKeys };
      };
      const oidc = assemble({
        issuer: provider.issuer,
        ...client,
        ...SSO_GROUPS,
      });
      const saml = assemble({
        protocol: "saml",
        entryPoint: idp.entryPoint,
        idpCert: idp.signing.pem,
        idpEntityId: IDP_ENTITY_ID,
        ...SSO_GROUPS,
      });
      const route = (mode, method, path, options = {}) => {
        clients += 1;
        return callRoute(mode.ssoIdentity, method, path, {
          address: `198.51.100.${clients % 250}`,
          ...options,
        });
      };
      const start = async (mode, providerId) => {
        const login = await mode.ssoIdentity.beginLogin({ returnPath: "/" });
        const state = new URL(login.authorizationUrl).searchParams.get("state");
        const cookies = jar();
        const answer = await route(mode, "POST", `${PREFIX}/sign-in/sso`, {
          headers: {
            origin: [SSO_ORIGIN],
            "content-type": ["application/json"],
          },
          body: JSON.stringify({
            providerId,
            callbackURL: `${PREFIX}/bridge?state=${state}`,
          }),
        });
        assert.equal(answer.status, 200, answer.body);
        cookies.take(answer.headers["Set-Cookie"]);
        return {
          url: JSON.parse(answer.body).url,
          cookies,
          state,
          bindingToken: login.cookies[0].value,
        };
      };
      const oidcSignIn = async (claims) => {
        const begun = await start(oidc, "oidc");
        const granted = provider.authorize(begun.url, claims);
        const answer = await route(
          oidc,
          "GET",
          `${PREFIX}/sso/callback/oidc?code=${granted.code}&state=${granted.state}`,
          { headers: { cookie: [begun.cookies.header()] } },
        );
        begun.cookies.take(answer.headers["Set-Cookie"]);
        return { ...begun, answer };
      };
      const samlPost = (begun, xml, cookie = begun.cookies.header()) =>
        route(saml, "POST", `${PREFIX}/sso/saml2/sp/acs/saml`, {
          headers: {
            "content-type": ["application/x-www-form-urlencoded"],
            cookie: [cookie],
          },
          body: new URLSearchParams({
            SAMLResponse: Buffer.from(xml).toString("base64"),
            RelayState: begun.request.relayState,
          }).toString(),
        });
      const samlSignIn = async (person) => {
        const begun = await start(saml, "saml");
        begun.request = await idp.receive(begun.url);
        const xml = signAssertion(
          responseXml({
            inResponseTo: begun.request.id,
            destination: begun.request.acs,
            ...person,
          }),
          idp.signing,
        );
        const cookieBefore = begun.cookies.header();
        const answer = await samlPost(begun, xml, cookieBefore);
        begun.cookies.take(answer.headers["Set-Cookie"]);
        return { ...begun, answer, xml, cookieBefore };
      };
      const landing = (answer) =>
        new URL(answer.headers.Location, SSO_ORIGIN).pathname;
      const admit = async (mode, signedIn) => {
        assert.equal(signedIn.answer.status, 302, signedIn.answer.body);
        assert.equal(landing(signedIn.answer), `${PREFIX}/bridge`);
        const callbackUrl = await mode.ssoIdentity.betterAuth.bridge({
          state: signedIn.state,
          bindingToken: signedIn.bindingToken,
          headers: new Headers({ cookie: signedIn.cookies.header() }),
        });
        return tokens(
          await mode.ssoIdentity.completeLogin({
            callbackUrl,
            bindingToken: signedIn.bindingToken,
          }),
        );
      };
      const rows = async () =>
        (
          await db.query(
            'SELECT (SELECT count(*)::int FROM "auth"."user") AS users, (SELECT count(*)::int FROM "auth"."account") AS accounts, (SELECT count(*)::int FROM "auth"."session") AS sessions, (SELECT count(*)::int FROM "auth"."atlasSsoMember") AS members, (SELECT count(*)::int FROM public.subjects) AS subjects',
          )
        ).rows[0];
      const person = async (email) =>
        (
          await db.query(
            'SELECT u."id", u."atlasOwner", a."providerId", a."accountId", a."accessToken", a."refreshToken", a."idToken", m."administrator" FROM "auth"."user" u LEFT JOIN "auth"."account" a ON a."userId" = u."id" LEFT JOIN "auth"."atlasSsoMember" m ON m."userId" = u."id" WHERE u."email" = $1',
            [email],
          )
        ).rows;
      const refusedSignIn = async (label, signIn) => {
        const before = await rows();
        const { answer } = await signIn();
        assert.equal(answer.status, 302, `${label}: ${answer.body}`);
        assert.equal(landing(answer), `${PREFIX}/error`, label);
        assert.deepEqual(await rows(), before, label);
      };

      // The runtime grants on auth.verification are what the SAML request
      // IDs and used assertion IDs need: read, insert, delete, no update.
      assert.deepEqual(
        (
          await db.query(
            "SELECT has_table_privilege($1, 'auth.verification', 'SELECT') AS s, has_table_privilege($1, 'auth.verification', 'INSERT') AS i, has_table_privilege($1, 'auth.verification', 'DELETE') AS d, has_table_privilege($1, 'auth.verification', 'UPDATE') AS u",
            [role],
          )
        ).rows[0],
        { s: true, i: true, d: true, u: false },
      );

      // OIDC: a person in an admission group is admitted.
      const olga = {
        sub: "oidc-sub-db",
        email: "olga.oidc@example.test",
        name: "Olga Oidc",
        groups: ["atlas-users"],
      };
      const before = await rows();
      const olgaTokens = await admit(oidc, await oidcSignIn(olga));
      const [olgaRow, ...moreOlga] = await person(olga.email);
      assert.equal(moreOlga.length, 0);
      assert.deepEqual(
        { ...olgaRow, id: undefined },
        {
          id: undefined,
          atlasOwner: false,
          providerId: "oidc",
          accountId: olga.sub,
          accessToken: null,
          refreshToken: null,
          idToken: null,
          administrator: false,
        },
      );
      assert.equal(await engineSessions(olgaRow.id), 0);
      assert.deepEqual(await rows(), {
        ...before,
        users: before.users + 1,
        accounts: before.accounts + 1,
        members: before.members + 1,
        subjects: before.subjects + 1,
      });
      assert.deepEqual(
        (
          await db.query(
            "SELECT identity_provider, external_subject FROM public.subjects WHERE object_id = $1",
            [olgaRow.id],
          )
        ).rows,
        [{ identity_provider: "better-auth", external_subject: null }],
      );
      const olgaActor = await oidc.ssoIdentity.authenticate(olgaTokens);
      assert.equal(olgaActor.objectId, olgaRow.id);
      const olgaKey = (
        await keys.create({
          actor: olgaActor,
          input: { name: "Laptop", validity: "30d" },
          requestId: randomUUID(),
        })
      ).secret;
      assert.equal(
        (
          await oidc.ssoKeys.authenticateApiKey(olgaKey, {
            requestId: randomUUID(),
          })
        ).id,
        olgaActor.id,
      );

      // OIDC: a new person in no mapped group writes nothing.
      await refusedSignIn("oidc outsider", () =>
        oidcSignIn({
          sub: "oidc-sub-outsider",
          email: "otto.outsider@example.test",
          name: "Otto Outsider",
          groups: ["somewhere-else"],
        }),
      );
      assert.deepEqual(await person("otto.outsider@example.test"), []);

      // SAML: a person in an admission group is admitted; the request ID is
      // consumed and the used assertion ID kept, as the runtime role.
      const sasha = {
        nameId: "saml-person-db",
        email: "sasha.saml@example.test",
        name: "Sasha Saml",
        groups: ["atlas-users"],
      };
      const samlBefore = await rows();
      const signedIn = await samlSignIn(sasha);
      const sashaTokens = await admit(saml, signedIn);
      const [sashaRow, ...moreSasha] = await person(sasha.email);
      assert.equal(moreSasha.length, 0);
      assert.equal(sashaRow.providerId, "saml");
      assert.equal(sashaRow.accountId, sasha.nameId);
      assert.equal(sashaRow.administrator, false);
      assert.equal(sashaRow.accessToken, null);
      assert.deepEqual(await rows(), {
        ...samlBefore,
        users: samlBefore.users + 1,
        accounts: samlBefore.accounts + 1,
        members: samlBefore.members + 1,
        subjects: samlBefore.subjects + 1,
      });
      assert.equal(
        (await saml.ssoIdentity.authenticate(sashaTokens)).objectId,
        sashaRow.id,
      );
      // The same response and relay state cookie posted again sign nobody in.
      const replayBefore = await rows();
      const replay = await samlPost(
        signedIn,
        signedIn.xml,
        signedIn.cookieBefore,
      );
      assert.equal(replay.status, 302);
      assert.equal(landing(replay), `${PREFIX}/error`);
      assert.deepEqual(await rows(), replayBefore);

      // SAML: a new person in no mapped group writes nothing.
      await refusedSignIn("saml outsider", () =>
        samlSignIn({
          nameId: "saml-outsider-db",
          email: "sven.outsider@example.test",
          name: "Sven Outsider",
          groups: ["somewhere-else"],
        }),
      );
      assert.deepEqual(await person("sven.outsider@example.test"), []);

      // OIDC: the known person, now in no mapped group, is refused; the
      // member row goes, and the next re-check ends the session and the key.
      const refusedAgain = await oidcSignIn({ ...olga, groups: [] });
      assert.equal(landing(refusedAgain.answer), `${PREFIX}/error`);
      assert.equal(
        (
          await db.query(
            'SELECT count(*)::int AS n FROM "auth"."atlasSsoMember" WHERE "userId" = $1',
            [olgaRow.id],
          )
        ).rows[0].n,
        0,
      );
      const { freshForMs } = apiKeyEvidenceTiming(oidc.ssoConfig);
      offset += Math.max(oidc.ssoConfig.recheckWindowMs, freshForMs) + MINUTE;
      await assert.rejects(oidc.ssoIdentity.authenticate(olgaTokens), refused);
      await assert.rejects(
        oidc.ssoKeys.authenticateApiKey(olgaKey, { requestId: randomUUID() }),
        refused,
      );
      await oidc.ssoIdentity.settleBackgroundRechecks?.();

      // DG-399 milestone 4, on PostgreSQL as the runtime role: the provider's
      // group claim (OIDC) or attribute (SAML) maps to admission and to the
      // administrator role, decided again at every sign-in. Its proof without
      // the fix: drop the administrator decision in resolveSsoUser
      // (better-auth.mjs) and the administrator half fails.
      await st.test(
        "milestone 4: group or claim mapping to admission and to the administrator role",
        async () => {
          const ADMIN = "administrator half of milestone 4";
          const ADMISSION = "admission half of milestone 4";
          const evidenceOf = (mode) =>
            administratorEvidenceFrom({
              tenantId: mode.ssoConfig.tenantId,
              identity: mode.ssoIdentity,
            });
          const oidcEvidence = evidenceOf(oidc);
          assert.equal(oidcEvidence.configured, true, ADMIN);

          // OIDC: a claim naming only an administrator group admits the
          // person and makes them an administrator.
          const ada = {
            sub: "oidc-sub-admin-db",
            email: "ada.admin@example.test",
            name: "Ada Admin",
            groups: ["atlas-admins"],
          };
          const adaTokens = await admit(oidc, await oidcSignIn(ada));
          const [adaRow, ...moreAda] = await person(ada.email);
          assert.equal(moreAda.length, 0, ADMISSION);
          assert.equal(
            adaRow.administrator,
            true,
            `${ADMIN}: the administrator group in the claim is recorded on the member row`,
          );
          const adaActor = await oidc.ssoIdentity.authenticate(adaTokens);
          assert.equal(
            adaActor.objectId,
            adaRow.id,
            `${ADMISSION}: an administrator group alone admits`,
          );
          // Sorted, as the session store persists them.
          assert.deepEqual(
            adaActor.groupIds,
            [BETTER_AUTH_OWNER_GROUP, BETTER_AUTH_SSO_MEMBER_GROUP],
            `${ADMIN}: the session carries the administrator group`,
          );
          assert.equal(
            (await oidcEvidence.check({ actor: adaActor, now: clock() }))
              ?.administrator,
            true,
            `${ADMIN}: Atlas's administrator seam names the person an administrator`,
          );

          // The next sign-in with only an admission group: still admitted,
          // no longer an administrator.
          const demotedTokens = await admit(
            oidc,
            await oidcSignIn({ ...ada, groups: ["atlas-users"] }),
          );
          const [demotedRow, ...moreDemoted] = await person(ada.email);
          assert.equal(moreDemoted.length, 0, ADMISSION);
          assert.equal(demotedRow.id, adaRow.id, ADMISSION);
          assert.equal(
            demotedRow.administrator,
            false,
            `${ADMIN}: a sign-in without the administrator group clears the role`,
          );
          const demoted = await oidc.ssoIdentity.authenticate(demotedTokens);
          assert.equal(
            demoted.objectId,
            adaRow.id,
            `${ADMISSION}: an admission group admits`,
          );
          assert.deepEqual(
            demoted.groupIds,
            [BETTER_AUTH_SSO_MEMBER_GROUP],
            `${ADMIN}: the new session lacks the administrator group`,
          );
          assert.equal(
            await oidcEvidence.check({ actor: demoted, now: clock() }),
            null,
            `${ADMIN}: Atlas's administrator seam no longer names the person`,
          );

          // And back: the administrator group at a later sign-in restores it.
          const restoredTokens = await admit(oidc, await oidcSignIn(ada));
          assert.equal(
            (await person(ada.email))[0].administrator,
            true,
            `${ADMIN}: the administrator group at a later sign-in restores the role`,
          );
          assert.notEqual(
            await oidcEvidence.check({
              actor: await oidc.ssoIdentity.authenticate(restoredTokens),
              now: clock(),
            }),
            null,
            ADMIN,
          );

          // SAML: the assertion's group attribute maps the same way.
          const sam = {
            nameId: "saml-admin-db",
            email: "sam.admin@example.test",
            name: "Sam Admin",
            groups: ["atlas-admins"],
          };
          const samTokens = await admit(saml, await samlSignIn(sam));
          const [samRow, ...moreSam] = await person(sam.email);
          assert.equal(moreSam.length, 0, ADMISSION);
          assert.equal(
            samRow.administrator,
            true,
            `${ADMIN}: the SAML attribute's administrator group is recorded on the member row`,
          );
          const samActor = await saml.ssoIdentity.authenticate(samTokens);
          assert.equal(samActor.objectId, samRow.id, ADMISSION);
          assert.equal(
            (await evidenceOf(saml).check({ actor: samActor, now: clock() }))
              ?.administrator,
            true,
            `${ADMIN}: a SAML administrator is an administrator to Atlas`,
          );

          // A claim naming no mapped group admits nobody and writes nothing.
          await refusedSignIn(`${ADMISSION}: no mapped group`, () =>
            oidcSignIn({
              sub: "oidc-sub-unmapped-db",
              email: "una.unmapped@example.test",
              name: "Una Unmapped",
              groups: ["atlas-admins-not", "Atlas-Users"],
            }),
          );
          assert.deepEqual(
            await person("una.unmapped@example.test"),
            [],
            ADMISSION,
          );
        },
      );

      // Passwords off: another person's password sign-in is refused and
      // recorded nowhere; the owner's is the break-glass, audited.
      const breakGlass = async () =>
        (
          await db.query(
            "SELECT details FROM public.audit WHERE action = 'auth.break-glass.sign-in' ORDER BY created_at",
          )
        ).rows.map((row) => row.details);
      const patId = randomUUID();
      await db.query(
        `INSERT INTO "auth"."user" ("id", "name", "email", "emailVerified", "updatedAt") VALUES ($1, 'Pat Password', 'pat.password@example.test', true, now())`,
        [patId],
      );
      await db.query(
        `INSERT INTO "auth"."account" ("id", "userId", "providerId", "accountId", "password", "updatedAt") VALUES ($1, $2, 'credential', $3, $4, now())`,
        [randomUUID(), patId, patId, await hashPassword("person-password-123")],
      );
      const password = (email, secretValue) =>
        route(oidc, "POST", `${PREFIX}/sign-in/email`, {
          headers: {
            origin: [SSO_ORIGIN],
            "content-type": ["application/json"],
          },
          body: JSON.stringify({ email, password: secretValue }),
        });
      const auditBefore = await breakGlass();
      const pat = await password(
        "pat.password@example.test",
        "person-password-123",
      );
      assert.notEqual(pat.status, 200, pat.body);
      assert.equal(await engineSessions(patId), 0);
      assert.deepEqual(await breakGlass(), auditBefore);
      const ownerId = (
        await db.query('SELECT "id" FROM "auth"."user" WHERE "atlasOwner"')
      ).rows[0].id;
      // The owner's password as this subtest knows it: the DG-398 reset
      // subtest before it changes the owner's password.
      await db.query(
        `UPDATE "auth"."account" SET "password" = $1 WHERE "userId" = $2 AND "providerId" = 'credential'`,
        [await hashPassword(OWNER.password), ownerId],
      );
      const ownerAnswer = await password(OWNER.email, OWNER.password);
      assert.equal(ownerAnswer.status, 200, ownerAnswer.body);
      assert.deepEqual(await breakGlass(), [
        ...auditBefore,
        { method: "password" },
      ]);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM public.audit a JOIN public.subjects s ON s.id = a.actor_id WHERE a.action = 'auth.break-glass.sign-in' AND s.object_id = $1",
            [ownerId],
          )
        ).rows[0].n,
        auditBefore.length + 1,
      );
    },
  );

  // DG-399 D1: a completed setup's stored enterprise single sign-on is
  // read from PostgreSQL at start (the secret sealed in its row), runs as
  // better-auth, and each environment key wins over the stored key of the
  // same name only; a protocol the stored keys do not match stops the
  // start. In one transaction, rolled back: the suite's setup stays open.
  await t.test(
    "stored single sign-on applies; an environment key wins",
    async () => {
      const keyring = `k1:${randomBytes(32).toString("base64url")}`;
      const secret = "stored~sso.secret";
      const seal = createDeploymentSettingSeal(parseCursorKeyring(keyring));
      const env = {
        ATLAS_DATABASE_URL: suUrl,
        ATLAS_CURSOR_KEYS: keyring,
        ATLAS_AUTH_SECRET: "s".repeat(40),
        ATLAS_PUBLIC_ORIGIN: ORIGIN,
      };
      const connect = async () => ({
        query: (sql, values) => db.query(sql, values),
        close: async () => {},
      });
      await db.query("BEGIN");
      try {
        // The suite's setup was never opened: no state row to complete.
        assert.equal(
          (await db.query("SELECT count(*)::int AS n FROM public.setup_state"))
            .rows[0].n,
          0,
        );
        await db.query(
          "INSERT INTO public.setup_state(singleton, completed_at) VALUES (true, now())",
        );
        const rows = [
          ["sign-in.provider", "enterprise-sso", false],
          ["sso.protocol", "oidc", false],
          ["sso.issuer", "https://login.example.org", false],
          ["sso.client-id", "atlas-client", false],
          [
            "sso.client-secret",
            seal.seal({ key: "sso.client-secret", value: secret }),
            true,
          ],
          ["sso.admission-groups", "atlas-users", false],
          ["sso.admin-groups", "atlas-admins", false],
        ];
        for (const [key, value, sealed] of rows)
          await db.query(
            "INSERT INTO public.deployment_settings(key, value, sealed) VALUES ($1, $2, $3)",
            [key, value, sealed],
          );
        assert.ok(
          !(
            await db.query(
              "SELECT value FROM public.deployment_settings WHERE key = 'sso.client-secret'",
            )
          ).rows[0].value.includes(secret),
        );
        // The start reads as the runtime role, through its grants only.
        await db.query(`SET LOCAL ROLE ${role}`);

        const config = await configWithStoredSetup(env, {
          connect,
          retryFor: 0,
        });
        assert.equal(config.services.identityProvider, "better-auth");
        assert.deepEqual(config.services.identity.sso, {
          issuer: "https://login.example.org",
          clientId: "atlas-client",
          clientSecret: secret,
          admissionGroups: ["atlas-users"],
          administratorGroups: ["atlas-admins"],
        });

        const won = await configWithStoredSetup(
          { ...env, ATLAS_AUTH_SSO_ISSUER: "https://idp.example.org" },
          { connect, retryFor: 0 },
        );
        assert.equal(
          won.services.identity.sso.issuer,
          "https://idp.example.org",
        );
        assert.equal(won.services.identity.sso.clientSecret, secret);

        await assert.rejects(
          configWithStoredSetup(
            { ...env, ATLAS_AUTH_SSO_PROTOCOL: "saml" },
            { connect, retryFor: 0 },
          ),
          (error) => {
            assert.ok(error instanceof ManagedConfigError, String(error));
            assert.equal(error.reason, "setup-stored-conflict");
            assert.match(error.message, /ATLAS_AUTH_SSO_ISSUER/);
            assert.ok(!error.message.includes(secret));
            return true;
          },
        );
      } finally {
        await db.query("ROLLBACK");
      }
    },
  );

  // DG-509: the setup wizard's email-and-password choice, stored off, is
  // read from PostgreSQL at start (configWithStoredSetup, as the runtime
  // role, exactly as startManagedServer reads it) and reaches the engine:
  // without single sign-on only the owner's password sign-in starts an
  // engine session, recorded as break-glass by the existing gate; anyone
  // else's is refused and recorded nowhere. The environment still wins.
  // Last subtest: a completed setup is permanent (guard_setup_state).
  await t.test(
    "DG-509: email and password stored off by setup: the start reads it as the runtime role, then only the owner signs in with a password, audited",
    async () => {
      const keyring = `k1:${Buffer.alloc(32, 9).toString("base64url")}`;
      const seal = createDeploymentSettingSeal(parseCursorKeyring(keyring));
      const setting = (key, value, sealed = false) =>
        db.query(
          "INSERT INTO public.deployment_settings (key, value, sealed) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, sealed = EXCLUDED.sealed",
          [key, sealed ? seal.seal({ key, value }) : value, sealed],
        );
      await setting("sign-in.provider", "better-auth");
      await setting("google.client-id", "atlas-google-db");
      await setting("google.client-secret", "google-db-secret", true);
      await setting("personal.email-password", "false");
      await db.query(
        "INSERT INTO public.setup_state (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING",
      );
      await db.query(
        "UPDATE public.setup_state SET completed_at = now() WHERE singleton",
      );
      const input = betterAuthInput();
      const env = {
        ATLAS_DATABASE_URL: runtimeUrl,
        ATLAS_DATABASE_TLS: "disable",
        ATLAS_CURSOR_KEYS: keyring,
        ATLAS_AUTH_SECRET: input.secret,
        ATLAS_PUBLIC_ORIGIN: input.origin,
        ATLAS_SESSION_ABSOLUTE_MS: String(input.absoluteSessionMs),
        ATLAS_SESSION_IDLE_MS: String(input.idleSessionMs),
        ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS: String(input.evidenceMaxAgeMs),
        ATLAS_LOGIN_ATTEMPT_TTL_MS: String(input.attemptTtlMs),
      };
      const started = await configWithStoredSetup(env, { retryFor: 0 });
      assert.equal(started.services.identityProvider, "better-auth");
      assert.equal(
        started.services.identity.emailPassword,
        false,
        "the stored choice is applied at start",
      );
      // The environment wins over the stored choice.
      assert.equal(
        (
          await configWithStoredSetup(
            { ...env, ATLAS_AUTH_EMAIL_PASSWORD: "true" },
            { retryFor: 0 },
          )
        ).services.identity.emailPassword,
        true,
      );
      // As composition validates it and builds the engine.
      const offConfig = validateBetterAuthIdentityConfig(
        started.services.identity,
      );
      assert.equal(offConfig.emailPassword, false);
      assert.equal(offConfig.tenantId, config.tenantId);
      const offEngine = createBetterAuthEngine({
        config: offConfig,
        database: { connectionString: runtimeUrl, ssl: false },
        breakGlass: createBreakGlassAudit({
          store,
          tenantId: offConfig.tenantId,
        }),
      });
      cleanups.push(() => offEngine.close());
      const offIdentity = createBetterAuthIdentity({
        config: offConfig,
        store,
        clock,
        readinessCacheMs: 0,
        engine: offEngine,
      });
      const route = (method, path, options = {}) => {
        clients += 1;
        return callRoute(offIdentity, method, path, {
          address: `203.0.113.${clients % 250}`,
          ...options,
        });
      };
      const methods = await route("GET", "/api/identity/better-auth/methods");
      assert.equal(methods.status, 200, methods.body);
      assert.equal(JSON.parse(methods.body).password, false);

      const breakGlass = async () =>
        (
          await db.query(
            "SELECT details FROM public.audit WHERE action = 'auth.break-glass.sign-in' ORDER BY created_at",
          )
        ).rows.map((row) => row.details);
      const raeId = randomUUID();
      await db.query(
        `INSERT INTO "auth"."user" ("id", "name", "email", "emailVerified", "updatedAt") VALUES ($1, 'Rae Password', 'rae.password@example.test', true, now())`,
        [raeId],
      );
      await db.query(
        `INSERT INTO "auth"."account" ("id", "userId", "providerId", "accountId", "password", "updatedAt") VALUES ($1, $2, 'credential', $3, $4, now())`,
        [randomUUID(), raeId, raeId, await hashPassword("person-password-123")],
      );
      const password = (email, secretValue) =>
        route("POST", "/api/identity/better-auth/sign-in/email", {
          headers: {
            origin: [ORIGIN],
            "content-type": ["application/json"],
          },
          body: JSON.stringify({ email, password: secretValue }),
        });
      const auditBefore = await breakGlass();
      const rae = await password(
        "rae.password@example.test",
        "person-password-123",
      );
      assert.notEqual(rae.status, 200, rae.body);
      assert.equal(await engineSessions(raeId), 0);
      assert.deepEqual(await breakGlass(), auditBefore);
      const ownerId = (
        await db.query('SELECT "id" FROM "auth"."user" WHERE "atlasOwner"')
      ).rows[0].id;
      await db.query(
        `UPDATE "auth"."account" SET "password" = $1 WHERE "userId" = $2 AND "providerId" = 'credential'`,
        [await hashPassword(OWNER.password), ownerId],
      );
      const ownerAnswer = await password(OWNER.email, OWNER.password);
      assert.equal(ownerAnswer.status, 200, ownerAnswer.body);
      assert.deepEqual(await breakGlass(), [
        ...auditBefore,
        { method: "password" },
      ]);
      // The query docs/managed-identity.md gives for "check who still signs
      // in with a password before turning it off" (owner 2026-12-01), run
      // exactly as written there: it names Rae and never the owner.
      const identityDoc = await readFile(
        new URL("../../docs/managed-identity.md", import.meta.url),
        "utf8",
      );
      const documented = /`(SELECT u\.email FROM auth\."account"[^`]*)`/.exec(
        identityDoc,
      )?.[1];
      assert.ok(documented, "the docs give the password-users query");
      const passwordUsers = (await db.query(documented)).rows.map(
        (row) => row.email,
      );
      assert.ok(passwordUsers.includes("rae.password@example.test"));
      assert.ok(!passwordUsers.includes(OWNER.email));
    },
  );
});

// The real store rolls a refused wizard step back and words whatever its
// callback threw as an outage; each refusal must still answer as itself. A
// database of its own: setup is open only while nobody exists.
test("setup on PostgreSQL: a wrong value answers 422 and a conflict 409, each with its sentence, and nothing is stored", async (t) => {
  const database = `atlas_setup_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  const su = new pg.Client({ connectionString });
  const db = new pg.Client({ connectionString: url.href });
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse())
      await Promise.resolve()
        .then(cleanup)
        .catch(() => {});
    await db.end().catch(() => {});
    try {
      await su.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    } finally {
      await su.end();
    }
  });
  await su.connect();
  await su.query(`CREATE DATABASE ${database}`);
  await db.connect();
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  cleanups.push(() => store.close());
  const logs = [];
  const setup = createSetupService({
    store,
    setup: {
      publicOrigin: ORIGIN,
      environment: {
        ATLAS_IDENTITY_PROVIDER: "better-auth",
        ATLAS_AUTH_GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com",
        ATLAS_AUTH_EMAIL_PASSWORD: "false",
      },
      secrets: { ATLAS_AUTH_GOOGLE_CLIENT_SECRET: "google-secret" },
    },
    logger: (entry) => logs.push(entry),
  });
  assert.deepEqual(await setup.issueToken(), { issued: true });
  const server = http.createServer((req, res) => {
    const requestId = initializeResponse(req, res);
    void setupRoute({
      req,
      res,
      path: new URL(req.url, "http://x").pathname,
      requestId,
      dependencies: { setup },
      logger: (entry) => logs.push(entry),
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  let session = null;
  const send = async (method, path, body) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${path}`,
      {
        method,
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          ...(session ? { cookie: `${SETUP_COOKIE}=${session}` } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    const text = await response.text();
    return {
      status: response.status,
      cookie: response.headers.get("set-cookie"),
      body: text ? JSON.parse(text) : null,
    };
  };
  const exchanged = await send("POST", "/api/setup/token", {
    token: logs.find((entry) => entry.event === "setup-token").token,
  });
  assert.equal(exchanged.status, 204);
  session = exchanged.cookie.split(";")[0].slice(SETUP_COOKIE.length + 1);
  const settings = async () =>
    (
      await db.query(
        "SELECT key, value FROM public.deployment_settings ORDER BY key",
      )
    ).rows;

  // Who may sign in has no environment key, so it is stored.
  await db.query(
    "INSERT INTO public.deployment_settings (key, value, sealed) VALUES ('sign-in.admission', 'invitation', false)",
  );
  const before = await settings();

  const wrong = await send("PUT", "/api/setup/organization", {
    name: "Example Org",
    shortName: "x".repeat(25),
  });
  assert.equal(wrong.status, 422);
  assert.equal(wrong.body.code, "validation-failed");
  assert.equal(wrong.body.error, "The short name has at most 24 characters.");
  assert.deepEqual(await settings(), before);

  const saved = await send("PUT", "/api/setup/organization", {
    name: "Example Org",
    shortName: "EX",
  });
  assert.equal(saved.status, 200);
  const stored = await settings();

  // A refusal after a write: without keys the secret entry is refused once
  // the plain one before it is written, and the rollback takes that one too.
  await assert.rejects(
    setup.saveSettings(session, [
      { key: "mail.smtp.username", value: "mailer" },
      { key: "mail.smtp.password", value: "pw-123", secret: true },
    ]),
    SetupValidationError,
  );
  assert.deepEqual(await settings(), stored);

  // Email and password is off, so no administrator is named by them.
  const conflict = await send("POST", "/api/setup/complete", {
    administrator: {
      email: "ada@example.test",
      password: "correct horse battery staple",
    },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "administrator-not-offered");
  assert.equal(
    conflict.body.error,
    "The first administrator is named by email and password only when people sign in with Atlas's own sign-in and email and password is on, or with single sign-on.",
  );
  assert.deepEqual(await settings(), stored);
  const { rows } = await db.query(
    `SELECT (SELECT count(*)::int FROM "auth"."user") AS users,
            (SELECT count(*)::int FROM public.subjects) AS subjects,
            (SELECT completed_at FROM public.setup_state) AS completed`,
  );
  assert.deepEqual(rows[0], { users: 0, subjects: 0, completed: null });
});

test("sign-in settings on PostgreSQL: a refused save answers 409 or 422 with its sentence and changes nothing", async (t) => {
  const database = `atlas_signin_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  const su = new pg.Client({ connectionString });
  const db = new pg.Client({ connectionString: url.href });
  let store = null;
  t.after(async () => {
    await store?.close().catch(() => {});
    await db.end().catch(() => {});
    try {
      await su.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    } finally {
      await su.end();
    }
  });
  await su.connect();
  await su.query(`CREATE DATABASE ${database}`);
  await db.connect();
  await migrateManaged({ connectionString: url.href, ssl: false });
  store = createPostgresStore({ connectionString: url.href, ssl: false });

  const tenantId = randomUUID();
  const actor = {
    id: randomUUID(),
    tenantId,
    objectId: randomUUID(),
    eligible: true,
    complete: true,
    identityVersion: "1",
    sessionVersion: "1",
    groupIds: [],
    verifiedAt: Date.now() - 1000,
    expiresAt: Date.now() + 3_600_000,
  };
  await db.query(
    "INSERT INTO public.subjects (id, tenant_id, object_id, display_name) VALUES ($1, $2, $3, 'Ada')",
    [actor.id, tenantId, actor.objectId],
  );
  // The database takes an administrator only by a grant with its audit row.
  await store.transaction(
    async (tx) => {
      const locked = await tx.administration.lock({ tenantId, id: actor.id });
      const change = await tx.administration.grant({
        tenantId,
        id: actor.id,
        expectedVersion: locked.adminVersion,
        grantedBy: actor.id,
        via: "operator",
      });
      await tx.audit.append({
        actorId: actor.id,
        action: "administrator.grant",
        resourceId: actor.id,
        resourceVersion: change.version,
        requestId: randomUUID(),
        details: { grantId: change.grantId, authority: "fixture" },
      });
    },
    { policyMutation: true },
  );
  const keys = parseCursorKeyring(
    `k1:${Buffer.alloc(32, 7).toString("base64url")}`,
  );
  const seal = createDeploymentSettingSeal(keys);
  const key = "sso.client-secret";
  for (const [name, value, sealed] of [
    ["sign-in.provider", "enterprise-sso", false],
    ["sso.protocol", "oidc", false],
    ["sso.issuer", "https://idp.example.test", false],
    ["sso.client-id", "atlas-client", false],
    [key, seal.seal({ key, value: "stored-client-secret" }), true],
    ["sso.admission-groups", "atlas-users", false],
    ["sso.groups-claim", "groups", false],
  ])
    await db.query(
      "INSERT INTO public.deployment_settings (key, value, sealed) VALUES ($1, $2, $3)",
      [name, value, sealed],
    );
  const services = createSignInSettingsServices({
    store,
    tenantId,
    setup: { publicOrigin: ORIGIN, environment: {}, secrets: {} },
    keys,
    context: {
      store,
      settings: { tenantId },
      clock: Date.now,
      authenticate: async () => ({
        now: Date.now(),
        readBudget: { metadataBytes: 1_000_000 },
      }),
    },
  });
  const rows = async () =>
    (await db.query("SELECT * FROM public.deployment_settings ORDER BY key"))
      .rows;
  const audits = async () =>
    (await db.query("SELECT count(*)::int AS n FROM public.audit")).rows[0].n;
  const before = await rows();
  const auditsBefore = await audits();
  const refused = async (sso) => {
    const error = await services
      .save({ actor, input: { sso }, requestId: randomUUID() })
      .then(
        () => assert.fail("the save was not refused"),
        (thrown) => thrown,
      );
    const { status, code, message } = adminError(error);
    assert.deepEqual(await rows(), before);
    assert.equal(await audits(), auditsBefore);
    return { status, code, message };
  };

  // Setup never completed, so what is stored never applies.
  const unstored = await refused({ admissionGroups: "everyone" });
  assert.equal(unstored.status, 409);
  assert.equal(unstored.code, "settings-not-stored");

  await db.query(
    "INSERT INTO public.setup_state (completed_at) VALUES (now()) ON CONFLICT (singleton) DO UPDATE SET completed_at = now()",
  );
  assert.deepEqual(await refused({ clientSecret: "rotated-client-secret" }), {
    status: 422,
    code: "validation-failed",
    message: "Test sign-in with these settings before saving them.",
  });
});
