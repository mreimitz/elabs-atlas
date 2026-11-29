-- DG-396 (contract D2, the subject key): a person's subject row says which
-- identity provider it came from and may hold that provider's own
-- identifier. Add-only: checksums 001-102 and every existing row are
-- unchanged, no grant table changes, and the key every grant, invitation,
-- API key and held directory token hangs off stays (tenant_id, object_id).
--
-- identity_provider: the adapter kind that first recorded the person, of the
-- D2 provider-name shape (a lowercase letter, then up to 31 lowercase
-- letters, digits or hyphens). Existing rows read 'entra', which is where
-- every one of them came from before this migration.
-- external_subject: the provider's own identifier for the person when it is
-- not the object ID (1 to 255 characters, never an email address); NULL
-- when the provider's subject is the object ID itself (Entra, the
-- development sign-in), so existing rows need no value.
--
-- subjects_provider_subject: within a tenant, one provider subject belongs
-- to one person. A provider whose subject is the object ID is keyed by the
-- object ID, so a second person claiming the same provider subject is
-- refused whichever of the two forms either row uses.
ALTER TABLE public.subjects
  ADD COLUMN identity_provider text NOT NULL DEFAULT 'entra'
    CONSTRAINT subjects_identity_provider_shape
    CHECK (identity_provider ~ '^[a-z][a-z0-9-]{0,31}$'),
  ADD COLUMN external_subject text
    CONSTRAINT subjects_external_subject_length
    CHECK (external_subject IS NULL OR length(external_subject) BETWEEN 1 AND 255);
CREATE UNIQUE INDEX subjects_provider_subject
  ON public.subjects (tenant_id, identity_provider, COALESCE(external_subject, object_id::text));
