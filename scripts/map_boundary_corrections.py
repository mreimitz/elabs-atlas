"""Validate recorded map corrections against the pinned inputs."""

import re
from collections import defaultdict


def clean_code(value, length):
    return value if value and re.fullmatch(f"[A-Z]{{{length}}}", value) else None


def iso2(properties):
    return clean_code(properties["ISO_A2_EH"], 2) or clean_code(properties["ISO_A2"], 2)


def world_id(properties, viewpoint):
    source_id = properties[viewpoint["idField"]]
    return viewpoint["idOverrides"].get(source_id, source_id)


def world_index(features, viewpoint):
    index = {}
    source_ids = set()
    for feature in features:
        properties = feature["properties"]
        source_ids.add(properties[viewpoint["idField"]])
        key = world_id(properties, viewpoint)
        if key in index:
            raise ValueError(f"Duplicate world feature ID {key}.")
        index[key] = properties
    unknown_ids = viewpoint["idOverrides"].keys() - source_ids
    if unknown_ids:
        raise ValueError(f"Stale world ID overrides: {sorted(unknown_ids)}.")
    return index


def checked_source(rows, sources, feature_type):
    for row in rows:
        source = sources.get(row["sourceId"])
        if feature_type == "region":
            identity = source and (
                source["iso_3166_2"],
                source["name_en"] or source["name"],
                source["adm0_a3"],
            )
            expected = (row["expectedCode"], row["expectedName"], row["country"])
        else:
            identity = source and (source["ISO_A2"], source["NAME"])
            expected = (row["expectedCode"], row["expectedName"])
        if identity != expected or not row.get("reason"):
            raise ValueError(f"Stale {feature_type} correction for {row['sourceId']}.")
        yield row


def correction_index(data, regions, map_units):
    corrections = {
        "features": {},
        "supplements": defaultdict(list),
        "replace": {},
        "hold": {},
        "missing": defaultdict(dict),
    }
    for row in checked_source(data["features"], regions, "region"):
        if row["sourceId"] in corrections["features"]:
            raise ValueError(f"Duplicate region correction for {row['sourceId']}.")
        corrections["features"][row["sourceId"]] = row
    for row in checked_source(data["supplements"], map_units, "map unit"):
        corrections["supplements"][row["country"]].append(row)

    counts = defaultdict(int)
    for props in regions.values():
        counts[props["adm0_a3"]] += 1
    for kind in ("replace", "hold"):
        for row in data[kind]:
            country = row["country"]
            if counts[country] != row["expectedSourceCount"] or not row.get("reason"):
                raise ValueError(f"Stale {kind} correction for {country}.")
            corrections[kind][country] = row["reason"]
    for row in data["missing"]:
        if not row.get("reason"):
            raise ValueError(f"Missing coverage explanation for {row['target']}.")
        corrections["missing"][row["country"]][row["target"]] = row["reason"]
    return corrections
