# Edition repository: the declaration

An edition is an organization's own build of Atlas: a pack plus a declaration that pins one released Atlas. This page is the proposed contract C2 for the declaration file and its check; it becomes the current contract when DG-393 completes. The check below is implemented. The Dockerfile, deploy folders and the build steps after step 1 are still planned (DG-393, later milestones).

## Where the template lives

`edition-template/` in this repository is the template. An organization copies it, replaces the values and adds its pack as `pack/<id>/`. It holds no Atlas source. `atlas.edition.json` and `atlas.edition.schema.json` are the files of this contract.

## `atlas.edition.json`

Schema: `edition-template/atlas.edition.schema.json`. No other keys are allowed.

| Key             | Required | Meaning                                                                   |
| --------------- | -------- | ------------------------------------------------------------------------- |
| `edition`       | yes      | The edition's ID; equals the pack ID.                                     |
| `version`       | yes      | The edition's own semantic version.                                       |
| `atlas.version` | yes      | The exact Atlas release the edition builds from, for example `1.4.2`.     |
| `atlas.builder` | yes      | The builder image, `name:tag@sha256:<64 hex>`. The digest is what builds. |
| `atlas.runtime` | yes      | The runtime base image, `name:tag@sha256:<64 hex>`.                       |
| `pack`          | yes      | Path of the pack folder, `pack/<id>`.                                     |
| `image`         | yes      | The edition image's name without tag.                                     |
| `targets`       | no       | The deploy folders that exist, for example `["compose"]`.                 |

## `atlas pack check --edition <path> [--manifest <file>]`

Step 1 of the edition build. `<path>` is the edition repository's folder (or its `atlas.edition.json`). It never uses the network. Exit 0 valid, 1 a problem, 2 wrong usage (`--manifest` without `--edition`, or `--edition` with `--pack`).

It refuses, one line per problem, naming the file, the key and the value:

| Problem                                                                                  | Line names                                                |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Declaration missing, not JSON, a required key missing, an unknown key, a malformed value | the key (`atlas.builder`) and, for a bad value, the value |
| `edition` differs from the pack folder name                                              | both                                                      |
| `pack/<id>/pack.json` missing or not a valid pack                                        | the pack file and the pack loader's message               |
| `atlas.version` outside the pack's `atlas` range                                         | `atlas`, the range and the version                        |
| A `deploy`, `local` or `guard` key in the pack                                           | that key                                                  |
| With `--manifest`: a builder or runtime digest differing from the release manifest       | `atlas.builder` or `atlas.runtime`, both digests          |
| With `--manifest`: `atlas.version` differing from the manifest's `version`               | both versions                                             |
| With `--manifest`: a manifest without an `atlas-builder` digest                          | `atlas.builder`                                           |

`--manifest` is the release manifest of that Atlas version (`docs/release-artifacts.md`, "Release manifest"), read from a file. Without it the digests are checked for shape only and the command prints `digests not compared`. The check does not pull or inspect any image.
