/** Immutable release-1.1.0 source closure (DG-358); changes require compatibility review.
 * Ordinary records hash exact UTF-8 bytes. The self-record zeroes every 64-hex digest
 * in this module before hashing to avoid a self-referential hash. Package checksums
 * independently bind the exact manifest bytes. These pins are not signatures.
 */
export const SOURCE_PINS = Object.freeze({
  "server/managed/svg-contract.mjs": {
    source: "server/managed/svg-contract.mjs",
    sha256: "205420eceec26356173c85c34e289b342926ae06985c80912ba0660eae4c1ea9",
  },
  ".claude/skills/atlas-illustration/kit/audit.mjs": {
    source: ".claude/skills/atlas-illustration/kit/audit.mjs",
    sha256: "9b19992f770143411b6b2ee00d83ca71ea15c3ab91d7b95c827e360568f9f661",
  },
  ".claude/skills/atlas-illustration/kit/technical-parts.mjs": {
    source: ".claude/skills/atlas-illustration/kit/technical-parts.mjs",
    sha256: "1f5a036c881021b708405445e8aadb8a9a416825335ac22f410b7f717d50e6da",
  },
  "src/illustration/authoring/audit-v1.mjs": {
    source: "src/illustration/authoring/audit-v1.mjs",
    sha256: "13c4924e60717b6d442f247d7332c30d5a86ac7523534c81ef0aaa96f0f6cdbb",
  },
  "src/illustration/authoring/contract.mjs": {
    source: "src/illustration/authoring/contract.mjs",
    sha256: "7b90776412c9c104823c5eac78db553dda5524af33d7616813e20038d0a98467",
  },
  "src/illustration/authoring/hash.mjs": {
    source: "src/illustration/authoring/hash.mjs",
    sha256: "3e8473c4bbf30bb4a60a3c10fccf29373a10633530c20b8df451c46c69fbca41",
  },
  "src/illustration/authoring/index.mjs": {
    source: "src/illustration/authoring/index.mjs",
    sha256: "d31de23a9953f58ea99586192bc18291e27312d4a6e1b00e6c4fd2d9f6e9a2d9",
  },
  "src/illustration/authoring/native-file.mjs": {
    source: "src/illustration/authoring/native-file.mjs",
    sha256: "5cef512709fe66d9c721606960a54ca24491e13c34f7ff4384936120fbc19175",
  },
  "src/illustration/authoring/profiles-v1.d.mts": {
    source: "src/illustration/authoring/profiles-v1.d.mts",
    sha256: "7f188055473f71c2f75c97c1e19bc045b6aa06edfefef87b8e5ab0ce4ff9286d",
  },
  "src/illustration/authoring/profiles-v1.mjs": {
    source: "src/illustration/authoring/profiles-v1.mjs",
    sha256: "10c42cac7ddab2f40f88238700b53422ab65157d5e0143df47777a3ddc11d46a",
  },
  "src/illustration/authoring/recipes-v1.mjs": {
    source: "src/illustration/authoring/recipes-v1.mjs",
    sha256: "21bdd6ec3205e8698a56c23021725b9101c7e706b5c6ee2cb0191ee6f359311a",
  },
  "src/illustration/authoring/samples.mjs": {
    source: "src/illustration/authoring/samples.mjs",
    sha256: "51a66387952ce0dcce7439c4381009255b122d64949ed89a4602a3ba152ed250",
  },
  "src/illustration/authoring/svg-contract-v1.mjs": {
    source: "src/illustration/authoring/svg-contract-v1.mjs",
    sha256: "b5d230d8c6169641fab545eb181b1d370452547fc91399a1850322499e72d859",
  },
  "src/illustration/authoring/validation.mjs": {
    source: "src/illustration/authoring/validation.mjs",
    sha256: "be0aac4f13a8957513a0e0d835a4df55523d3b71dac8a4ee8239989a448d190c",
  },
  "src/illustration/kit/camera.mjs": {
    source: "src/illustration/kit/camera.mjs",
    sha256: "5602b1015339108f0091778973ddae47c54744c3b78023b017bc630470d6ccbf",
  },
  "src/illustration/kit/file.mjs": {
    source: "src/illustration/kit/file.mjs",
    sha256: "5a6e9d3a368c45e4ae0d250ee2fae08fd666f830d16bdc409b7c05fb68b2270b",
  },
  "src/illustration/kit/icon-core.mjs": {
    source: "src/illustration/kit/icon-core.mjs",
    sha256: "c23d97b9b8a5555ce2913fba81dbeae311800ae510e48045fca97aebe7d8d998",
  },
  "src/illustration/kit/primitives.mjs": {
    source: "src/illustration/kit/primitives.mjs",
    sha256: "3f6ab04120155e669295b5c51b96af47b79c272e8dc44d77e7e98b0b684b7ea1",
  },
  "src/illustration/kit/scene.mjs": {
    source: "src/illustration/kit/scene.mjs",
    sha256: "d1215bc234b93d8798dd3b462fb27444fde36cbc78f96ec2db9c910cd0e3438a",
  },
  "src/illustration/kit/solid.mjs": {
    source: "src/illustration/kit/solid.mjs",
    sha256: "9f630bec1292c21e2be28cdd88e6773e49abfe8a0f53fed8617e71cfe3c945fa",
  },
  "src/illustration/kit/svg.mjs": {
    source: "src/illustration/kit/svg.mjs",
    sha256: "3a1fde1f16bf80f0ead4072d2a394bb3bc748feb3eddd27ad82a8b5795e98415",
  },
  "src/illustration/kit/file-palette.mjs": {
    source: "src/illustration/kit/file-palette.mjs",
    sha256: "09562b015cc8de6f6201cccdf6f7572dc09ebf6cf8776879dd92dcccfec895b7",
  },
  "src/illustration/kit/tokens.mjs": {
    source: "src/illustration/kit/tokens.mjs",
    sha256: "8cc5dd1c63549b79702dfb876787f57dd1f54337ac371555c3891f2b6f468d99",
  },
  "schema/illustration-build.v1.json": {
    source: "schema/illustration-build.v1.json",
    sha256: "4beac235a0f4fd7bb8db13f6022fd18b55c58900555809f208a6ff4836d4c8eb",
  },
  "scripts/illustration-author.mjs": {
    source: "scripts/illustration-author.mjs",
    sha256: "d96987713e6378b35e3f3c37b1970bffa072318dd5abfb811063509d3a3da411",
  },
  "src/illustration/inline/tokens.ts": {
    source: "src/illustration/inline/tokens.ts",
    sha256: "64d2720c3ec7c0254fabd383f18a3a10b4db46e251a47f55ff8b36814d720e1a",
  },
  "src/illustration/inline/sanitise.ts": {
    source: "src/illustration/inline/sanitise.ts",
    sha256: "bef85148bcd27be11dc74465964f57a88877c47366a6303b4292ba10be1ae1b7",
  },
  "src/illustration/inline/inline-illustration.tsx": {
    source: "src/illustration/inline/inline-illustration.tsx",
    sha256: "c82619e15de36dbd0fdbba45e6d12a1e4608295b552737bd8adb8ab4da6ec187",
  },
  "src/illustration/authoring/provenance-v1.mjs": {
    source: "src/illustration/authoring/provenance-v1.mjs",
    sha256: "f792646fecbdf6473530566537595d10a4127591366b1648cccaab942e68dcbb",
    hashMode: "sha256-digests-zeroed",
  },
});
Object.values(SOURCE_PINS).forEach(Object.freeze);
