-- Design defaults and as-approved theme records (DG-320, RS-27 concept §3.5
-- and §3.6): additive, three new tables and one new folder-grant column; no
-- existing row changes and migrations 001-080 keep their checksums. The services that write them come
-- with theme resolution (DG-321) and the Design area's defaults (DG-322
-- onward); this migration only fixes their shape.
--
-- `design_defaults`: the tenant's default theme, story design and document
-- design, one row per change, append-only (a row is never changed or
-- removed): the newest row of a kind is the current default. The row names
-- the document chosen, who chose it and in which request. The runtime serves
-- one tenant, as the Public, Catalog and Design roots are one per database;
-- `tenant_id` records which, as subjects.tenant_id does.
-- `folder_grants.provisioned`: the Design area's provisioning grant. The
-- administrator whose first visit created the Design root and its sections
-- is their owner of record (a folder always has one), and that owner grant is
-- marked so it counts as no design ownership: only a co-owner grant an
-- administrator gives names a design owner (RS-27 decision H7). Every
-- existing and every other grant is unmarked. The runtime sets the mark only
-- on insert and never changes it (it has UPDATE on `role` alone); a grant an
-- administrator keeps keeps its mark, and one removed and given again is an
-- administrator naming that person.
ALTER TABLE public.folder_grants
  ADD COLUMN provisioned boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT folder_grants_provisioned_user CHECK (NOT provisioned OR principal_type='user');

CREATE TABLE public.design_defaults (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('theme','story-template','document-design')),
  document_id uuid NOT NULL REFERENCES public.documents(id),
  actor_id uuid NOT NULL REFERENCES public.subjects(id),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX design_defaults_current ON public.design_defaults(tenant_id, kind, created_at DESC, id DESC);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.design_defaults FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.design_defaults FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.design_defaults FROM PUBLIC;

-- `content_theme_publications`: for an approved publication of a story, a
-- document, a diagram or a design, the theme publication its resolution
-- reached at approval (the theme document, that publication, the theme's name
-- and version, and whether the referrer pinned that version or followed the
-- approved major), so the as-approved view resolves the recorded theme and a
-- later theme publication changes only the live view. Written by the
-- approval in the publication's own transaction and sealed like the other
-- publication children (story_publication_templates, migration 079); a
-- publication approved before this migration has no row.
CREATE TABLE public.content_theme_publications (
  publication_id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  theme_document_id uuid NOT NULL,
  theme_publication_id uuid NOT NULL,
  theme_name text NOT NULL CHECK (theme_name ~ '^[a-z][a-z0-9-]{0,63}$' AND theme_name NOT IN ('base','qlik')),
  theme_version text NOT NULL CHECK (
    length(theme_version) BETWEEN 5 AND 64
    AND theme_version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
  pinned boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (document_id <> theme_document_id),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id),
  FOREIGN KEY (theme_document_id, theme_publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX content_theme_publications_theme ON public.content_theme_publications(theme_publication_id);
CREATE TRIGGER sealed_theme BEFORE INSERT ON public.content_theme_publications FOR EACH ROW EXECUTE FUNCTION public.seal_publication_child();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.content_theme_publications FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.content_theme_publications FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.content_theme_publications FROM PUBLIC;

-- `document_publication_designs`: for an approved document publication, the
-- document design publication it resolved at approval (as
-- story_publication_templates records a story's template), with the design's
-- name and version and whether the document pinned it. Sealed and immutable
-- like content_theme_publications.
CREATE TABLE public.document_publication_designs (
  publication_id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  design_document_id uuid NOT NULL,
  design_publication_id uuid NOT NULL,
  design_name text NOT NULL CHECK (design_name ~ '^[a-z][a-z0-9-]{0,63}$'),
  design_version text NOT NULL CHECK (
    length(design_version) BETWEEN 5 AND 64
    AND design_version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
  pinned boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (document_id <> design_document_id),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id),
  FOREIGN KEY (design_document_id, design_publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX document_publication_designs_design ON public.document_publication_designs(design_publication_id);
CREATE TRIGGER sealed_design BEFORE INSERT ON public.document_publication_designs FOR EACH ROW EXECUTE FUNCTION public.seal_publication_child();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.document_publication_designs FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.document_publication_designs FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.document_publication_designs FROM PUBLIC;
