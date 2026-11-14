/** Immutable release-1.0.0 source closure; changes require compatibility review.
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
    sha256: "dbedf30f2fd82e5b6ddbbbe80b752896cca71ad1a4a65bc59cd142a3be8b9495",
  },
  "src/illustration/authoring/hash.mjs": {
    source: "src/illustration/authoring/hash.mjs",
    sha256: "3e8473c4bbf30bb4a60a3c10fccf29373a10633530c20b8df451c46c69fbca41",
  },
  "src/illustration/authoring/index.mjs": {
    source: "src/illustration/authoring/index.mjs",
    sha256: "bfb81c4a62a19e6e86b1e2c1342c2f96c0f30bdadce054a2a0ffa51ca0e909d4",
  },
  "src/illustration/authoring/native-file.mjs": {
    source: "src/illustration/authoring/native-file.mjs",
    sha256: "5cef512709fe66d9c721606960a54ca24491e13c34f7ff4384936120fbc19175",
  },
  "src/illustration/authoring/profiles-v1.d.mts": {
    source: "src/illustration/authoring/profiles-v1.d.mts",
    sha256: "720690937daa0acf06779856c71459eb089f94d7a30e1fb8b7207e92903d926f",
  },
  "src/illustration/authoring/profiles-v1.mjs": {
    source: "src/illustration/authoring/profiles-v1.mjs",
    sha256: "cc9dff7ab4a8285d347781a42da072b73677ae2dd7cee0a564a0efee3f4bf077",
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
    sha256: "cf0c3c009e9c9f90b6c109bbb99cc82cc59a167c38376d41ab738c146d7d9a40",
  },
  "src/illustration/kit/file.mjs": {
    source: "src/illustration/kit/file.mjs",
    sha256: "5a6e9d3a368c45e4ae0d250ee2fae08fd666f830d16bdc409b7c05fb68b2270b",
  },
  "src/illustration/kit/icon-core.mjs": {
    source: "src/illustration/kit/icon-core.mjs",
    sha256: "72d48c4b30ef88043ce9c6892a25f7871186da5a9e42232d966976b23b201c74",
  },
  "src/illustration/kit/primitives.mjs": {
    source: "src/illustration/kit/primitives.mjs",
    sha256: "83445c0c66104079811724bf771495933fff8f8753eaa038ac79b47118074647",
  },
  "src/illustration/kit/scene.mjs": {
    source: "src/illustration/kit/scene.mjs",
    sha256: "e2411c85b80bcb4f3d45da6be437ceee296d4f3c377769c4490b1bf0d9338f9a",
  },
  "src/illustration/kit/solid.mjs": {
    source: "src/illustration/kit/solid.mjs",
    sha256: "dcfb419f08d5d2c9f1c91ac26c3115b4482b1a7a1bc1c42a6da02988689281f7",
  },
  "src/illustration/kit/svg.mjs": {
    source: "src/illustration/kit/svg.mjs",
    sha256: "3a1fde1f16bf80f0ead4072d2a394bb3bc748feb3eddd27ad82a8b5795e98415",
  },
  "src/illustration/kit/file-palette.mjs": {
    source: "src/illustration/kit/file-palette.mjs",
    sha256: "f48135d7a290da9c909ad56d290f103268430bca4abf7453112802956ea136a4",
  },
  "src/illustration/kit/tokens.mjs": {
    source: "src/illustration/kit/tokens.mjs",
    sha256: "8cc5dd1c63549b79702dfb876787f57dd1f54337ac371555c3891f2b6f468d99",
  },
  "schema/illustration-build.v1.json": {
    source: "schema/illustration-build.v1.json",
    sha256: "334d99920631b1ef1a9751cc9aed68c136e4f3a3265fc46f44a13513fd0333fd",
  },
  "scripts/illustration-author.mjs": {
    source: "scripts/illustration-author.mjs",
    sha256: "0198e748801e32637c4f02d540b5e2d2e88385e969d6c080f3a7993711632bba",
  },
  "src/illustration/inline/tokens.ts": {
    source: "src/illustration/inline/tokens.ts",
    sha256: "22baa268ea2297caf92fc29e6e80a08bb8ece5e1e6c0575a917529dcf37901ad",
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
    sha256: "031f76b0e6efa912f31ccd100d870c0f52c6068a6d44253e35c9fa1f23e53e96",
    hashMode: "sha256-digests-zeroed",
  },
});
Object.values(SOURCE_PINS).forEach(Object.freeze);
