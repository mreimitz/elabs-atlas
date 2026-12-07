/** Immutable release-1.1.0 source closure (DG-358); changes require compatibility review.
 * Ordinary records hash exact UTF-8 bytes. The self-record zeroes every 64-hex digest
 * in this module before hashing to avoid a self-referential hash. Package checksums
 * independently bind the exact manifest bytes. These pins are not signatures.
 */
export const SOURCE_PINS = Object.freeze({
  "server/managed/svg-contract.mjs": {
    source: "server/managed/svg-contract.mjs",
    sha256: "7622087826a3867ba42bd6ba1d7a591c7dfa9bf18544e460c741c3402980f246",
  },
  ".claude/skills/atlas-illustration/kit/audit.mjs": {
    source: ".claude/skills/atlas-illustration/kit/audit.mjs",
    sha256: "8496504cc0c4b816c9a58eb37e18b43ebe7ab36d33d436664408d212946f5346",
  },
  ".claude/skills/atlas-illustration/kit/technical-parts.mjs": {
    source: ".claude/skills/atlas-illustration/kit/technical-parts.mjs",
    sha256: "1f5a036c881021b708405445e8aadb8a9a416825335ac22f410b7f717d50e6da",
  },
  "src/illustration/authoring/audit-v1.mjs": {
    source: "src/illustration/authoring/audit-v1.mjs",
    sha256: "de7f222458bb804314f995a51eccc0a3347c1b7aba0d988c37a5646a74c2bd09",
  },
  "src/illustration/authoring/contract.mjs": {
    source: "src/illustration/authoring/contract.mjs",
    sha256: "37591eec54c39ac1c17099a5db4ff2236d5996d5d645baa58e4c3d18cd9e777e",
  },
  "src/illustration/authoring/hash.mjs": {
    source: "src/illustration/authoring/hash.mjs",
    sha256: "3e8473c4bbf30bb4a60a3c10fccf29373a10633530c20b8df451c46c69fbca41",
  },
  "src/illustration/authoring/index.mjs": {
    source: "src/illustration/authoring/index.mjs",
    sha256: "2c9ae4c95242a13ade4c4db3fbfc39f8d4c0ec66b30183949afdc8e6de41592d",
  },
  "src/illustration/authoring/native-file.mjs": {
    source: "src/illustration/authoring/native-file.mjs",
    sha256: "5cef512709fe66d9c721606960a54ca24491e13c34f7ff4384936120fbc19175",
  },
  "src/illustration/authoring/profiles-v1.d.mts": {
    source: "src/illustration/authoring/profiles-v1.d.mts",
    sha256: "f9bee803741de018fa55b37c6fda9c68472e00b3c59469133e08966181e80ead",
  },
  "src/illustration/authoring/profiles-v1.mjs": {
    source: "src/illustration/authoring/profiles-v1.mjs",
    sha256: "64dc524b71cfd24fd9a459ab81d5f118a7fa5105a5dc7437f5816e8df421c4ac",
  },
  "src/illustration/authoring/recipes-v1.mjs": {
    source: "src/illustration/authoring/recipes-v1.mjs",
    sha256: "1422dce3f345fde5bb5cda2df006fae2ce5f75e49234174c5eff680dfaaad453",
  },
  "src/illustration/authoring/samples.mjs": {
    source: "src/illustration/authoring/samples.mjs",
    sha256: "51a66387952ce0dcce7439c4381009255b122d64949ed89a4602a3ba152ed250",
  },
  "src/illustration/authoring/svg-contract-v1.mjs": {
    source: "src/illustration/authoring/svg-contract-v1.mjs",
    sha256: "7a81674c7e45673265c85370e49d487bb15f5660d5f9645747a59f1c041a1bb4",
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
    sha256: "c019ce46a17c88cb0e3265e21132c077c4ed8a6b0ead86d16e7cf9d9464155bb",
  },
  "src/illustration/kit/primitives.mjs": {
    source: "src/illustration/kit/primitives.mjs",
    sha256: "3117922e8287019a2f08d4b2fbe51b5fbe58d1dc68109d68cdc40869128b6e1e",
  },
  "src/illustration/kit/scene.mjs": {
    source: "src/illustration/kit/scene.mjs",
    sha256: "b77133bbee9558b86afffc0c779c209c8ed837191e74f6d6a58b6b10b72fec8a",
  },
  "src/illustration/kit/solid.mjs": {
    source: "src/illustration/kit/solid.mjs",
    sha256: "36b4e833d1d78c7f509cbeeaddae24be826b55875cf83936c9a04066d01d8411",
  },
  "src/illustration/kit/svg.mjs": {
    source: "src/illustration/kit/svg.mjs",
    sha256: "3a1fde1f16bf80f0ead4072d2a394bb3bc748feb3eddd27ad82a8b5795e98415",
  },
  "src/illustration/kit/file-palette.mjs": {
    source: "src/illustration/kit/file-palette.mjs",
    sha256: "fe2ddc5b4265152f47a66a1634973aa68147ae02b27667f459266337799178e1",
  },
  "src/illustration/kit/tokens.mjs": {
    source: "src/illustration/kit/tokens.mjs",
    sha256: "5f0d8b14ce691abd2b46821641253f04393edc79758662586abac6f2666fbab5",
  },
  "schema/illustration-build.v1.json": {
    source: "schema/illustration-build.v1.json",
    sha256: "32e33b4fb4c7d28062de5a76c52b18d36cef601e1a31641c4c5cf49b43acd06b",
  },
  "scripts/illustration-author.mjs": {
    source: "scripts/illustration-author.mjs",
    sha256: "d96987713e6378b35e3f3c37b1970bffa072318dd5abfb811063509d3a3da411",
  },
  "src/illustration/inline/tokens.ts": {
    source: "src/illustration/inline/tokens.ts",
    sha256: "497b8e25953c2227f9e49176cf0e8ce0bbe0fadfc39f361403a79c44a5a90411",
  },
  "src/illustration/inline/sanitise.ts": {
    source: "src/illustration/inline/sanitise.ts",
    sha256: "95a6763939e75c1a4480ec7bb934b5c6e93155105557374555bea9907ccc1281",
  },
  "src/illustration/inline/inline-illustration.tsx": {
    source: "src/illustration/inline/inline-illustration.tsx",
    sha256: "e45fdf3ee7868135be133c3cbacf000bdff3241635c651e6585847679fdae824",
  },
  "src/illustration/authoring/provenance-v1.mjs": {
    source: "src/illustration/authoring/provenance-v1.mjs",
    sha256: "f792646fecbdf6473530566537595d10a4127591366b1648cccaab942e68dcbb",
    hashMode: "sha256-digests-zeroed",
  },
});
Object.values(SOURCE_PINS).forEach(Object.freeze);
