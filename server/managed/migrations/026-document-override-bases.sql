-- Local override bases (DG-138 step 1): a document revision records one row
-- per override container (:::diagram, :::story, :::element with a ws/
-- reference this revision pins), keyed by directive, reference, fragment (the
-- step or node id, else '') and occurrence (the container's 0-based index
-- among this revision's containers with the same directive, reference and
-- fragment, in document order). body_hash is the SHA-256 of the override
-- body's exact UTF-8 bytes; source_hash is the SHA-256 of the overridden
-- source text the body was written against, and basis_revision_id the part
-- revision that text came from; both are null when no source text was
-- recorded. At most one row per container, so at most one per embed of the
-- 60-embed budget. Immutable and sealed exactly like revision_dependencies:
-- rows are inserted only in the transaction that creates the revision, never
-- updated, and go only with the revision. Additive: no existing table changes.
CREATE TABLE public.revision_override_bases (
  revision_id uuid NOT NULL REFERENCES public.revisions(id),
  directive text NOT NULL CHECK (directive IN ('diagram','story','element')),
  reference text NOT NULL CHECK (reference ~ '^ws/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  fragment text NOT NULL CHECK (length(fragment) <= 512 AND fragment ~ '^[A-Za-z0-9_.-]*$'),
  occurrence integer NOT NULL CHECK (occurrence >= 0 AND occurrence < 60),
  body_hash text NOT NULL CHECK (body_hash ~ '^sha256:[a-f0-9]{64}$'),
  source_hash text CHECK (source_hash ~ '^sha256:[a-f0-9]{64}$'),
  basis_revision_id uuid REFERENCES public.revisions(id),
  PRIMARY KEY (revision_id, directive, reference, fragment, occurrence),
  CHECK ((source_hash IS NULL) = (basis_revision_id IS NULL))
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.revision_override_bases FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER sealed_manifest BEFORE INSERT ON public.revision_override_bases FOR EACH ROW EXECUTE FUNCTION public.seal_revision_child();
