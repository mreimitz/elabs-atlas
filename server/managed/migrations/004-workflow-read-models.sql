-- Frozen display identity is creation metadata, not mutable draft state.
LOCK TABLE public.documents, public.revisions, public.proposals, public.publications IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.proposals ADD COLUMN creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id(), ADD COLUMN decision_comment text CHECK(decision_comment IS NULL OR (length(decision_comment)<=4000 AND octet_length(decision_comment)<=16000));
ALTER TABLE public.publications ADD CONSTRAINT publication_reviewed_proposal UNIQUE(id,proposal_id);
CREATE TABLE public.proposal_display_metadata(proposal_id uuid PRIMARY KEY REFERENCES public.proposals(id),tenant_id uuid NOT NULL,status text NOT NULL CHECK(status IN('recorded','unavailable')),submitted_title text,submitted_kind text NOT NULL CHECK(submitted_kind IN('diagram','component','catalog-entry')),submission_summary text,CHECK((status='recorded' AND submitted_title IS NOT NULL AND length(submitted_title) BETWEEN 1 AND 512 AND octet_length(submitted_title)<=2048 AND submission_summary IS NOT NULL AND length(submission_summary)<=4000 AND octet_length(submission_summary)<=16000) OR (status='unavailable' AND submitted_title IS NULL AND submission_summary IS NULL)));
CREATE TABLE public.publication_display_metadata(publication_id uuid PRIMARY KEY REFERENCES public.publications(id),tenant_id uuid NOT NULL,source_reviewed_proposal_id uuid NOT NULL,status text NOT NULL CHECK(status IN('recorded','unavailable')),title text,kind text NOT NULL CHECK(kind IN('diagram','component','catalog-entry')),FOREIGN KEY(publication_id,source_reviewed_proposal_id) REFERENCES public.publications(id,proposal_id),CHECK((status='recorded' AND title IS NOT NULL AND length(title) BETWEEN 1 AND 512 AND octet_length(title)<=2048) OR (status='unavailable' AND title IS NULL)));
CREATE TABLE public.proposal_manifest_seals(proposal_id uuid PRIMARY KEY REFERENCES public.proposals(id));
-- Fail rather than fabricate tenant, author, kind or exact historical source.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.proposals p JOIN public.documents target ON target.id=p.target_document_id JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions r ON r.id=p.submitted_revision_id JOIN public.subjects author ON author.id=p.author_id JOIN public.subjects target_owner ON target_owner.id=target.owner_id JOIN public.subjects submitted_owner ON submitted_owner.id=submitted.owner_id WHERE target.kind<>submitted.kind OR r.document_id<>submitted.id OR r.actor_id<>p.author_id OR r.review_target_id<>target.id OR r.review_base_publication_id IS DISTINCT FROM p.expected_publication_id OR author.tenant_id<>target_owner.tenant_id OR author.tenant_id<>submitted_owner.tenant_id) OR EXISTS(SELECT 1 FROM public.publications p JOIN public.proposals proposal ON proposal.id=p.proposal_id JOIN public.subjects author ON author.id=p.author_id JOIN public.subjects approver ON approver.id=p.approver_id WHERE author.tenant_id<>approver.tenant_id OR p.author_id<>proposal.author_id) THEN RAISE EXCEPTION 'unprovable workflow identity' USING ERRCODE='23514'; END IF;
END $$;
INSERT INTO public.proposal_display_metadata SELECT p.id,s.tenant_id,'unavailable',NULL,d.kind,NULL FROM public.proposals p JOIN public.subjects s ON s.id=p.author_id JOIN public.documents d ON d.id=p.submitted_document_id;
INSERT INTO public.publication_display_metadata SELECT p.id,m.tenant_id,p.proposal_id,'unavailable',NULL,m.submitted_kind FROM public.publications p JOIN public.proposal_display_metadata m ON m.proposal_id=p.proposal_id;
INSERT INTO public.proposal_manifest_seals SELECT id FROM public.proposals;
CREATE OR REPLACE FUNCTION public.guard_proposal_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'proposal version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.target_document_id,NEW.submitted_document_id,NEW.submitted_revision_id,NEW.expected_publication_id,NEW.author_id,NEW.created_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.target_document_id,OLD.submitted_document_id,OLD.submitted_revision_id,OLD.expected_publication_id,OLD.author_id,OLD.created_at,OLD.creation_xid) THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE FUNCTION public.check_proposal_display() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN pid:=NEW.id; ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.proposal_display_metadata m JOIN public.proposals p ON p.id=m.proposal_id JOIN public.documents target ON target.id=p.target_document_id JOIN public.documents submitted ON submitted.id=p.submitted_document_id JOIN public.revisions r ON r.id=p.submitted_revision_id AND r.document_id=submitted.id JOIN public.subjects author ON author.id=p.author_id JOIN public.subjects target_owner ON target_owner.id=target.owner_id JOIN public.subjects submitted_owner ON submitted_owner.id=submitted.owner_id WHERE p.id=pid AND m.status='recorded' AND m.submitted_kind=target.kind AND m.submitted_kind=submitted.kind AND r.actor_id=p.author_id AND r.review_target_id=target.id AND r.review_base_publication_id IS NOT DISTINCT FROM p.expected_publication_id AND m.tenant_id=author.tenant_id AND m.tenant_id=target_owner.tenant_id AND m.tenant_id=submitted_owner.tenant_id) THEN RAISE EXCEPTION 'proposal display required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION public.insert_proposal_display() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'recorded' OR NOT EXISTS(SELECT 1 FROM public.proposals WHERE id=NEW.proposal_id AND creation_xid=pg_current_xact_id()) OR EXISTS(SELECT 1 FROM public.proposal_manifest_seals WHERE proposal_id=NEW.proposal_id) OR NOT EXISTS(SELECT 1 FROM public.proposals p JOIN public.documents d ON d.id=p.submitted_document_id WHERE p.id=NEW.proposal_id AND d.title=NEW.submitted_title) THEN RAISE EXCEPTION 'proposal display sealed or capture mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION public.check_publication_display() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='publications' THEN pid:=NEW.id; ELSE pid:=NEW.publication_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publication_display_metadata m JOIN public.publications p ON p.id=m.publication_id JOIN public.proposal_display_metadata reviewed ON reviewed.proposal_id=p.proposal_id JOIN public.proposals proposal ON proposal.id=p.proposal_id JOIN public.subjects author ON author.id=p.author_id JOIN public.subjects approver ON approver.id=p.approver_id WHERE p.id=pid AND m.source_reviewed_proposal_id=p.proposal_id AND reviewed.status='recorded' AND m.status='recorded' AND m.title=reviewed.submitted_title AND m.kind=reviewed.submitted_kind AND m.tenant_id=reviewed.tenant_id AND m.tenant_id=author.tenant_id AND m.tenant_id=approver.tenant_id AND p.author_id=proposal.author_id) THEN RAISE EXCEPTION 'publication display exact review required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sealed_display BEFORE INSERT ON public.publication_display_metadata FOR EACH ROW EXECUTE FUNCTION public.seal_publication_child();
CREATE FUNCTION public.validate_publication_display_insert() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'recorded' OR NOT EXISTS(SELECT 1 FROM public.proposal_display_metadata m WHERE m.proposal_id=NEW.source_reviewed_proposal_id AND m.status='recorded' AND (m.tenant_id,m.submitted_title,m.submitted_kind)=(NEW.tenant_id,NEW.title,NEW.kind)) THEN RAISE EXCEPTION 'publication display mismatch' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER exact_display BEFORE INSERT ON public.publication_display_metadata FOR EACH ROW EXECUTE FUNCTION public.validate_publication_display_insert();
CREATE TRIGGER sealed_display BEFORE INSERT ON public.proposal_display_metadata FOR EACH ROW EXECUTE FUNCTION public.insert_proposal_display();
CREATE TRIGGER proposal_display_valid AFTER INSERT ON public.proposal_display_metadata FOR EACH ROW EXECUTE FUNCTION public.check_proposal_display();
CREATE TRIGGER publication_display_valid AFTER INSERT ON public.publication_display_metadata FOR EACH ROW EXECUTE FUNCTION public.check_publication_display();
CREATE CONSTRAINT TRIGGER proposal_display_required AFTER INSERT ON public.proposals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_proposal_display();
CREATE CONSTRAINT TRIGGER publication_display_required AFTER INSERT ON public.publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_publication_display();
CREATE TRIGGER publication_display_closure BEFORE INSERT ON public.publication_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.check_publication_display();
CREATE TRIGGER proposal_display_closure BEFORE INSERT ON public.proposal_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.check_proposal_display();
CREATE FUNCTION public.validate_proposal_seal() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.proposals WHERE id=NEW.proposal_id AND creation_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'proposal seal requires creation transaction' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER valid_seal BEFORE INSERT ON public.proposal_manifest_seals FOR EACH ROW EXECUTE FUNCTION public.validate_proposal_seal();
CREATE FUNCTION public.commit_proposal_seal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_TABLE_NAME<>'proposals' OR TG_OP<>'INSERT' OR TG_WHEN<>'AFTER' THEN RAISE EXCEPTION 'unsupported seal trigger' USING ERRCODE='23514'; END IF;
 INSERT INTO public.proposal_manifest_seals(proposal_id) VALUES(NEW.id) ON CONFLICT DO NOTHING; RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER commit_proposal_seal AFTER INSERT ON public.proposals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.commit_proposal_seal();
DO $$ DECLARE name text; BEGIN FOREACH name IN ARRAY ARRAY['proposal_display_metadata','publication_display_metadata','proposal_manifest_seals'] LOOP EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change()',name); END LOOP; END $$;
CREATE INDEX revisions_root_author ON public.revisions(document_id,id) WHERE parent_revision_id IS NULL;
CREATE INDEX documents_folder_scan ON public.documents(folder_id,id);
CREATE INDEX documents_visibility_scan ON public.documents(visibility,id) WHERE deleted_at IS NULL;
CREATE INDEX documents_owner_scan ON public.documents(owner_id,id) WHERE deleted_at IS NULL;
CREATE INDEX documents_deleted_scan ON public.documents(id) WHERE deleted_at IS NOT NULL;
CREATE INDEX folders_parent_scan ON public.folders(parent_id,id);
CREATE INDEX proposals_author_scan ON public.proposals(author_id,id);
CREATE INDEX proposals_target_status_scan ON public.proposals(target_document_id,status,id);
CREATE INDEX publications_target_scan ON public.publications(document_id,id);
CREATE INDEX publications_exact_authority ON public.publications(revision_document_id,revision_id,document_id,id);
CREATE INDEX revision_assets_owner_scan ON public.revision_assets(asset_id,revision_id);
REVOKE ALL ON public.proposal_display_metadata,public.publication_display_metadata,public.proposal_manifest_seals FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_proposal_display(),public.insert_proposal_display(),public.check_publication_display(),public.validate_publication_display_insert(),public.validate_proposal_seal(),public.commit_proposal_seal(),public.guard_proposal_snapshot() FROM PUBLIC;
