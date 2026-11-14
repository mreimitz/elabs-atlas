-- Document export records (DG-141 step 1). Additive: migrations 001-028 keep
-- their checksums, and the shape of a materialization row of public.exports
-- (schema 1: an expiring export of one revision, no code path writes it yet)
-- is unchanged.
--
-- A record row says that one person exported one document as a branded PDF or
-- as flattened Markdown: the format, the audience the document's front matter
-- names, the customer its front matter names (if any), which view
-- they exported (a revision of the document, or one of its publications), when,
-- and which parts the export rendered (public.export_parts). Downloads stay
-- ungoverned: the record is audit evidence, not a control, and only operators
-- read it (there is no read API). A customer record lists every part the
-- resolution gave the person, the same set as an internal record; the parts
-- the customer rule left out of the file are recomputable from the immutable
-- revisions the record names.
--
-- For a record, document_id and revision_id are the exact revision whose text
-- was exported (the schema 1 foreign key to revisions is kept). A publication
-- record also carries the publication and the document it publishes
-- (publication_document_id); the publication's own source columns must match
-- exactly. A record has no expiry and no asset, and it is immutable; a
-- materialization row keeps its schema 1 shape (expires_at required, every
-- record column NULL) and its schema 1 mutability, except that an UPDATE
-- never makes it a record and never changes its creation_xid
-- (check_export_row_update): a record is written only by an INSERT.
-- creation_xid is the transaction that wrote the row: a record must be
-- written by it (no forged value), and its parts only in that same
-- transaction, closed for good when it commits (seal_export_part,
-- export_part_seals).
ALTER TABLE public.exports
  ALTER COLUMN expires_at DROP NOT NULL,
  ADD COLUMN format text CHECK (format IN ('pdf', 'markdown')),
  ADD COLUMN audience text CHECK (audience IN ('internal', 'customer')),
  ADD COLUMN source_kind text CHECK (source_kind IN ('revision', 'publication')),
  ADD COLUMN parts_view text CHECK (parts_view IN ('live', 'pinned', 'approved')),
  ADD COLUMN publication_id uuid,
  ADD COLUMN publication_document_id uuid,
  ADD COLUMN customer text CHECK (customer IS NULL OR (char_length(customer) BETWEEN 1 AND 256 AND customer !~ '[[:cntrl:]]' AND customer = btrim(customer))),
  ADD COLUMN created_at timestamptz,
  ADD COLUMN creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  ADD CONSTRAINT export_record_shape CHECK (
    (format IS NULL AND audience IS NULL AND source_kind IS NULL AND parts_view IS NULL
      AND publication_id IS NULL AND publication_document_id IS NULL AND customer IS NULL
      AND created_at IS NULL AND expires_at IS NOT NULL)
    OR (format IS NOT NULL AND audience IS NOT NULL AND source_kind IS NOT NULL
      AND parts_view IS NOT NULL AND created_at IS NOT NULL AND expires_at IS NULL AND asset_id IS NULL
      AND ((source_kind = 'revision' AND parts_view IN ('live', 'pinned')
            AND publication_id IS NULL AND publication_document_id IS NULL)
        OR (source_kind = 'publication' AND parts_view IN ('live', 'approved')
            AND publication_id IS NOT NULL AND publication_document_id IS NOT NULL)))
  ),
  ADD CONSTRAINT export_record_publication FOREIGN KEY (publication_id, publication_document_id, document_id, revision_id)
    REFERENCES public.publications(id, document_id, revision_document_id, revision_id);
CREATE INDEX exports_record_document ON public.exports(document_id, created_at) WHERE format IS NOT NULL;
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.exports
  FOR EACH ROW WHEN (OLD.format IS NOT NULL) EXECUTE FUNCTION public.forbid_immutable_change();
CREATE FUNCTION public.check_export_record_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.creation_xid <> pg_current_xact_id() THEN RAISE EXCEPTION 'export record requires its creation transaction' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_creation BEFORE INSERT ON public.exports
  FOR EACH ROW WHEN (NEW.format IS NOT NULL) EXECUTE FUNCTION public.check_export_record_insert();
-- A materialization row stays one: setting its format would make a record
-- that neither record_creation (INSERT only) nor immutable_record (a record
-- already) checks. Its other schema 1 columns stay mutable.
CREATE FUNCTION public.check_export_row_update() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.format IS NOT NULL THEN RAISE EXCEPTION 'export record is written only by insert' USING ERRCODE='23514'; END IF;
  IF NEW.creation_xid IS DISTINCT FROM OLD.creation_xid THEN RAISE EXCEPTION 'export creation_xid is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER materialization_update BEFORE UPDATE ON public.exports
  FOR EACH ROW WHEN (OLD.format IS NULL) EXECUTE FUNCTION public.check_export_row_update();
-- Row triggers do not fire for TRUNCATE (as backup_runs, 011).
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.exports
  FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();

-- The parts one export rendered, in the canonical order of the document's
-- reference resolution (pre-order: an include, then the parts it includes).
-- A part the exporter could read keeps the document, revision and publication
-- it rendered (publication_id is NULL for a draft); a restricted, cyclic,
-- too-deep or over-budget part keeps only its status, never an id. No foreign
-- key reaches the mutable documents row; revisions and publications are
-- immutable. Parts are sealed to the record's creation transaction: no later
-- transaction adds a part to a record (as seal_revision_child, 001/002).
--
-- document_id is the part's own document (the resolution's target), never
-- the exported one. A published or withdrawn part names exactly its
-- publication's document and revision (export_part_publication, through
-- UNIQUE(id, document_id, revision_id) of 001): the revision may belong to
-- another document (a publication of a private copy's revision), so the
-- revision is tied through the publication, not through document_id. A draft
-- part's revision is one of the part document's own revisions
-- (export_part_draft_revision, over the generated draft_document_id, which is
-- NULL for every other status, so MATCH SIMPLE skips them).
-- Not expressible as a constraint, and checked only by the server, which
-- compares the parts with its own resolution of the document made for the
-- request (export-records.mjs): that a draft part's revision was the part's
-- head or the revision its pin names when the export ran, that a
-- publication was the part's current one or, for a withdrawn part, the one
-- its sealed pin names (both are state of the mutable documents row and of
-- the exported revision's pins, which no key may reach), and that the names,
-- order, depths and statuses are the resolution's. A restricted, cyclic,
-- too-deep or over-budget part carries no id by design, so nothing ties it
-- to a row.
CREATE TABLE public.export_parts (
  export_id uuid NOT NULL REFERENCES public.exports(id),
  ordinal integer NOT NULL CHECK (ordinal >= 0 AND ordinal < 2000),
  depth smallint NOT NULL CHECK (depth >= 0 AND depth <= 15),
  name text NOT NULL CHECK (name IN ('diagram', 'story', 'element', 'catalog', 'include')),
  status text NOT NULL CHECK (status IN ('published', 'draft', 'withdrawn', 'restricted', 'cycle', 'too-deep', 'over-budget')),
  document_id uuid,
  revision_id uuid REFERENCES public.revisions(id),
  publication_id uuid,
  draft_document_id uuid GENERATED ALWAYS AS (CASE WHEN status = 'draft' THEN document_id END) STORED,
  PRIMARY KEY (export_id, ordinal),
  CONSTRAINT export_part_publication FOREIGN KEY (publication_id, document_id, revision_id)
    REFERENCES public.publications(id, document_id, revision_id),
  CONSTRAINT export_part_draft_revision FOREIGN KEY (draft_document_id, revision_id)
    REFERENCES public.revisions(document_id, id),
  CHECK (
    (status IN ('published', 'withdrawn') AND document_id IS NOT NULL AND revision_id IS NOT NULL AND publication_id IS NOT NULL)
    OR (status = 'draft' AND document_id IS NOT NULL AND revision_id IS NOT NULL AND publication_id IS NULL)
    OR (status IN ('restricted', 'cycle', 'too-deep', 'over-budget') AND document_id IS NULL AND revision_id IS NULL AND publication_id IS NULL)
  )
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.export_parts
  FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.export_parts
  FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();

-- Durable closure (as 002): a record's seal row is written when its creation
-- transaction commits, and a sealed record takes no part even in a later
-- transaction whose xid equals creation_xid (xids repeat after a logical
-- restore into a fresh cluster). No backfill: no record exists before this
-- migration. Even an over-granted DML role may only close a current creation
-- transaction. Early closure is safe, and an immutable seal cannot be removed
-- or reopened. The trigger-only SECURITY DEFINER commit_export_part_seal lets
-- the runtime have SELECT on the seals, never seal DML.
CREATE TABLE public.export_part_seals (export_id uuid PRIMARY KEY REFERENCES public.exports(id));
CREATE FUNCTION public.check_export_part_seal_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.exports WHERE id=NEW.export_id AND format IS NOT NULL AND creation_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'export seal requires creation transaction' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER valid_seal BEFORE INSERT ON public.export_part_seals
  FOR EACH ROW EXECUTE FUNCTION public.check_export_part_seal_insert();
CREATE TRIGGER immutable_seal BEFORE UPDATE OR DELETE ON public.export_part_seals
  FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.export_part_seals
  FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE FUNCTION public.commit_export_part_seal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_SCHEMA<>'public' OR TG_TABLE_NAME<>'exports' OR TG_OP<>'INSERT' OR TG_WHEN<>'AFTER' THEN RAISE EXCEPTION 'unsupported seal trigger' USING ERRCODE='23514'; END IF;
  INSERT INTO public.export_part_seals(export_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER commit_export_part_seal AFTER INSERT ON public.exports DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.format IS NOT NULL) EXECUTE FUNCTION public.commit_export_part_seal();

CREATE FUNCTION public.seal_export_part() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.exports WHERE id=NEW.export_id AND format IS NOT NULL AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM public.export_part_seals WHERE export_id=NEW.export_id) THEN RAISE EXCEPTION 'export parts sealed' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sealed_parts BEFORE INSERT ON public.export_parts
  FOR EACH ROW EXECUTE FUNCTION public.seal_export_part();
REVOKE ALL ON public.export_parts, public.export_part_seals FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_export_record_insert(), public.check_export_row_update(), public.check_export_part_seal_insert(), public.commit_export_part_seal(), public.seal_export_part() FROM PUBLIC;
