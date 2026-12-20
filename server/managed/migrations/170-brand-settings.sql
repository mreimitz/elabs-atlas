-- rollback: add-only
-- DG-610 (brand mode per asset, slice A): the workspace's two brand settings.
-- An asset is on brand unless its front matter says `brand: off`; that mode
-- is part of the exact YAML, so it needs no column. What a workspace allows
-- in Public is a workspace setting, and only an administrator changes it
-- (`PUT /api/v1/admin/brand-settings`, audited `admin.brand-settings.update`):
--
-- - off_brand_public: an off-brand asset may go to Public. Off refuses the
--   submission and the approval with rule `off-brand-public`.
-- - folder_systems_public: a design system started in a folder may be used in
--   Public: starting one in a Public folder, and an asset drawn with one
--   going to Public. Off refuses with rule `folder-design-system-public`.
--
-- One row per tenant, written on the first save; no row reads as both off,
-- the default (owner decision 2026-12-19). `version` is the If-Match version
-- the ETag is derived from, as feedback_settings' (migration 066).
--
-- Rollback: additive. Older code never reads the table; deploy the previous
-- release and nothing else. Public then follows the older rules again
-- (off-brand assets unchecked, folder systems refused in Public).
CREATE TABLE public.brand_settings (
  tenant_id uuid PRIMARY KEY,
  off_brand_public boolean NOT NULL DEFAULT false,
  folder_systems_public boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid REFERENCES public.subjects(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON public.brand_settings FROM PUBLIC;
