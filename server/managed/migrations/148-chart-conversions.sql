-- rollback: add-only
-- The charts a document or story used to write in its own text become chart
-- assets that belong to it (DG-557). Two records say which versions and which
-- charts the conversion made; nothing else in the database tells them from a
-- person's work.
--
-- revision_conversions: one row for every revision the conversion wrote. It is
-- stored as an ordinary edit by the author of the version it converts, because
-- a revision names a person, this server has no account of its own, and only
-- that person may propose their draft. So the history, Recents, Home and the
-- statistics ask here whether a person made it.
-- authored_revision_id is the last revision of the document a person made (the
-- one that was converted); null for a chart's first revision. saved_at repeats
-- the revision's created_at, so a list that reads revisions by document and
-- time passes over these without reading the revision itself. "Has unpublished
-- changes" compares authored revisions: a conversion changes no content.
--
-- chart_conversions: one row for every chart the conversion made: the document
-- it was written in, the revision whose text held it, and where it stood there
-- (the block it was kept as, the name the text gave it, its own title, or the
-- hash of its text and its number among equal texts). With it the charts of a
-- copy and of its original find each other, whichever of the two is converted
-- first, and old text that comes back with a restore or an approval finds the
-- chart it became instead of making a second one.
-- changed_from_publication says that the chart already differed from what was
-- published: in a private copy from the publication the copy was made from or
-- last brought up to, in any other document from its own current one (false
-- when it has none). Only such a chart is a change someone still has to publish.
-- A restore from the content backup writes both records again with the versions
-- it brings back. The chart may have left the document it was written in by
-- then, so the insert does not ask for its parent; the link between two charts
-- does (guard_document_published_as).
--
-- guard_document_published_as() gets a fourth form: two charts the conversion
-- made, one in a document and one in the document that one is a copy of or is
-- published as, may be linked before either has a publication. The conversion
-- publishes nothing, so it cannot wait for one. The link is still written once.
-- check_revision_target() lets such a chart's first revision be reviewed
-- against the chart itself although the link is written in the same
-- transaction: the same row as when the other document is converted later.
--
-- The permanent purge removes these rows with the document or chart they are
-- about: forbid_immutable_change() gets the two names, nothing else changes.
--
-- No existing row changes. Older code keeps working: it never reads the tables
-- and shows a conversion as an edit. Checksums 001-139 are unchanged.
CREATE TABLE public.revision_conversions (
  revision_id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  authored_revision_id uuid,
  saved_at timestamptz NOT NULL,
  CONSTRAINT revision_conversions_revision_fk FOREIGN KEY (document_id, revision_id) REFERENCES public.revisions(document_id, id),
  CONSTRAINT revision_conversions_authored_fk FOREIGN KEY (document_id, authored_revision_id) REFERENCES public.revisions(document_id, id),
  CHECK (authored_revision_id IS DISTINCT FROM revision_id)
);
CREATE INDEX revision_conversions_document ON public.revision_conversions(document_id, saved_at);

CREATE TABLE public.chart_conversions (
  chart_id uuid PRIMARY KEY,
  chart_revision_id uuid NOT NULL,
  document_id uuid NOT NULL,
  source_revision_id uuid NOT NULL,
  block_id uuid,
  source_name text CHECK (length(source_name) BETWEEN 1 AND 200),
  source_title text CHECK (length(source_title) BETWEEN 1 AND 200),
  source_hash text NOT NULL CHECK (source_hash ~ '^sha256:[a-f0-9]{64}$'),
  occurrence integer NOT NULL CHECK (occurrence >= 0),
  changed_from_publication boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chart_conversions_chart_fk FOREIGN KEY (chart_id, chart_revision_id) REFERENCES public.revisions(document_id, id),
  CONSTRAINT chart_conversions_source_fk FOREIGN KEY (document_id, source_revision_id) REFERENCES public.revisions(document_id, id),
  CHECK (chart_id <> document_id)
);
CREATE INDEX chart_conversions_document ON public.chart_conversions(document_id, created_at);

CREATE FUNCTION public.check_revision_conversion() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.revisions r WHERE r.id=NEW.revision_id AND r.created_at=NEW.saved_at AND r.creation_xid=pg_current_xact_id())
  OR EXISTS(SELECT 1 FROM public.revision_conversions a WHERE a.revision_id=NEW.authored_revision_id) THEN
  RAISE EXCEPTION 'conversion record differs from its revision' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE FUNCTION public.check_chart_conversion() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.documents c WHERE c.id=NEW.chart_id AND c.kind='chart' AND c.creation_xid=pg_current_xact_id())
  OR NOT EXISTS(SELECT 1 FROM public.revision_conversions v WHERE v.revision_id=NEW.chart_revision_id) THEN
  RAISE EXCEPTION 'converted chart is not new' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER revision_conversion_new BEFORE INSERT ON public.revision_conversions FOR EACH ROW EXECUTE FUNCTION public.check_revision_conversion();
CREATE TRIGGER chart_conversion_new BEFORE INSERT ON public.chart_conversions FOR EACH ROW EXECUTE FUNCTION public.check_chart_conversion();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.revision_conversions FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.revision_conversions FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.chart_conversions FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.chart_conversions FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.revision_conversions FROM PUBLIC;
REVOKE ALL ON public.chart_conversions FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_revision_conversion(),public.check_chart_conversion() FROM PUBLIC;

-- 136's function with the fourth form: two converted charts of a document and
-- of the one it is a copy of or is published as.
CREATE OR REPLACE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id)
  OR (NOT (NEW.visibility='shared' AND EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved'))
   AND NOT (NEW.visibility IN ('shared','private') AND EXISTS(SELECT 1 FROM public.folder_publication_items i JOIN public.folder_publications f ON f.id=i.folder_publication_id WHERE i.source_document_id=NEW.id AND i.public_document_id=NEW.published_as AND i.action='create' AND (f.status='approved' OR (f.status='publishing' AND i.position<f.published_count)) AND EXISTS(SELECT 1 FROM public.publications pub WHERE pub.document_id=i.public_document_id)))
   AND NOT (NEW.parent_document_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.documents c JOIN public.documents p ON p.id=NEW.parent_document_id WHERE c.id=NEW.published_as AND c.kind='chart' AND c.visibility='shared'
    AND (c.publication_id IS NOT NULL OR (EXISTS(SELECT 1 FROM public.chart_conversions m WHERE m.chart_id=NEW.id AND m.document_id=p.id) AND EXISTS(SELECT 1 FROM public.chart_conversions m WHERE m.chart_id=c.id AND m.document_id=c.parent_document_id)))
    AND c.parent_document_id IS NOT NULL AND c.parent_document_id<>p.id AND (c.parent_document_id=p.published_as OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=p.id AND o.source_document_id=c.parent_document_id))))) THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_document_published_as() FROM PUBLIC;

-- 021's function with the exception above.
CREATE OR REPLACE FUNCTION public.check_revision_target() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE target uuid; BEGIN
 SELECT COALESCE(o.source_document_id,d.published_as,d.id) INTO target FROM public.documents d LEFT JOIN public.copy_origins o ON o.document_id=d.id WHERE d.id=NEW.document_id;
 IF target IS DISTINCT FROM NEW.review_target_id AND NOT (NEW.review_target_id=NEW.document_id AND EXISTS(SELECT 1 FROM public.chart_conversions m WHERE m.chart_revision_id=NEW.id AND m.chart_id=NEW.document_id)) THEN RAISE EXCEPTION 'revision review target mismatch' USING ERRCODE='23514'; END IF;
 IF NOT NEW.valid AND EXISTS(SELECT 1 FROM public.documents WHERE id=NEW.document_id AND visibility='shared') THEN RAISE EXCEPTION 'invalid shared revision' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;

-- 124's function with the two new tables, which the purge clears with the
-- revisions they name.
CREATE OR REPLACE FUNCTION public.forbid_immutable_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE run text; BEGIN
 IF TG_OP='DELETE' AND TG_LEVEL='ROW' AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME = ANY(ARRAY[
   'asset_bytes','asset_objects','asset_uploads','catalog_source_descriptors',
   'chart_conversions','revision_conversions',
   'content_theme_publications','copy_origins','document_block_revisions',
   'document_import_sources','document_manifest_seals',
   'document_publication_designs','export_part_seals','export_parts','exports',
   'proposal_display_metadata','proposal_manifest_seals',
   'publication_dependencies','publication_display_metadata',
   'publication_manifest_seals','publications','review_approval_receipts',
   'revision_assets','revision_block_pins','revision_catalog_manifests',
   'revision_catalog_snapshots','revision_catalog_sources',
   'revision_dependencies','revision_digests','revision_manifest_seals',
   'revision_override_bases','revision_summary_edits','revisions',
   'story_publication_templates','template_migration_diagnostics',
   'template_review_stories']) THEN
  run := current_setting('atlas.purge_run', true);
  IF run ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND EXISTS(SELECT 1 FROM public.trash_purges p
    WHERE p.id=run::uuid AND p.creation_xid=pg_current_xact_id()) THEN
   RETURN OLD;
  END IF;
 END IF;
 RAISE EXCEPTION 'immutable record' USING ERRCODE='23514';
END $$;
