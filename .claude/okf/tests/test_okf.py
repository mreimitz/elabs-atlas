"""Tests for OKF validation, projected-write guards, and generators."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path
from typing import Optional


CONTROLS = Path(__file__).resolve().parents[1]
ROOT = CONTROLS.parents[1] / "planning"
MODULE_PATH = CONTROLS / "okf.py"
SPEC = importlib.util.spec_from_file_location("research_scaffold_okf", MODULE_PATH)
assert SPEC and SPEC.loader
okf = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = okf
SPEC.loader.exec_module(okf)


def research_namespace(title: str) -> argparse.Namespace:
    """Arguments for okf.new_research: a disposable topic the tests create themselves."""
    return argparse.Namespace(
        title=title,
        objective="Verify the generated research structure.",
        why_now="The template must remain conformant.",
        scope_in="Generated RS structure and metadata.",
        scope_out="External publication.",
        deliverable="A validated research output.",
        success_criteria="Both validation layers pass.",
        slug=None,
    )


@contextlib.contextmanager
def bundle_copy():
    """A disposable copy of the real bundle, inside a temporary repository.

    The bundle links into the rest of the repository, so the copy's siblings link to the real
    checkout. The registry, profile and templates are copied too, so a tag allocated here never
    reaches the real registry. Tests create the items they need instead of relying on the real
    bundle's content: a fresh repository starts with an empty bundle.
    """
    with tempfile.TemporaryDirectory() as temp:
        repo = Path(temp) / "repo"
        repo.mkdir()
        for entry in ROOT.parent.iterdir():
            if entry.name not in {ROOT.name, ".git"}:
                (repo / entry.name).symlink_to(entry)
        root = repo / ROOT.name
        shutil.copytree(
            ROOT,
            root,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".git", ".venv"),
        )
        controls = Path(temp) / "controls"
        shutil.copytree(
            CONTROLS,
            controls,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "tests", ".tag-allocation.lock"),
        )
        with unittest.mock.patch.object(okf, "CONTROLS", controls):
            yield root


def new_open_item(root: Path, title: str = "Test open item") -> Path:
    """Create one planned roadmap item in `root` and return its folder."""
    return okf.new_roadmap(
        root,
        argparse.Namespace(
            title=title,
            goal="A disposable open item for validation tests.",
            why_it_matters="The lifecycle checks must stay correct.",
            milestone=["Build it."],
            research=[],
            mcp="n/a: no hosted capability",
            slug=None,
        ),
    )


class OkfValidationTests(unittest.TestCase):
    def test_current_scaffold_passes_both_layers(self) -> None:
        self.assertEqual([], okf.validate(ROOT))

    def test_missing_frontmatter_is_official_conformance_error(self) -> None:
        profile = okf.load_profile(ROOT)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bad.md"
            path.write_text("# Missing frontmatter\n", encoding="utf-8")
            issues, _, _ = okf.validate_concept(Path(temp), path, path.read_text(), profile)
        self.assertIn("OKF001", {issue.code for issue in issues})

    def test_invalid_type_status_pair_is_profile_error(self) -> None:
        profile = okf.load_profile(ROOT)
        content = okf.render_frontmatter(
            {
                "type": "Research Note",
                "title": "Test",
                "description": "A test note.",
                "tags": ["test"],
                "timestamp": "2026-07-24T00:00:00Z",
                "status": "active",
            },
            "# Test\n\nBody.\n\n# Citations\n\nNone.",
        )
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "note.md"
            path.write_text(content, encoding="utf-8")
            issues, _, _ = okf.validate_concept(Path(temp), path, content, profile)
        self.assertIn("PROFILE007", {issue.code for issue in issues})

    def test_pre_hook_rejects_nonconformant_write(self) -> None:
        payload = {
            "tool_name": "Write",
            "tool_input": {
                "file_path": str(ROOT / "Research" / "RS-01-test" / "topic.md"),
                "content": "# Invalid",
            },
        }
        self.assertIn("OKF001", {issue.code for issue in okf.hook_pre(ROOT, payload)})

    def test_pre_hook_rejects_agent_controls_inside_the_bundle(self) -> None:
        content = okf.render_frontmatter(
            {
                "type": "Agent Instruction",
                "title": "Temporary instruction",
                "description": "A projected valid control document.",
                "tags": ["agent"],
                "timestamp": "2026-07-24T00:00:00Z",
                "status": "active",
            },
            "# Temporary instruction\n\nTest.",
        )
        for target in (ROOT / ".claude" / "temporary.md", ROOT / "CLAUDE.md"):
            payload = {
                "tool_name": "Write",
                "tool_input": {"file_path": str(target), "content": content},
            }
            self.assertIn("PROFILE040", {issue.code for issue in okf.hook_pre(ROOT, payload)})

    def test_pre_hook_requires_timestamp_change_with_meaningful_edit(self) -> None:
        original = (ROOT / "project.md").read_text(encoding="utf-8")
        _, body = okf.parse_frontmatter(original)
        # Derived from the live document so the fixture cannot go stale.
        old_string = next(
            line for line in body.splitlines() if len(line.strip()) > 40
        )
        payload = {
            "tool_name": "Edit",
            "tool_input": {
                "file_path": str(ROOT / "project.md"),
                "old_string": old_string,
                "new_string": old_string + " Rewritten.",
            },
        }
        self.assertIn("PROFILE028", {issue.code for issue in okf.hook_pre(ROOT, payload)})
        self.assertEqual(original, (ROOT / "project.md").read_text(encoding="utf-8"))

    def test_pre_hook_rejects_markdown_under_tools(self) -> None:
        payload = {
            "tool_name": "Write",
            "tool_input": {
                "file_path": str(ROOT / "tools" / "README.md"),
                "content": "# Not allowed",
            },
        }
        self.assertIn("PROFILE031", {issue.code for issue in okf.hook_pre(ROOT, payload)})

    def test_source_attachment_requires_typed_linking_companion(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            sources = root / "Research" / "RS-01-test" / "sources"
            sources.mkdir(parents=True)
            (sources / "evidence.pdf").write_bytes(b"%PDF-test")
            issues = okf.validate_source_attachments(root)
            self.assertIn("PROFILE019", {issue.code for issue in issues})

    def concept(self, **overrides: object) -> str:
        metadata = {
            "type": "Roadmap Item",
            "title": "Test",
            "description": "A test concept.",
            "tags": ["test"],
            "timestamp": "2026-07-24T00:00:00Z",
            "status": "active",
        }
        metadata.update(overrides)
        body = overrides.pop("_body", None) or "# Test\n\nBody."
        metadata.pop("_body", None)
        return okf.render_frontmatter(metadata, str(body))

    def codes(self, path: Path, content: str, root: Path = ROOT) -> set[str]:
        profile = okf.load_profile(root)
        issues, _, _ = okf.validate_concept(root, path, content, profile)
        return {issue.code for issue in issues}

    def test_done_roadmap_item_outside_completed_is_rejected(self) -> None:
        content = self.concept(status="done")
        path = ROOT / "Roadmap" / "DG-99-example" / "item.md"
        self.assertIn("PROFILE032", self.codes(path, content))

    def test_completed_roadmap_item_must_be_done(self) -> None:
        path = ROOT / "Roadmap" / "completed" / "DG-99-example" / "item.md"
        self.assertIn("PROFILE035", self.codes(path, self.concept(status="active")))
        done = self.codes(path, self.concept(status="done"))
        self.assertNotIn("PROFILE035", done)
        self.assertNotIn("PROFILE032", done)

    def test_open_roadmap_item_requires_mcp_disposition(self) -> None:
        path = ROOT / "Roadmap" / "DG-99-example" / "item.md"
        self.assertIn("PROFILE041", self.codes(path, self.concept(status="planned")))

    def test_mcp_disposition_shapes(self) -> None:
        with bundle_copy() as root:
            self.check_mcp_disposition_shapes(root)

    def check_mcp_disposition_shapes(self, root: Path) -> None:
        path = root / "Roadmap" / "DG-99-example" / "item.md"
        existing = okf.item_tag(new_open_item(root).name)
        good = [
            "in-item",
            f"follow-up {existing}",
            "n/a: no hosted capability",
            "excluded: raw bytes (owner 2026-11-08)",
            f"follow-up {existing} (note on scope)",
        ]
        for value in good:
            codes = self.codes(path, self.concept(status="planned", mcp=value), root)
            self.assertFalse({"PROFILE041", "PROFILE042"} & codes, value)
        bad = ["", "maybe", "follow-up", "excluded: no date", "excluded: x (owner 2026-13-40)", 3]
        # A note in parentheses belongs to a follow-up only; it must close and say something.
        bad += [
            "in-item (note on scope)",
            "n/a (note on scope)",
            f"follow-up {existing} (unclosed note",
            f"follow-up {existing} ()",
            f"follow-up {existing}(note without a space)",
        ]
        for value in bad:
            codes = self.codes(path, self.concept(status="planned", mcp=value), root)
            self.assertIn("PROFILE041", codes, value)
        missing = self.codes(path, self.concept(status="planned", mcp="follow-up DG-99999"), root)
        self.assertIn("PROFILE042", missing)

    def test_retired_roadmap_item_needs_no_mcp_disposition(self) -> None:
        path = ROOT / "Roadmap" / "completed" / "DG-99-example" / "item.md"
        codes = self.codes(path, self.concept(status="done"))
        self.assertFalse({"PROFILE041", "PROFILE042"} & codes)
        archived = ROOT / "Roadmap" / "DG-99-example" / "item.md"
        codes = self.codes(archived, self.concept(status="archived"))
        self.assertFalse({"PROFILE041", "PROFILE042"} & codes)

    def test_lifecycle_checks_ignore_other_concept_types(self) -> None:
        # RM folders also hold decisions, guides and outputs; they must not be
        # dragged into the roadmap-item lifecycle rules.
        path = ROOT / "Roadmap" / "completed" / "DG-99-example" / "decision.md"
        content = self.concept(
            type="Decision",
            status="accepted",
            _body="# Test\n\nBody.\n\n# Citations\n\nNone.",
        )
        codes = self.codes(path, content)
        self.assertNotIn("PROFILE035", codes)
        self.assertNotIn("PROFILE032", codes)

    def test_documentation_requires_delivered_increments_section(self) -> None:
        path = ROOT / "Docu" / "DC-99-example" / "doc.md"
        content = self.concept(type="Documentation", status="draft")
        self.assertIn("PROFILE039", self.codes(path, content))

    def test_draft_documentation_may_have_no_increments(self) -> None:
        path = ROOT / "Docu" / "DC-99-example" / "doc.md"
        body = f"# Test\n\n{okf.DELIVERED_HEADING}\n\n{okf.INCREMENT_PLACEHOLDER}"
        draft = self.codes(path, self.concept(type="Documentation", status="draft", _body=body))
        self.assertNotIn("PROFILE037", draft)
        self.assertNotIn("PROFILE039", draft)
        current = self.codes(
            path, self.concept(type="Documentation", status="current", _body=body)
        )
        self.assertIn("PROFILE037", current)

    def test_docu_path_policy(self) -> None:
        def codes(*parts: str) -> set[str]:
            return {
                issue.code for issue in okf.path_policy_issues(ROOT, ROOT.joinpath(*parts))
            }

        self.assertEqual(set(), codes("Docu", "index.md"))
        self.assertEqual(set(), codes("Docu", "DC-01-connector-sdk", "doc.md"))
        self.assertIn("PROFILE034", codes("Docu", "loose.md"))
        self.assertIn("PROFILE034", codes("Docu", "DC-1-bad", "doc.md"))

    def test_roadmap_completed_paths_are_allowed(self) -> None:
        def codes(*parts: str) -> set[str]:
            return {
                issue.code for issue in okf.path_policy_issues(ROOT, ROOT.joinpath(*parts))
            }

        self.assertEqual(set(), codes("Roadmap", "completed", "index.md"))
        self.assertEqual(set(), codes("Roadmap", "completed", "DG-01-x", "item.md"))
        self.assertIn("PROFILE027", codes("Roadmap", "completed", "loose.md"))
        self.assertIn("PROFILE027", codes("Roadmap", "completed", "DG-1-x", "item.md"))

    def test_delivery_documentation_requires_cross_links(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            item = root / "Roadmap" / "completed" / "DG-01-example"
            item.mkdir(parents=True)
            (item / "item.md").write_text(
                self.concept(status="done"), encoding="utf-8"
            )
            doc_dir = root / "Docu" / "DC-01-subject"
            doc_dir.mkdir(parents=True)
            doc = doc_dir / "doc.md"

            def write(body: str) -> None:
                doc.write_text(
                    self.concept(type="Documentation", status="draft", _body=body),
                    encoding="utf-8",
                )

            write(f"# Subject\n\n{okf.DELIVERED_HEADING}\n\n{okf.INCREMENT_PLACEHOLDER}")
            self.assertIn(
                "PROFILE036",
                {issue.code for issue in okf.validate_delivery_documentation(root)},
            )

            write(f"# Subject\n\n{okf.DELIVERED_HEADING}\n\n### DG-01 — Example\n\nNo link.")
            codes = {issue.code for issue in okf.validate_delivery_documentation(root)}
            self.assertIn("PROFILE038", codes)
            self.assertIn("PROFILE036", codes)

            write(
                f"# Subject\n\n{okf.DELIVERED_HEADING}\n\n### DG-01 — Example\n\n"
                "Roadmap item: [DG-01](/Roadmap/completed/DG-01-example/item.md)."
            )
            self.assertEqual([], okf.validate_delivery_documentation(root))

    def test_tag_dir_re_accepts_dc(self) -> None:
        self.assertTrue(okf.TAG_DIR_RE.fullmatch("DC-01-connector-sdk"))
        self.assertFalse(okf.TAG_DIR_RE.fullmatch("DX-01-nope"))
        self.assertEqual("DC-01", okf.item_tag("DC-01-connector-sdk"))

    def test_registry_migrates_missing_dc_keys(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "tag-registry.json").write_text(
                json.dumps({"next_rs": 3, "next_rm": 2, "allocated_rs": [], "allocated_rm": []}),
                encoding="utf-8",
            )
            with unittest.mock.patch.object(okf, "CONTROLS", root):
                registry = okf.load_registry(root)
        self.assertEqual(1, registry["next_dc"])
        self.assertEqual([], registry["allocated_dc"])
        self.assertEqual(3, registry["next_rs"])

    def test_registry_lives_in_the_bundle(self) -> None:
        """Allocating writes the bundle's own registry and nothing under the controls."""
        with bundle_copy() as root:
            controls_before = {
                path.relative_to(okf.CONTROLS): path.read_bytes()
                for path in okf.CONTROLS.rglob("*")
                if path.is_file()
            }
            before = json.loads((root / "tag-registry.json").read_text(encoding="utf-8"))
            folder = new_open_item(root, "Registry in the bundle")
            after = json.loads((root / "tag-registry.json").read_text(encoding="utf-8"))
            controls_after = {
                path.relative_to(okf.CONTROLS): path.read_bytes()
                for path in okf.CONTROLS.rglob("*")
                if path.is_file()
            }
        tag = okf.item_tag(folder.name)
        self.assertEqual(f"DG-{before['next_rm']:02d}", tag)
        self.assertIn(tag, after["allocated_rm"])
        self.assertEqual(before["next_rm"] + 1, after["next_rm"])
        self.assertEqual(controls_before, controls_after)
        self.assertFalse((okf.CONTROLS / "tag-registry.json").exists())

    def test_a_second_bundle_numbers_its_items_in_its_own_range(self) -> None:
        """A fork's bundle with its own range never issues upstream's numbers."""
        def own_counter(root: Path, low: int, high: Optional[int]) -> None:
            # A bundle's own counter: none of the host bundle's history, its own range, so
            # the test holds whatever range the host repository's bundle carries (a fork's too).
            registry = json.loads((root / "tag-registry.json").read_text(encoding="utf-8"))
            for key in ("rm", "rs", "dc"):
                registry[f"next_{key}"] = low
                registry[f"allocated_{key}"] = []
                registry[f"range_{key}"] = [low, high]
            (root / "tag-registry.json").write_text(json.dumps(registry), encoding="utf-8")

        with bundle_copy() as upstream:
            own_counter(upstream, 1, 4999)
            upstream_tag = okf.item_tag(new_open_item(upstream, "Upstream item").name)
            upstream_range = okf.registry_range(okf.load_registry(upstream), "rm")
        with bundle_copy() as fork:
            own_counter(fork, 5000, None)
            first = okf.item_tag(new_open_item(fork, "Fork item one").name)
            second = okf.item_tag(new_open_item(fork, "Fork item two").name)
        self.assertEqual(["DG-5000", "DG-5001"], [first, second])
        number = int(upstream_tag.split("-")[1])
        self.assertLessEqual(number, upstream_range[1])
        self.assertNotIn(upstream_tag, {first, second})

    def test_a_used_up_or_malformed_range_refuses_to_allocate(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "tag-registry.json").write_text(
                json.dumps({"next_rm": 7, "allocated_rm": [], "range_rm": [5, 7]}),
                encoding="utf-8",
            )
            tag, registry = okf.allocate_tag(root, "DG")
            self.assertEqual("DG-07", tag)
            okf.save_registry(root, registry)
            with self.assertRaisesRegex(RuntimeError, "run from 5 to 7"):
                okf.allocate_tag(root, "DG")
            for bad in ([0, 3], [9, 2], [1], "1-9", [True, 9]):
                (root / "tag-registry.json").write_text(
                    json.dumps({"next_rm": 1, "allocated_rm": [], "range_rm": bad}),
                    encoding="utf-8",
                )
                with self.assertRaisesRegex(ValueError, "range_rm", msg=str(bad)):
                    okf.allocate_tag(root, "DG")

    def test_hook_blocks_in_place_done_flip(self) -> None:
        """An agent must not be able to hand-complete a roadmap item."""
        # The test makes its own open item, so it holds for an empty bundle too.
        with bundle_copy() as root:
            self.check_hook_blocks_in_place_done_flip(root, new_open_item(root) / "item.md")

    def check_hook_blocks_in_place_done_flip(self, root: Path, item: Path) -> None:
        original = item.read_text(encoding="utf-8")
        metadata, body = okf.parse_frontmatter(original)
        assert metadata is not None
        metadata["status"] = "done"
        metadata["timestamp"] = "2030-01-01T00:00:00Z"
        payload = {
            "tool_name": "Write",
            "tool_input": {
                "file_path": str(item),
                "content": okf.render_frontmatter(metadata, body),
            },
        }
        self.assertIn("PROFILE032", {issue.code for issue in okf.hook_pre(root, payload)})
        self.assertEqual(original, item.read_text(encoding="utf-8"))

    def test_hook_rejects_markdown_directly_under_docu(self) -> None:
        payload = {
            "tool_name": "Write",
            "tool_input": {"file_path": str(ROOT / "Docu" / "notes.md"), "content": "# No"},
        }
        self.assertIn("PROFILE034", {issue.code for issue in okf.hook_pre(ROOT, payload)})

    def test_tag_uniqueness_spans_roadmap_roots(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "Roadmap" / "DG-01-active").mkdir(parents=True)
            (root / "Roadmap" / "completed" / "DG-01-shipped").mkdir(parents=True)
            issues = okf.validate_tag_uniqueness(root)
        self.assertIn("PROFILE023", {issue.code for issue in issues})

    def test_increment_insertion_keeps_ascending_order(self) -> None:
        body = f"# Subject\n\n{okf.DELIVERED_HEADING}\n\n{okf.INCREMENT_PLACEHOLDER}\n"
        body = okf.insert_increment(body, "DG-03", "### DG-03 — Third\n\nThird.")
        body = okf.insert_increment(body, "DG-01", "### DG-01 — First\n\nFirst.")
        self.assertNotIn(okf.INCREMENT_PLACEHOLDER, body)
        self.assertEqual(["DG-01", "DG-03"], list(okf.delivered_increments(body)))
        with self.assertRaises(ValueError):
            okf.insert_increment(body, "DG-01", "### DG-01 — Again\n\nAgain.")

    def test_log_append_preserves_newest_first(self) -> None:
        text = "# Log\n\n## 2026-01-02\n\n* Older entry.\n"
        updated = okf.append_log_entry(text, "* New entry.")
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "log.md"
            path.write_text(updated, encoding="utf-8")
            self.assertEqual([], okf.validate_log(Path(temp), path, updated))
        self.assertIn("* New entry.", updated)


class GeneratorIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        # Atlas: the bundle links into the rest of the repository, so the copy sits
        # in a temporary repository whose other entries link to the real checkout.
        repo = Path(self.temp.name) / "repo"
        repo.mkdir()
        for entry in ROOT.parent.iterdir():
            if entry.name not in {ROOT.name, ".git"}:
                (repo / entry.name).symlink_to(entry)
        self.root = repo / ROOT.name
        shutil.copytree(
            ROOT,
            self.root,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".git", ".venv"),
        )
        # The registry, profile and templates sit outside the bundle, so each test
        # allocates tags against a disposable copy, never the real registry.
        controls = Path(self.temp.name) / "controls"
        shutil.copytree(
            CONTROLS,
            controls,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "tests", ".tag-allocation.lock"),
        )
        patcher = unittest.mock.patch.object(okf, "CONTROLS", controls)
        patcher.start()
        self.addCleanup(patcher.stop)
        # Atlas keeps no fixture items of its own, so each test gets a fresh research topic,
        # an item that links it, with a task board, and a follow-on item that links the item.
        self.research_tag = okf.item_tag(
            okf.new_research(self.root, research_namespace("Test research topic")).name
        )
        self.item_dir = okf.new_roadmap(
            self.root,
            argparse.Namespace(
                title="Test delivery item",
                goal="A disposable item for completion tests.",
                why_it_matters="The lifecycle tooling must stay correct.",
                milestone=["Build it.", "Verify it."],
                research=[self.research_tag],
                mcp="in-item",
                slug=None,
            ),
        )
        self.tag = okf.item_tag(self.item_dir.name)
        self.follow_dir = okf.new_roadmap(
            self.root,
            argparse.Namespace(
                title="Test follow-on item",
                goal="A later item that links the delivery item.",
                why_it_matters="Completion must re-point links to a moved item.",
                milestone=[],
                research=[],
                mcp="n/a: no hosted capability",
                slug=None,
            ),
        )
        self.follow_tag = okf.item_tag(self.follow_dir.name)
        follow_item = self.follow_dir / "item.md"
        metadata, body = okf.parse_frontmatter(follow_item.read_text(encoding="utf-8"))
        body += f"\n\nBuilds on [{self.tag}](/Roadmap/{self.item_dir.name}/item.md).\n"
        follow_item.write_text(okf.render_frontmatter(metadata, body), encoding="utf-8")
        board = self.root / "tools" / "agent-plan" / "tasks.json"
        board.parent.mkdir(parents=True)
        board.write_text(
            json.dumps(
                {
                    "roadmap_item": self.tag,
                    "tasks": [
                        {
                            "id": "T1",
                            "title": "Build it",
                            "status": "todo",
                            "inputs": [f"Roadmap/{self.item_dir.name}/item.md"],
                        }
                    ],
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self.temp.cleanup()

    def registry(self) -> dict:
        return okf.load_registry(self.root)

    def test_research_and_roadmap_generation_remain_conformant(self) -> None:
        before = self.registry()
        expected_rs = f"RS-{before['next_rs']:02d}"
        expected_rm = f"DG-{before['next_rm']:02d}"
        research_args = argparse.Namespace(
            title="OKF Compliance",
            objective="Verify the generated research structure.",
            why_now="The template must remain conformant.",
            scope_in="Generated RS structure and metadata.",
            scope_out="External publication.",
            deliverable="A validated research output.",
            success_criteria="Both validation layers pass.",
            slug=None,
        )
        research_path = okf.new_research(self.root, research_args)
        self.assertEqual(f"{expected_rs}-okf-compliance", research_path.name)

        roadmap_args = argparse.Namespace(
            title="Ship OKF Template",
            goal="Deliver the conformant scaffold.",
            why_it_matters="Every generated project needs valid knowledge structure.",
            milestone=["Validate the implementation."],
            research=[okf.item_tag(research_path.name)],
            mcp="in-item",
            slug=None,
        )
        roadmap_path = okf.new_roadmap(self.root, roadmap_args)
        self.assertEqual(f"{expected_rm}-ship-okf-template", roadmap_path.name)

        self.assertEqual([], okf.validate(self.root))
        after = self.registry()
        self.assertEqual(before["allocated_rs"] + [expected_rs], after["allocated_rs"])
        self.assertEqual(before["allocated_rm"] + [expected_rm], after["allocated_rm"])

    def ensure_domains(self) -> None:
        """Create the newer domain roots the way the one-time bootstrap does."""
        (self.root / "Docu").mkdir(exist_ok=True)
        (self.root / "Roadmap" / "completed").mkdir(exist_ok=True)
        okf.sync_indexes(self.root)
        self.assertEqual([], okf.validate(self.root))

    def snapshot(self) -> dict[str, str]:
        digests: dict[str, str] = {}
        for current, dirs, files in os.walk(self.root):
            dirs[:] = [
                name
                for name in dirs
                if name not in {"__pycache__", ".git"} and not name.startswith(".okf-staging-")
            ]
            for name in files:
                path = Path(current) / name
                if name == ".tag-allocation.lock":
                    continue
                digests[str(path.relative_to(self.root))] = hashlib.sha256(
                    path.read_bytes()
                ).hexdigest()
        return digests

    def make_docu(self, title: str = "Test subject") -> str:
        target = okf.new_docu(
            self.root,
            argparse.Namespace(
                title=title,
                subject="The connector plugin SDK: contract, model, helpers.",
                scope_in="The SDK package and its conformance kit.",
                scope_out="Engine internals and connector implementations.",
                code_location=["src/spec/"],
                slug=None,
            ),
        )
        return okf.item_tag(target.name) or target.name

    def finish_task_board(self) -> None:
        board_path = self.root / "tools" / "agent-plan" / "tasks.json"
        board = json.loads(board_path.read_text(encoding="utf-8"))
        for task in board["tasks"]:
            task["status"] = "done"
        board_path.write_text(json.dumps(board, indent=2) + "\n", encoding="utf-8")

    def finish_steps(self, directory: Path) -> None:
        """Tick every step of an item, the way its builder does as each one finishes."""
        item = directory / "item.md"
        ticked, _ = okf.tick_open_steps(item.read_text(encoding="utf-8"))
        item.write_text(ticked + "\n", encoding="utf-8")

    def finish_work(self) -> None:
        self.finish_task_board()
        self.finish_steps(self.item_dir)

    def completion_args(self, **overrides: object) -> argparse.Namespace:
        defaults = dict(
            tag=self.tag,
            docu=["DC-01"],
            shipped="The test delivery.",
            deviation=[],
            gap=[],
            code_path=["packages/"],
            summary=None,
            tasks_file=[],
            no_task_board=False,
            docu_status="current",
            require_clean_tree=False,
            scan_root=None,
            no_scan=True,
            strict_references=False,
        )
        defaults.update(overrides)
        return argparse.Namespace(**defaults)

    def test_new_docu_generates_conformant_documentation(self) -> None:
        self.ensure_domains()
        before = self.registry()
        tag = self.make_docu()
        self.assertEqual(f"DC-{before['next_dc']:02d}", tag)
        self.assertEqual([], okf.validate(self.root))
        self.assertEqual(before["allocated_dc"] + [tag], self.registry()["allocated_dc"])

    def test_status_names_open_items_whose_milestones_are_all_ticked(self) -> None:
        item = self.item_dir / "item.md"
        self.assertNotIn(self.tag, okf.ready_to_retire(self.root))

        ticked, _ = okf.tick_open_steps(item.read_text(encoding="utf-8"))
        item.write_text(ticked, encoding="utf-8")
        self.assertIn(self.tag, okf.ready_to_retire(self.root))
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            okf.status(self.root)
        ready_line = next(
            line for line in output.getvalue().splitlines() if line.startswith("Ready to retire")
        )
        self.assertIn(self.tag, ready_line)

        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        self.assertNotIn(self.tag, okf.ready_to_retire(self.root))

    def test_new_roadmap_rejects_bad_mcp_disposition(self) -> None:
        for value in (None, "maybe", "follow-up DG-99999"):
            with self.assertRaises(ValueError):
                okf.new_roadmap(
                    self.root,
                    argparse.Namespace(
                        title="Bad mcp",
                        goal="g",
                        why_it_matters="w",
                        milestone=[],
                        research=[],
                        mcp=value,
                        slug=None,
                    ),
                )

    def test_complete_roadmap_refuses_unset_or_dangling_mcp_disposition(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        item_path = self.item_dir / "item.md"
        original = item_path.read_text(encoding="utf-8")
        metadata, body = okf.parse_frontmatter(original)
        for value in (None, "follow-up DG-99999"):
            changed = dict(metadata)
            changed.pop("mcp", None)
            if value:
                changed["mcp"] = value
            item_path.write_text(okf.render_frontmatter(changed, body), encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "refusing to complete .*mcp"):
                okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
            self.assertTrue(self.item_dir.exists())

    def test_complete_roadmap_moves_item_and_records_increment(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        result = okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))

        source = self.item_dir
        destination = self.root / "Roadmap" / "completed" / self.item_dir.name
        self.assertFalse(source.exists())
        self.assertTrue(destination.is_dir())
        self.assertEqual(destination, result.destination)

        item = okf.concept_metadata(destination / "item.md")
        self.assertEqual("done", item["status"])
        self.assertNotIn("- [ ] ", (destination / "item.md").read_text(encoding="utf-8"))
        # Every step was ticked as it finished; retire had nothing left to tick.
        self.assertEqual(0, result.milestones_ticked)

        doc_path = next((self.root / "Docu").glob(f"{docu_tag}-*/doc.md"))
        doc_body = doc_path.read_text(encoding="utf-8")
        self.assertIn(f"### {self.tag}", doc_body)
        self.assertIn(f"/Roadmap/completed/{self.item_dir.name}/item.md", doc_body)
        self.assertEqual("current", okf.concept_metadata(doc_path)["status"])

        roadmap = (self.root / "Roadmap" / "roadmap.md").read_text(encoding="utf-8")
        self.assertIn(f"completed/{self.item_dir.name}/item.md", roadmap)
        self.assertIn(
            self.item_dir.name,
            (self.root / "Roadmap" / "completed" / "index.md").read_text(encoding="utf-8"),
        )
        self.assertEqual([], okf.validate(self.root))

    def test_complete_roadmap_repoints_bundle_links_to_the_new_path(self) -> None:
        """A later roadmap item links the MVP; the move must not break it."""
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        follow_on = self.follow_dir / "item.md"
        before = okf.concept_metadata(follow_on)["timestamp"]
        self.assertIn(f"/Roadmap/{self.item_dir.name}/item.md", follow_on.read_text())

        result = okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))

        text = follow_on.read_text(encoding="utf-8")
        self.assertIn(f"/Roadmap/completed/{self.item_dir.name}/item.md", text)
        self.assertNotIn(f"](/Roadmap/{self.item_dir.name}/", text)
        self.assertNotEqual(before, okf.concept_metadata(follow_on)["timestamp"])
        self.assertIn(
            f"Roadmap/{self.follow_dir.name}/item.md", result.repointed
        )
        self.assertEqual([], okf.validate(self.root))

    def test_complete_roadmap_skips_an_empty_link_elsewhere_in_the_bundle(self) -> None:
        """A note quoting `![bg]()` (an empty target) must not stop the move."""
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        follow_on = self.follow_dir / "item.md"
        follow_on.write_text(
            follow_on.read_text(encoding="utf-8") + "\nMarp syntax: `![bg]()` and `[x]( )`.\n",
            encoding="utf-8",
        )
        self.assertIsNone(okf.resolve_link(self.root, follow_on, ""))
        self.assertIsNone(okf.resolve_link(self.root, follow_on, "   "))

        okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))

        self.assertTrue((self.root / "Roadmap" / "completed" / self.item_dir.name).is_dir())
        self.assertIn("`![bg]()`", follow_on.read_text(encoding="utf-8"))

    def test_complete_roadmap_keeps_the_moved_items_own_relative_links(self) -> None:
        """The item moves one folder deeper; its ../ links must still resolve."""
        item = self.item_dir / "item.md"
        metadata, body = okf.parse_frontmatter(item.read_text(encoding="utf-8"))
        body += (
            "\n\nSee [the plan](../plans/current.md), "
            f"[the follow-on](../{self.follow_dir.name}/item.md#goal), "
            "[the readme](../../../README.md) and [the log](log.md).\n"
        )
        item.write_text(okf.render_frontmatter(metadata, body), encoding="utf-8")
        log = self.item_dir / "log.md"
        log.write_text(
            log.read_text(encoding="utf-8") + "\n* Planned in [the plan](../plans/current.md).\n",
            encoding="utf-8",
        )
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()

        okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))

        destination = self.root / "Roadmap" / "completed" / self.item_dir.name
        text = (destination / "item.md").read_text(encoding="utf-8")
        self.assertIn("](../../plans/current.md)", text)
        self.assertIn(f"](../../{self.follow_dir.name}/item.md#goal)", text)
        self.assertIn("](../../../../README.md)", text)
        self.assertIn("](log.md)", text)
        self.assertIn(
            "](../../plans/current.md)", (destination / "log.md").read_text(encoding="utf-8")
        )
        self.assertEqual([], okf.validate(self.root))

    def append_to_item(self, directory: Path, text: str) -> None:
        item = directory / "item.md"
        item.write_text(item.read_text(encoding="utf-8").rstrip("\n") + "\n" + text, encoding="utf-8")

    def assert_retire_refused(self, docu_tag: str, *expected: str) -> None:
        before = self.snapshot()
        with self.assertRaises(RuntimeError) as caught:
            okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        message = str(caught.exception)
        self.assertIn(f"refusing to complete {self.tag}", message)
        for fragment in expected:
            self.assertIn(fragment, message)
        self.assertEqual(before, self.snapshot())

    def test_complete_roadmap_refuses_open_milestones_and_names_each(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_task_board()
        self.assert_retire_refused(
            docu_tag,
            "2 step(s) are neither finished nor accounted for",
            "item.md:",
            "open: - [ ] Build it.",
            "open: - [ ] Verify it.",
        )

    def test_complete_roadmap_refuses_an_open_box_outside_the_milestones(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        self.append_to_item(
            self.item_dir, "\n## Steps and checks\n\n- [ ] Screenshot set in light and dark.\n"
        )
        self.assert_retire_refused(docu_tag, "open: - [ ] Screenshot set in light and dark.")

    def test_complete_roadmap_refuses_a_move_that_goes_nowhere(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        retired_dir = new_open_item(self.root, "Already finished elsewhere")
        retired_tag = okf.item_tag(retired_dir.name)
        self.append_to_item(retired_dir, f"- [x] Export, moved here from {self.tag}.\n")
        self.finish_steps(retired_dir)
        okf.complete_roadmap(self.root, self.completion_args(tag=retired_tag, docu=[docu_tag], no_task_board=True))
        cases = (
            ("- [ ] Export moved to a follow-up item.", "names no DG item"),
            ("- [ ] Export moved to DG-99999.", "DG-99999 is not an item of this bundle"),
            (
                f"- [ ] Export moved to {self.follow_tag}.",
                f"{self.follow_tag} has no tick-box line naming {self.tag}",
            ),
            (f"- [ ] Export moved to {retired_tag}.", f"{retired_tag} is already retired"),
            # Rewording and ticking is no way around the rule.
            (
                f"- [x] Export moved to {self.follow_tag}.",
                f"{self.follow_tag} has no tick-box line naming {self.tag}",
            ),
        )
        item = self.item_dir / "item.md"
        original = item.read_text(encoding="utf-8")
        for step, problem in cases:
            with self.subTest(step=step):
                item.write_text(original, encoding="utf-8")
                self.append_to_item(self.item_dir, step + "\n")
                self.assert_retire_refused(docu_tag, f"{problem}: {step}")

    def test_complete_roadmap_ticks_a_move_to_an_open_item_that_names_it_back(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        self.append_to_item(self.item_dir, f"- [ ] Export moved to {self.follow_tag} (2026-12-21).\n")
        self.append_to_item(self.follow_dir, f"- [ ] Export (moved from {self.tag}).\n")
        result = okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        self.assertEqual(1, result.milestones_ticked)
        text = (result.destination / "item.md").read_text(encoding="utf-8")
        self.assertIn(f"- [x] Export moved to {self.follow_tag} (2026-12-21).", text)
        self.assertEqual([], okf.validate(self.root))

    def test_complete_roadmap_needs_a_dated_owner_decision_for_a_dropped_step(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        item = self.item_dir / "item.md"
        original = item.read_text(encoding="utf-8")
        for step in ("- [ ] Export dropped.", "- [ ] Export dropped by the owner."):
            with self.subTest(step=step):
                item.write_text(original, encoding="utf-8")
                self.append_to_item(self.item_dir, step + "\n")
                self.assert_retire_refused(docu_tag, f"open: {step}")
        item.write_text(original, encoding="utf-8")
        self.append_to_item(self.item_dir, "- [ ] Export dropped (owner decision 2026-12-21).\n")
        result = okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        self.assertEqual(1, result.milestones_ticked)

    def test_complete_roadmap_ignores_tick_boxes_in_fenced_code(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        self.append_to_item(self.item_dir, "\n```markdown\n- [ ] An example box, not a step.\n```\n")
        okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        text = (
            self.root / "Roadmap" / "completed" / self.item_dir.name / "item.md"
        ).read_text(encoding="utf-8")
        self.assertIn("- [ ] An example box, not a step.", text)

    def test_validate_reports_a_move_in_an_open_item_that_goes_nowhere(self) -> None:
        self.ensure_domains()
        self.append_to_item(self.item_dir, f"- [x] Export moved to {self.follow_tag}.\n")
        issues = [issue for issue in okf.validate(self.root) if issue.code == "PROFILE043"]
        self.assertEqual(1, len(issues))
        self.assertIn(f"{self.follow_tag} has no tick-box line naming {self.tag}", issues[0].message)
        self.assertTrue(issues[0].path.endswith(f"{self.item_dir.name}/item.md"))

        self.append_to_item(self.follow_dir, f"- [ ] Export (moved from {self.tag}).\n")
        self.assertEqual([], okf.validate(self.root))

    def test_words_that_are_not_a_move_are_not_checked_as_one(self) -> None:
        for step in (
            '- [x] Stage moves write history entry "Moved to Testing".',
            "- [x] Down enters a detour, otherwise moves to the next sibling detour.",
            "- [x] Restorable deletions say Move to Trash in title and button.",
            "- [x] The job saves one revision, summary `Rows moved to a table`.",
            f"- [x] Narrower deployer role (moved from {self.follow_tag}).",
            "- [x] A rejected or withdrawn draft can be moved to Trash.",
            "- [x] Project updates say when a project moved to Released.",
        ):
            with self.subTest(step=step):
                self.assertFalse(okf.is_moved_step(step))
        for step in (
            "- [ ] Recording: moved to DG-456 (pilot acceptance).",
            "- [x] The owner's look at the results move to DG-456 (pilot acceptance).",
            "- [x] Owner inbox entries (email moved to a follow-up item, owner decision 2026-10-15).",
            "- [x] Not met; moved to the product page redesign (DG-257).",
        ):
            with self.subTest(step=step):
                self.assertTrue(okf.is_moved_step(step))

    def test_keep_milestones_is_gone(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            okf.build_parser().parse_args(
                ["complete-roadmap", "--tag", self.tag, "--docu", "DC-01", "--shipped", "x",
                 "--keep-milestones"]
            )

    def test_complete_roadmap_refuses_while_tasks_pending(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_steps(self.item_dir)
        before = self.snapshot()
        with self.assertRaisesRegex(RuntimeError, "task board is not finished"):
            okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        self.assertEqual(before, self.snapshot())

    def test_complete_roadmap_requires_a_task_board_or_an_explicit_waiver(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_steps(self.follow_dir)
        with self.assertRaisesRegex(
            RuntimeError, f"no task board declares roadmap_item {self.follow_tag}"
        ):
            okf.complete_roadmap(
                self.root, self.completion_args(tag=self.follow_tag, docu=[docu_tag])
            )

    def test_complete_roadmap_rolls_back_on_late_failure(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        for target, patch in (
            ("sync_master_roadmap", RuntimeError("boom")),
            ("validate", None),
        ):
            with self.subTest(failure=target):
                before = self.snapshot()
                if patch is None:
                    fake = [okf.Issue("profile", "PROFILE999", "x", "injected")]
                    context = unittest.mock.patch.object(okf, target, return_value=fake)
                else:
                    context = unittest.mock.patch.object(okf, target, side_effect=patch)
                with context:
                    with self.assertRaises(RuntimeError):
                        okf.complete_roadmap(
                            self.root, self.completion_args(docu=[docu_tag])
                        )
                self.assertEqual(before, self.snapshot())

    def test_complete_roadmap_is_idempotent_guarded(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        after = self.snapshot()
        with self.assertRaisesRegex(RuntimeError, "already completed"):
            okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        self.assertEqual(after, self.snapshot())

    def test_check_references_is_inert_for_an_item_that_has_not_moved(self) -> None:
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = okf.check_references(
                self.root, argparse.Namespace(tag=self.follow_tag, scan_root=None)
            )
        self.assertEqual(0, code)
        self.assertIn("has not been completed", buffer.getvalue())

    def test_check_references_reports_after_a_completion(self) -> None:
        self.ensure_domains()
        docu_tag = self.make_docu()
        self.finish_work()
        okf.complete_roadmap(self.root, self.completion_args(docu=[docu_tag]))
        buffer = io.StringIO()
        with contextlib.redirect_stderr(buffer):
            code = okf.check_references(
                self.root, argparse.Namespace(tag=self.tag, scan_root=str(self.root))
            )
        # The task board still names the old path, and the tool must not fix it.
        self.assertEqual(3, code)
        self.assertIn("tasks.json", buffer.getvalue())

    def test_stale_reference_report_finds_outside_root_paths(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp)
            bundle = repo / "planning"
            (bundle / "Roadmap" / "completed" / "DG-01-x").mkdir(parents=True)
            (repo / "README.md").write_text(
                "See planning/Roadmap/DG-01-x/plan.md for the plan.\n"
                "Already moved: planning/Roadmap/completed/DG-01-x/plan.md\n",
                encoding="utf-8",
            )
            before = {
                path: path.read_bytes() for path in repo.rglob("*") if path.is_file()
            }
            stale = okf.stale_reference_report(
                bundle, "Roadmap/DG-01-x", "Roadmap/completed/DG-01-x", repo
            )
            after = {path: path.read_bytes() for path in repo.rglob("*") if path.is_file()}
        self.assertEqual(before, after)
        self.assertEqual(1, len(stale))
        self.assertIn("planning/Roadmap/completed/DG-01-x/plan.md", stale[0].suggestion)


if __name__ == "__main__":
    unittest.main()
