-- Share a single asset (DG-301, slice E of the 2026-11-01 free folder
-- structure plan). An asset's own grants, beside its folder's: the same
-- principals as folder_grants (a person, a group, Everyone signed in) and the
-- same three roles under their asset names (reader, contributor, co-owner).
-- An asset grant only adds access, never takes any away: the policy reads the
-- union of the folder's access and the asset's own grants
-- (server/managed/policy.mjs `documentAccess`).
--
-- Grants travel with the asset: a row names the document, never its folder,
-- so moving the document keeps them. Only shared documents outside the Public
-- area (which holds the Catalog) take them; the services refuse every other
-- asset, and the policy ignores a row on one should it exist.
--
-- `asset_access` holds the version of an asset's grant set, the If-Match
-- of PUT /api/v1/documents/{documentId}/access, so a sharing change never
-- moves the document's own version (an editor's save is never refused
-- because someone shared the document).
--
-- Additive: no existing table changes, so migrations 001-064 keep their
-- checksums and no lock on content tables is needed.
CREATE TABLE public.asset_grants (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES public.documents(id),
  tenant_id uuid NOT NULL,
  principal_type text NOT NULL CHECK (principal_type IN ('user','group','everyone-signed-in')),
  object_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('reader','contributor','co-owner')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (document_id, tenant_id, principal_type, object_id),
  CONSTRAINT asset_grants_everyone_signed_in
    CHECK (principal_type <> 'everyone-signed-in' OR (object_id = tenant_id AND role = 'reader'))
);
CREATE INDEX asset_grants_principal ON public.asset_grants(tenant_id, principal_type, object_id, document_id);

CREATE TABLE public.asset_access (
  document_id uuid PRIMARY KEY REFERENCES public.documents(id),
  tenant_id uuid NOT NULL,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- DG-300 placements of a single shared asset: `basis` holds asset_grants ids.
COMMENT ON COLUMN public.shared_placements.basis IS 'Grant row ids that gave access when placed: folder_grants ids for item_kind folder, asset_grants ids for item_kind document (DG-301).';

REVOKE ALL ON public.asset_grants FROM PUBLIC;
REVOKE ALL ON public.asset_access FROM PUBLIC;
