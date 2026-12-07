---
type: "Research Note"
title: "Boundary data for map charts"
description: "Compare Natural Earth, geoBoundaries and national boundary datasets for licence, first-level coverage, outline fit and size."
tags: ["research", "note", "RS-42", "DG-566"]
timestamp: "2026-12-07T19:05:00Z"
status: "draft"
---

# Boundary data for map charts

## First release

Use Natural Earth v5.1.2 alone and identify countries where regional boundaries are unavailable. Its public-domain terms permit copying, redistribution and modification. Credit it as “Made with Natural Earth”. Pin the source tag and input checksums, regenerate the country files when updating, and review coverage and outlines before publishing a replacement set.

The de facto preview has 258 world features and 125 country files (8.73 MB raw, 2.96 MB compressed). The Natural Earth ISO preview has 249 world features and 120 country files (6.93 MB raw, 2.30 MB compressed). The ISO preview withholds some regional files whose outlines would conflict with its world view. The owner’s disputed-border choice remains open.

## Alternatives

- **geoBoundaries gbOpen.** Country files have individual licences and source dates. The catalogue covered 73 of the 80 entries in the de facto audit whose first-level regions could not be verified. Thirty-three carried ODbL terms and four carried CC BY-SA terms, which rule out repackaging under this project's conditions. Of the remaining 36, 14 matched the reference codes or names mechanically. Independent checks confirmed the published source terms and current counts for Afghanistan, Bangladesh and Chad. These three add 126 kB raw or 37 kB gzipped after simplification, and their outlines still differ from Natural Earth. Attribute the publisher and original source where the licence requires it.
- **National agencies and OCHA Common Operational Datasets.** Among the seven cases below, Estonia and Kenya have complete, current first-level polygons and confirmed permissive terms. Their two simplified files add about 169 kB raw or 54 kB gzipped before attribution metadata. Both remain candidates for later country files, with independent outlines and source-specific credits.
- **GADM.** Its published terms require prior permission for redistribution or commercial use.

## Country checks

“Gap” is the part of the Natural Earth world polygon outside the regional union. “Beyond” is the part of the regional union outside the world polygon. Both use the world polygon's area as the denominator. Sizes are rounded and measured after 500 m regional simplification. Outline differences include coastlines, inland water and offshore administrative areas.

| Country | geoBoundaries result | National agency or OCHA result | Size and outline fit |
| --- | --- | --- | --- |
| Norway | Eleven pre-reform counties, CC BY 4.0. | Kartverket supplies 15 current mainland counties under CC BY 4.0. Seven current national numbers are missing from the pinned ISO references. The release excludes Svalbard and Jan Mayen. | 51 kB raw, 15 kB gzip. 17.22% gap and 45.42% beyond. |
| Vietnam | Sixty-four older units, marked public domain. | OCHA COD-AB v02 supplies 34 post-reform units under CC BY 3.0 IGO. Its location codes do not provide a complete current ISO mapping. | 249 kB raw, 83 kB gzip. 2.86% gap and 4.55% beyond. |
| Kenya | Forty-seven ISO matches. The catalogue marks the shapes public domain, and the original source metadata did not confirm redistribution terms. | The IEBC release via OCHA COD-AB v01 supplies all 47 ISO counties under CC BY 3.0 IGO. The Constitution confirms Nairobi City as the name behind the source's Nairobi label. | 114 kB raw, 37 kB gzip. 0.99% gap and 1.89% beyond. |
| Kazakhstan | Sixteen older shapes, ODbL. | National statistics confirm 17 regions and three cities of republic significance. The OCHA candidate traces its geometry to OpenStreetMap and the share-alike terms rule it out. | No measured admissible file. |
| Latvia | Pre-merger snapshot with a duplicated code, CC BY 4.0. | The government’s CC0 release has all 42 current units. Both pinned ISO references still list Varakļāni, which merged into Madona. | 82 kB raw, 24 kB gzip. 2.95% gap and 2.46% beyond. |
| Estonia | Pre-reform shapes, ODbL. | The Estonian Land and Spatial Development Board grants commercial use, modification and redistribution with source credit. All 15 counties match the ISO list, and the Lihula test point falls in Pärnu. | 56 kB raw, 17 kB gzip. 7.42% gap and 4.04% beyond. |
| Burkina Faso | Thirteen pre-reform regions, CC BY 4.0. | OCHA COD-AB v03 supplies 17 post-reform regions under CC BY 3.0 IGO. The updated set has no confirmed complete ISO mapping. | 83 kB raw, 26 kB gzip. 1.26% gap and 1.53% beyond. |

If either candidate is added, keep the publisher, source date, terms and simplification notice with the country file. Place the credit beneath each chart so it also survives publication and print. Keep the source manifests, detailed archive checksums and measurements in local review evidence under `.local/evidence/DG-566/supplement-sources/`.

# Citations

- Natural Earth release, terms and disputed-boundary policy. [Pinned vector release](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2) · [Terms of use](https://www.naturalearthdata.com/about/terms-of-use/) · [Disputed boundaries policy](https://www.naturalearthdata.com/about/disputed-boundaries-policy/)
- geoBoundaries and the relevant attribution and share-alike terms. [Publisher catalogue](https://www.geoboundaries.org/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode.en) · [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/legalcode.en) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)
- National publisher data and use terms. [Kartverket terms](https://www.kartverket.no/en/api-and-data/terms-of-use) · [Estonian Land and Spatial Development Board terms](https://geoportaal.maaruum.ee/opendata-licence) · [Latvian open data register](https://data.gov.lv/dati/api/3/action/package_show?id=atr) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/legalcode.en)
- OCHA COD-AB metadata and use terms. [Vietnam](https://data.humdata.org/api/3/action/package_show?id=cod-ab-vnm) · [Kenya](https://data.humdata.org/api/3/action/package_show?id=cod-ab-ken) · [Kazakhstan](https://data.humdata.org/api/3/action/package_show?id=cod-ab-kaz) · [Burkina Faso](https://data.humdata.org/api/3/action/package_show?id=cod-ab-bfa) · [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/legalcode)
- [GADM licence](https://www.gadm.org/license.html)
