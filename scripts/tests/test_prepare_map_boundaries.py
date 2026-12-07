"""Exercise the generator's output with small, pinned boundary fixtures."""

import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location(
    "prepare_map_boundaries", SCRIPTS / "prepare-map-boundaries.py"
)
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)

SQUARE = {
    "type": "Polygon",
    "coordinates": [[[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]],
}


def feature(properties):
    return {"type": "Feature", "properties": properties, "geometry": SQUARE}


class PrepareMapBoundariesTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.output = self.root / "layers"
        self.features = {
            "world.json": [
                feature(
                    {
                        "ADM0_A3": a3,
                        "ISO_A2": a2,
                        "ISO_A2_EH": a2,
                        "ISO_A3": a3,
                        "ISO_A3_EH": a3,
                        "NAME": name,
                        "NAME_EN": name,
                        "TYPE": "Country",
                        "NOTE_BRK": "-99",
                    }
                )
                for a2, a3, name in [
                    ("AA", "AAA", "First country"),
                    ("BB", "BBB", "Second country"),
                ]
            ],
            "regions.json": [
                feature(
                    {
                        "adm0_a3": a3,
                        "adm1_code": a3 + "-1",
                        "iso_3166_2": a2 + "-1",
                        "name": "First region",
                        "name_en": "First region",
                        "note": "-99",
                    }
                )
                for a2, a3 in [("AA", "AAA"), ("BB", "BBB")]
            ],
            "units.json": [],
        }
        hashes = {
            file: self.write_json(file, {"features": features})
            for file, features in self.features.items()
        }
        geometry = {
            "regions": ("regions.json", hashes["regions.json"], "", "500m"),
            "map_units": ("units.json", hashes["units.json"], "", "500m"),
        }
        references = {
            "iso3166-2.json": self.write_json(
                "iso3166-2.json",
                {
                    a2: {
                        a2 + "-1": {
                            "parentCode": None,
                            "name": "First region",
                            "type": "Region",
                        }
                    }
                    for a2 in ("AA", "BB")
                },
            ),
            "iso_3166-2-debian.json": self.write_json(
                "iso_3166-2-debian.json",
                {"3166-2": [{"code": a2 + "-1"} for a2 in ("AA", "BB")]},
            ),
            "iso-3166-2-LICENSE": self.write_json("iso-3166-2-LICENSE", "Fixture"),
        }
        self.write_json(
            "viewpoints.json",
            {
                "mock": {
                    "worldFile": "world.json",
                    "sha256": hashes["world.json"],
                    "name": "Fixture",
                    "idField": "ADM0_A3",
                    "idOverrides": {},
                    "regionalHolds": {},
                }
            },
        )
        self.addCleanup(patch.stopall)
        patch.object(prepare, "GEOMETRY", geometry).start()
        patch.object(prepare, "REFERENCE_HASHES", references).start()
        patch.object(prepare.subprocess, "check_output", return_value="0.8.21").start()
        patch.object(
            prepare,
            "simplify",
            side_effect=lambda _binary, _src, _temp, file, _fields, _tolerance: (
                self.features[file]
            ),
        ).start()

    def write_json(self, filename, data):
        content = json.dumps(data).encode()
        (self.root / filename).write_bytes(content)
        return hashlib.sha256(content).hexdigest()

    def generate(self, corrections=(), audit=None):
        self.write_json(
            "corrections.json",
            {
                "features": list(corrections),
                "supplements": [],
                "replace": [],
                "hold": [],
                "missing": [],
            },
        )
        args = [
            str(SCRIPTS / "prepare-map-boundaries.py"),
            str(self.root),
            str(self.output),
            "--view",
            "mock",
            "--viewpoints",
            str(self.root / "viewpoints.json"),
            "--corrections",
            str(self.root / "corrections.json"),
        ]
        if audit:
            args += ["--audit", str(audit)]
        with patch.object(sys, "argv", args):
            prepare.main()

    def test_failed_generation_leaves_no_partial_layer_directory_and_can_retry(self):
        stale = {
            "sourceId": "BBB-1",
            "expectedCode": "BB-1",
            "expectedName": "First region",
            "country": "BBB",
            "target": "BB-2",
            "reason": "A stale target in the second country.",
        }
        with self.assertRaisesRegex(ValueError, "Stale ISO target BB-2"):
            self.generate(corrections=[stale])
        self.assertFalse(self.output.exists())
        self.generate(audit=self.output / "coverage.csv")
        self.assertEqual(
            {file.name for file in self.output.iterdir()},
            {"world.json", "AAA.json", "BBB.json", "coverage.csv"},
        )

    def test_failed_audit_write_does_not_publish_layers(self):
        with self.assertRaises(FileNotFoundError):
            self.generate(audit=self.root / "missing" / "coverage.csv")
        self.assertFalse(self.output.exists())

    def test_audit_cannot_replace_a_generated_layer(self):
        with self.assertRaises(FileExistsError):
            self.generate(audit=self.output / "world.json")
        self.assertFalse(self.output.exists())

    def test_existing_output_is_preserved(self):
        self.output.mkdir()
        (self.output / "world.json").write_text("previous candidate")
        with self.assertRaises(FileExistsError):
            self.generate()
        self.assertEqual((self.output / "world.json").read_text(), "previous candidate")


if __name__ == "__main__":
    unittest.main()
