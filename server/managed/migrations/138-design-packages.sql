-- rollback: add-only
-- Theme packages (DG-547, RS-41 build plan 2026-12-06 §1 and §2): additive.
-- A package is a document of the new kind 'design-package' whose YAML names a
-- theme and its story and document designs; it has one version number, and
-- each package publication records the member publication it froze. The three
-- stored-kind checks of migration 132 admit 'design-package', and so does the
-- reference index's kind check of 135: no content pins a package, but a
-- whiteboard can place any stored document (DG-537). Five new tables, no
-- existing row changes. Older code keeps working: it never writes
-- a package row, refuses or ignores the kind (its asset-kind registry has no
-- such kind), and keeps writing the legacy as-approved records
-- (content_theme_publications, document_publication_designs,
-- story_publication_templates), which this item still writes and reads. A
-- member published by older code during a rollback window is appended to its
-- package by the backfill's next pass (server/managed/design-package-backfill.mjs).
--
-- The runtime gets SELECT and INSERT only (infra/azure/sql/20-runtime-grants.sql),
-- so every table is append-only for it. The two publication children are
-- sealed like content_theme_publications (written only in their
-- publication's own transaction). They carry no immutability trigger: the
-- Trash purge's unlock (migration 124) names the tables it may clear, and a
-- new immutability trigger on a purgeable table would need that list to
-- change; the missing UPDATE and DELETE grants keep them append-only instead.
-- Checksums 001-137 are unchanged.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package'));
ALTER TABLE public.reference_edges
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard','chart','catalog-entry','story-template','theme','document-design','design-package'));

-- `design_package_memberships`: which package a theme, story design or
-- document design belongs to. One row per member, written once (a member
-- belongs to exactly one package; the primary key refuses a second).
CREATE TABLE public.design_package_memberships (
  member_document_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  package_document_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('theme','story-template','document-design')),
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9-]{0,63}$'),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (member_document_id <> package_document_id),
  CONSTRAINT design_package_memberships_member_fk FOREIGN KEY (member_document_id) REFERENCES public.documents(id),
  CONSTRAINT design_package_memberships_package_fk FOREIGN KEY (package_document_id) REFERENCES public.documents(id)
);
CREATE INDEX design_package_memberships_package ON public.design_package_memberships(package_document_id);
REVOKE ALL ON public.design_package_memberships FROM PUBLIC;

-- `design_package_members`: for one package publication (`publication_id`,
-- the column the seal trigger reads), the member publication it froze, with
-- the member's kind, name and version and whether this package version
-- changed it. One row per member per package version.
CREATE TABLE public.design_package_members (
  publication_id uuid NOT NULL,
  package_document_id uuid NOT NULL,
  member_document_id uuid NOT NULL,
  member_publication_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('theme','story-template','document-design')),
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9-]{0,63}$'),
  version text NOT NULL CHECK (
    length(version) BETWEEN 5 AND 64
    AND version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
  changed boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (publication_id, member_document_id),
  CHECK (package_document_id <> member_document_id),
  CONSTRAINT design_package_members_package_fk FOREIGN KEY (package_document_id, publication_id) REFERENCES public.publications(document_id, id),
  CONSTRAINT design_package_members_member_fk FOREIGN KEY (member_document_id, member_publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX design_package_members_package ON public.design_package_members(package_document_id, publication_id);
CREATE INDEX design_package_members_member ON public.design_package_members(member_publication_id);
CREATE TRIGGER sealed_package_member BEFORE INSERT ON public.design_package_members FOR EACH ROW EXECUTE FUNCTION public.seal_publication_child();
REVOKE ALL ON public.design_package_members FROM PUBLIC;

-- `design_package_draft_members`: a person's package draft and the member
-- draft opened inside it (written by the package draft of a later commit).
CREATE TABLE public.design_package_draft_members (
  package_draft_document_id uuid NOT NULL,
  member_document_id uuid NOT NULL,
  member_draft_document_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (package_draft_document_id, member_document_id),
  CONSTRAINT design_package_draft_members_draft_fk FOREIGN KEY (package_draft_document_id) REFERENCES public.documents(id),
  CONSTRAINT design_package_draft_members_member_fk FOREIGN KEY (member_document_id) REFERENCES public.documents(id),
  CONSTRAINT design_package_draft_members_member_draft_fk FOREIGN KEY (member_draft_document_id) REFERENCES public.documents(id)
);
CREATE UNIQUE INDEX design_package_draft_members_member_draft ON public.design_package_draft_members(member_draft_document_id);
REVOKE ALL ON public.design_package_draft_members FROM PUBLIC;

-- `design_package_proposal_members`: the member snapshot a package proposal
-- took at submit (written by the package submit of a later commit).
CREATE TABLE public.design_package_proposal_members (
  proposal_id uuid NOT NULL,
  member_document_id uuid NOT NULL,
  submitted_document_id uuid NOT NULL,
  submitted_revision_id uuid NOT NULL,
  expected_publication_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (proposal_id, member_document_id),
  CONSTRAINT design_package_proposal_members_proposal_fk FOREIGN KEY (proposal_id) REFERENCES public.proposals(id),
  CONSTRAINT design_package_proposal_members_revision_fk FOREIGN KEY (submitted_document_id, submitted_revision_id) REFERENCES public.revisions(document_id, id),
  CONSTRAINT design_package_proposal_members_expected_fk FOREIGN KEY (member_document_id, expected_publication_id) REFERENCES public.publications(document_id, id)
);
REVOKE ALL ON public.design_package_proposal_members FROM PUBLIC;

-- `content_package_publications`: for an approved publication of a story, a
-- document, a diagram or a design, the package version its resolution
-- reached at approval and whether the content pinned it, so the as-approved
-- view resolves that package version. A publication approved before this
-- migration, or one that reached no package, has no row and keeps its
-- legacy records.
CREATE TABLE public.content_package_publications (
  publication_id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  package_document_id uuid NOT NULL,
  package_publication_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9-]{0,63}$'),
  version text NOT NULL CHECK (
    length(version) BETWEEN 5 AND 64
    AND version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
  pinned boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (document_id <> package_document_id),
  CONSTRAINT content_package_publications_content_fk FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id),
  CONSTRAINT content_package_publications_package_fk FOREIGN KEY (package_document_id, package_publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX content_package_publications_package ON public.content_package_publications(package_publication_id);
CREATE TRIGGER sealed_content_package BEFORE INSERT ON public.content_package_publications FOR EACH ROW EXECUTE FUNCTION public.seal_publication_child();
REVOKE ALL ON public.content_package_publications FROM PUBLIC;
