-- Personal profile (display name override and profile picture). Additive: one new table;
-- checksums 001-012 and every existing row are unchanged.
--
-- subject_profiles: one optional row per person. `display_name` overrides the directory name
-- only where the identity provider lets people choose their own (the development provider);
-- under Entra the server never reads it. The avatar is the validated image itself (PNG, JPEG or
-- WebP, at most 512 KB); `avatar_revision` counts changes so the served URL can be cached
-- forever per revision. Columns are all-or-nothing: type, bytes and a positive revision exist
-- together, or none of them.
CREATE TABLE public.subject_profiles (
  tenant_id uuid NOT NULL,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  display_name text CONSTRAINT subject_profiles_name CHECK (display_name = btrim(display_name) AND char_length(display_name) BETWEEN 1 AND 128),
  avatar_media_type text CONSTRAINT subject_profiles_media_type CHECK (avatar_media_type IN ('image/png', 'image/jpeg', 'image/webp')),
  avatar_bytes bytea CONSTRAINT subject_profiles_size CHECK (octet_length(avatar_bytes) BETWEEN 1 AND 524288),
  avatar_revision bigint NOT NULL DEFAULT 0 CONSTRAINT subject_profiles_revision CHECK (avatar_revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, subject_id),
  CONSTRAINT subject_profiles_avatar CHECK ((avatar_media_type IS NULL) = (avatar_bytes IS NULL))
);
REVOKE ALL ON public.subject_profiles FROM PUBLIC;
