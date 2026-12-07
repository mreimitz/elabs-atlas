"""A reviewed correction must fail when its pinned source identity changes."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from map_boundary_corrections import correction_index, iso2, world_index


class BoundaryViewpointTest(unittest.TestCase):
    def test_france_and_norway_use_exceptional_iso_codes(self):
        for code in ("FR", "NO"):
            with self.subTest(code=code):
                self.assertEqual(iso2({"ISO_A2": "-99", "ISO_A2_EH": code}), code)

    def test_iso_world_separates_territories_without_replacing_country(self):
        features = [
            {
                "properties": {
                    "ADM0_A3": "FRA",
                    "GU_A3": "FRA",
                    "ISO_A2": "-99",
                    "ISO_A2_EH": "FR",
                }
            },
            {
                "properties": {
                    "ADM0_A3": "FRA",
                    "GU_A3": "GUF",
                    "ISO_A2": "FR-973",
                    "ISO_A2_EH": "GF",
                }
            },
            {
                "properties": {
                    "ADM0_A3": "NOR",
                    "GU_A3": "NOW",
                    "ISO_A2": "NO",
                    "ISO_A2_EH": "NO",
                }
            },
            {
                "properties": {
                    "ADM0_A3": "NOR",
                    "GU_A3": "SJM",
                    "ISO_A2": "SJ",
                    "ISO_A2_EH": "SJ",
                }
            },
        ]
        viewpoint = {"idField": "GU_A3", "idOverrides": {"NOW": "NOR"}}
        self.assertEqual(
            {
                key: iso2(feature)
                for key, feature in world_index(features, viewpoint).items()
            },
            {"FRA": "FR", "GUF": "GF", "NOR": "NO", "SJM": "SJ"},
        )
        viewpoint["idField"] = "ADM0_A3"
        with self.assertRaisesRegex(ValueError, "Duplicate world feature ID FRA"):
            world_index(features, viewpoint)


class BoundaryCorrectionsTest(unittest.TestCase):
    def setUp(self):
        self.features = {
            "MOZ-5854": {
                "adm0_a3": "MOZ",
                "iso_3166_2": "MZ-L",
                "name": "Maputo",
                "name_en": "Maputo",
            }
        }
        self.row = {
            "country": "MOZ",
            "sourceId": "MOZ-5854",
            "expectedCode": "MZ-L",
            "expectedName": "Maputo",
            "target": "MZ-MPM",
            "reason": "The source geoname identifies the capital city.",
        }
        self.data = {
            "features": [self.row],
            "supplements": [],
            "replace": [],
            "hold": [],
            "missing": [],
        }

    def test_checks_pinned_identity(self):
        self.assertEqual(
            correction_index(self.data, self.features, {})["features"]["MOZ-5854"],
            self.row,
        )
        for field, next_value in [
            ("iso_3166_2", "MZ-MPM"),
            ("name_en", "Maputo Province"),
            ("adm0_a3", "OTHER"),
        ]:
            with self.subTest(field=field):
                changed = {"MOZ-5854": {**self.features["MOZ-5854"], field: next_value}}
                with self.assertRaisesRegex(ValueError, "Stale region correction"):
                    correction_index(self.data, changed, {})
        with self.assertRaisesRegex(ValueError, "Stale region correction"):
            correction_index(self.data, {}, {})

    def test_whole_layer_exception_requires_current_source_count(self):
        self.data["hold"].append(
            {
                "country": "MOZ",
                "expectedSourceCount": 2,
                "reason": "Example of a superseded decision as inputs change.",
            }
        )
        with self.assertRaisesRegex(ValueError, "Stale hold correction for MOZ"):
            correction_index(self.data, self.features, {})


if __name__ == "__main__":
    unittest.main()
