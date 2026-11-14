-- Document image uploads (DG-139 step 5). Two append-only tables, no change to
-- any existing one, so migrations 001-027 keep their checksums.
--
-- asset_bytes holds the exact bytes of one validated image, keyed by the
-- asset_objects row it belongs to (object_key, computed by the server, never
-- from a file name). It is written in the transaction that inserts that row;
-- the trigger refuses bytes whose length or SHA-256 differ from the row's.
-- Immutable: never updated or deleted.
--
-- asset_uploads records, per staged image, the document it was uploaded for,
-- the person who uploaded it, the head revision they uploaded against and
-- when the staging ends (24 hours after the upload). A save of that document
-- by that person before expires_at links the image to the new revision
-- (revision_assets); everything else about reading an image goes through the
-- revisions that link it. Immutable as well: no cleanup removes unlinked
-- uploads yet (docs/managed-data-handling.md).
CREATE TABLE public.asset_bytes (
  object_key text PRIMARY KEY REFERENCES public.asset_objects(object_key),
  bytes bytea NOT NULL CHECK (octet_length(bytes) > 0 AND octet_length(bytes) <= 16777216)
);
CREATE FUNCTION public.check_asset_bytes() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM asset_objects a WHERE a.object_key=NEW.object_key AND a.byte_length=octet_length(NEW.bytes) AND a.content_hash='sha256:'||encode(sha256(NEW.bytes),'hex')) THEN RAISE EXCEPTION 'asset bytes mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER exact_asset_bytes BEFORE INSERT ON public.asset_bytes FOR EACH ROW EXECUTE FUNCTION public.check_asset_bytes();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.asset_bytes FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TABLE public.asset_uploads (
  asset_id uuid PRIMARY KEY REFERENCES public.asset_objects(id),
  document_id uuid NOT NULL REFERENCES public.documents(id),
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  expected_revision_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (document_id, expected_revision_id) REFERENCES public.revisions(document_id, id),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours')
);
CREATE INDEX asset_uploads_document_subject ON public.asset_uploads(document_id, subject_id, expires_at);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.asset_uploads FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.asset_bytes FROM PUBLIC;
REVOKE ALL ON public.asset_uploads FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_asset_bytes() FROM PUBLIC;
