-- DG-388 (RS-34 decision D2, owner decision 2026-11-24): the file a person
-- imported is kept next to the draft it became. Additive: checksums 001-099
-- and every existing row are unchanged.
--
-- document_import_sources: one row per imported draft, naming the
-- asset_objects row that holds the uploaded file's exact bytes (in
-- asset_bytes, as every stored picture), the file's name as uploaded and its
-- media type (one of the four types the file import accepts). The source is
-- not one of the document's pictures: it is not linked by any revision
-- (revision_assets), not filed in its Media and not an upload a save may
-- reference, so it never travels into a copy, a proposal or a publication.
-- It is read only through the document's import-source route, by whoever may
-- read the document.
--
-- Rows are immutable (a draft is imported once) and never deleted:
-- documents are soft-deleted, and asset_id is ON DELETE RESTRICT, so no
-- cleanup can remove the bytes while the row names them.
CREATE TABLE public.document_import_sources (
  document_id uuid PRIMARY KEY REFERENCES public.documents(id),
  asset_id uuid NOT NULL UNIQUE REFERENCES public.asset_objects(id) ON DELETE RESTRICT,
  file_name text NOT NULL CHECK (
    length(file_name) BETWEEN 1 AND 255
    AND file_name = btrim(file_name)
    AND file_name !~ '[/\\[:cntrl:]]'
  ),
  media_type text NOT NULL CHECK (media_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )),
  created_by uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.document_import_sources FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.document_import_sources FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.document_import_sources FROM PUBLIC;
