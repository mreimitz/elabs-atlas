-- Hosted catalog (DG-108). Additive: four new tables; checksums 001-011 and
-- every existing row are unchanged. The release catalog fills an empty
-- tenant once (server/managed/hosted-catalog-seed.mjs); from then on
-- administrators edit it and a release never changes it.
--
-- hosted_catalog_versions: one row per tenant, which doubles as the "this
-- tenant has a catalog" marker the seed claims with ON CONFLICT DO NOTHING.
-- Every committed catalog change bumps `version` by one; writers lock the
-- row (FOR UPDATE), so changes of one tenant are serialized.
CREATE TABLE public.hosted_catalog_versions (
  tenant_id uuid PRIMARY KEY,
  version bigint NOT NULL CONSTRAINT hosted_catalog_versions_version CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- hosted_catalog_sources: the current YAML source texts, as local mode keeps
-- them in files: catalog/<vendor>.yaml (role vendor), catalog/parts/<vendor>.yaml
-- (role parts) and catalog/.folders.yaml (role hierarchy, no vendor).
-- `revision` is the SHA-256 hex of the exact text; a writer quotes the
-- revision it read and loses (conflict) when another change got in first.
CREATE TABLE public.hosted_catalog_sources (
  tenant_id uuid NOT NULL,
  role text NOT NULL CONSTRAINT hosted_catalog_sources_role CHECK (role IN ('vendor', 'parts', 'hierarchy')),
  -- '' for the hierarchy, a catalog slug otherwise (a key part, so never null).
  vendor text NOT NULL CONSTRAINT hosted_catalog_sources_vendor CHECK ((role = 'hierarchy' AND vendor = '') OR (role <> 'hierarchy' AND vendor ~ '^[a-z0-9][a-z0-9-]{0,63}$')),
  source_text text NOT NULL CONSTRAINT hosted_catalog_sources_size CHECK (octet_length(source_text) <= 4000000),
  revision text NOT NULL CONSTRAINT hosted_catalog_sources_revision CHECK (revision ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Null for rows the seed wrote.
  updated_by uuid REFERENCES public.subjects(id),
  PRIMARY KEY (tenant_id, role, vendor)
);
-- hosted_catalog_images: uploaded images (the icon pack `custom`), add-only
-- like local mode's catalog/images: a name is never overwritten or deleted.
CREATE TABLE public.hosted_catalog_images (
  tenant_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT hosted_catalog_images_name CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  media_type text NOT NULL CONSTRAINT hosted_catalog_images_media_type CHECK (media_type IN ('image/svg+xml', 'image/png')),
  image_bytes bytea NOT NULL CONSTRAINT hosted_catalog_images_size CHECK (octet_length(image_bytes) BETWEEN 1 AND 524288),
  revision text NOT NULL CONSTRAINT hosted_catalog_images_revision CHECK (revision ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid REFERENCES public.subjects(id),
  PRIMARY KEY (tenant_id, name)
);
-- hosted_catalog_history: append-only record of every change: who, when,
-- what, and the revision before and after. `version` is the catalog version
-- the change produced. The seed has no person (actor null, action 'seed').
-- old_text / new_text keep the source text before and after a 'write', so a
-- change can be seen and undone: old_text is null for a create (no text
-- before), new_text null for a delete. Seed and image rows carry no text (the
-- release catalog and the image table already hold it).
CREATE TABLE public.hosted_catalog_history (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  version bigint NOT NULL CONSTRAINT hosted_catalog_history_version CHECK (version > 0),
  action text NOT NULL CONSTRAINT hosted_catalog_history_action CHECK (action IN ('seed', 'write', 'image')),
  role text NOT NULL CONSTRAINT hosted_catalog_history_role CHECK (role IN ('vendor', 'parts', 'hierarchy', 'image')),
  -- The vendor, the image name, or '' for the hierarchy.
  vendor text NOT NULL,
  old_revision text CONSTRAINT hosted_catalog_history_old CHECK (old_revision ~ '^[a-f0-9]{64}$'),
  new_revision text NOT NULL CONSTRAINT hosted_catalog_history_new CHECK (new_revision ~ '^[a-f0-9]{64}$'),
  old_text text CONSTRAINT hosted_catalog_history_old_size CHECK (octet_length(old_text) <= 4000000),
  new_text text CONSTRAINT hosted_catalog_history_new_size CHECK (octet_length(new_text) <= 4000000),
  actor_id uuid REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hosted_catalog_history_actor CHECK ((action = 'seed') = (actor_id IS NULL))
);
CREATE INDEX hosted_catalog_history_recent ON public.hosted_catalog_history(tenant_id, version, created_at, id);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.hosted_catalog_history FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.hosted_catalog_history FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.hosted_catalog_images FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.hosted_catalog_images FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.hosted_catalog_versions FROM PUBLIC;
REVOKE ALL ON public.hosted_catalog_sources FROM PUBLIC;
REVOKE ALL ON public.hosted_catalog_images FROM PUBLIC;
REVOKE ALL ON public.hosted_catalog_history FROM PUBLIC;
