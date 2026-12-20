/**
 * DG-222-C: a small PowerPoint template built in the test (no file, no colour literal): a ZIP
 * writer whose entries may override what is written (hostile archives), and a deck with a theme,
 * one master, a dark title-and-content layout (contrail, logo) and a quote layout (grouped frame,
 * quote glyphs, a gradient and a shadow). Used by the importer's unit tests and its DB suite.
 */
import { crc32, deflateRawSync, deflateSync } from "node:zlib";

// ---------------------------------------------------------------------------------------------
// A ZIP writer for the tests: `entries` [{ name, data, method?, flags?, size?, crc?, compressed? }]
// where the optional fields override what is written (hostile archives).

export function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data ?? "");
    const method = entry.method ?? 8;
    const body =
      entry.compressed ?? (method === 8 ? deflateRawSync(data) : data);
    const name = Buffer.from(entry.name);
    const crc = entry.crc ?? crc32(data);
    const size = entry.size ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// ---------------------------------------------------------------------------------------------
// A small deck: a theme, one master, a dark title-and-content layout with a contrail and a logo,
// and a quote layout with a grouped frame, quote glyphs, a gradient and a shadow.

const EMU = 12192000 / 1920; // per canvas px
const emu = (px) => Math.round(px * EMU);
const channel = (n) => n.toString(16).padStart(2, "0");
/** A distinct generated colour per slot (no literal): grey ramps and rotated channels. */
export function slotColours(swap = false) {
  const tone = (r, g, b) =>
    `${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
  const colours = {
    dk1: tone(40, 40, 44),
    lt1: tone(255, 255, 255),
    dk2: tone(20, 50, 100),
    lt2: tone(240, 242, 244),
    accent1: tone(10, 150, 70),
    accent2: tone(20, 50, 100),
    accent3: tone(10, 100, 130),
    accent4: tone(20, 200, 200),
    accent5: tone(150, 90, 160),
    accent6: tone(170, 180, 182),
    hlink: tone(25, 64, 108),
    folHlink: tone(45, 53, 67),
  };
  if (swap)
    [colours.accent1, colours.accent3] = [colours.accent3, colours.accent1];
  return colours;
}
const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const rels = (list) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;
const xfrm = (x, y, w, h, extra = "") =>
  `<a:xfrm${extra}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;
let shapeId = 10;
const placeholder = (name, type, idx, box) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="${name}"/><p:cNvSpPr/><p:nvPr><p:ph${type ? ` type="${type}"` : ""}${idx ? ` idx="${idx}"` : ""}/></p:nvPr></p:nvSpPr><p:spPr>${box ? xfrm(...box) : ""}</p:spPr></p:sp>`;
const picture = (name, embed, box, { flip = "", svg, crop } = {}) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${shapeId++}" name="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${embed}">${svg ? `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svg}"/></a:ext></a:extLst>` : ""}</a:blip>${crop ? `<a:srcRect l="${crop.l}" t="${crop.t}" r="${crop.r}" b="${crop.b}"/>` : ""}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(...box, flip)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
const rect = (name, box, fill) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(...box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}</p:spPr></p:sp>`;
const textBox = (name, box, text) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(...box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const tree = (shapes) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree>`;
const MAP =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
const DARK_MAP = MAP.replace(
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"',
  'bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2"',
);

export const SVG_LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 500"><rect width="900" height="500" fill="currentColor"/></svg>';

/** A 1 x 1 PNG the artwork store accepts (the deck's own PNGs are only their first bytes). */
export function realPng() {
  const chunk = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "ascii");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from([0, 0x33, 0x66, 0x99, 0xff]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * `realContrail` makes the contrail (the master's first picture, read as artwork) a real PNG, so
 * an import can store it; the default keeps the first-bytes stand-in the unit tests count on.
 */
export function deckEntries({
  swap = false,
  extra = [],
  realContrail = false,
} = {}) {
  const c = slotColours(swap);
  const slot = (name) =>
    name === "dk1" || name === "lt1"
      ? `<a:${name}><a:sysClr val="${name === "dk1" ? "windowText" : "window"}" lastClr="${c[name]}"/></a:${name}>`
      : `<a:${name}><a:srgbClr val="${c[name]}"/></a:${name}>`;
  const theme = `<?xml version="1.0" encoding="UTF-8"?><a:theme ${NS} name="Test Theme"><a:themeElements><a:clrScheme name="Generated Palette">${Object.keys(c).map(slot).join("")}</a:clrScheme><a:fontScheme name="F"><a:majorFont><a:latin typeface="Test Sans"/></a:majorFont><a:minorFont><a:latin typeface="Test Sans"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
  const master = `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${tree(
    [
      placeholder("Title 1", "title", null, [71, 76, 1778, 91]),
      placeholder("Text 2", "body", "1", [71, 289, 1778, 661]),
      placeholder("Slide Number 3", "sldNum", "12", [1417, 1003, 432, 57]),
    ],
  )}</p:cSld><p:clrMap ${MAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>`;
  const dark = `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS} preserve="1"><p:cSld name="Dark Title, Subtitle and Content"><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg2"/></p:bgRef></p:bg>${tree(
    [
      picture("Contrail", "rId2", [345, 0, 1575, 119], { flip: ' flipH="1"' }),
      picture("Logo", "rId3", [61, 991, 126, 70], { svg: "rId4" }),
      placeholder("Title", "title", null, [71, 76, 1778, 91]),
      placeholder("Subtitle", "subTitle", "14", [71, 167, 1778, 68]),
      placeholder("Content", null, "13", [71, 289, 1778, 661]),
      placeholder("Footnote", "body", "18", [241, 1018, 1122, 31]),
      placeholder("Slide Number", "sldNum", "12", null),
    ],
  )}</p:cSld><p:clrMapOvr><a:overrideClrMapping ${DARK_MAP}/></p:clrMapOvr></p:sldLayout>`;
  const quote = `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS} preserve="1"><p:cSld name="Quote"><p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent3"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${tree(
    [
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${shapeId++}" name="Frame Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(1600)}" cy="${emu(800)}"/><a:chOff x="0" y="0"/><a:chExt cx="${emu(1600)}" cy="${emu(800)}"/></a:xfrm></p:grpSpPr>${rect("Frame Top", [166, 127, 1400, 4], '<a:solidFill><a:schemeClr val="bg1"/></a:solidFill>')}${rect("Frame Side", [166, 127, 4, 600], '<a:solidFill><a:schemeClr val="bg1"/></a:solidFill>')}</p:grpSp>`,
      textBox("Open Quote", [133, -6, 185, 710], "“"),
      rect(
        "Wash",
        [0, 900, 1920, 180],
        '<a:gradFill><a:gsLst><a:gs pos="0"><a:schemeClr val="accent1"/></a:gs><a:gs pos="100000"><a:schemeClr val="accent3"/></a:gs></a:gsLst></a:gradFill>',
      ),
      rect(
        "Shadowed",
        [1700, 60, 100, 100],
        '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:effectLst><a:outerShdw blurRad="40000"><a:schemeClr val="tx1"/></a:outerShdw></a:effectLst>',
      ),
      placeholder("Quote Text", "ctrTitle", null, [371, 257, 1132, 447]),
      placeholder("Attribution", "subTitle", "1", [371, 735, 1132, 62]),
    ],
  )}</p:cSld></p:sldLayout>`;
  return [
    {
      name: "[Content_Types].xml",
      data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    },
    {
      name: "_rels/.rels",
      data: rels([["rId1", "officeDocument", "ppt/presentation.xml"]]),
    },
    {
      name: "ppt/presentation.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    },
    {
      name: "ppt/_rels/presentation.xml.rels",
      data: rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"]]),
    },
    { name: "ppt/slideMasters/slideMaster1.xml", data: master },
    {
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      data: rels([
        ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
        ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"],
        ["rId3", "theme", "../theme/theme1.xml"],
      ]),
    },
    { name: "ppt/slideLayouts/slideLayout1.xml", data: dark },
    {
      name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      data: rels([
        ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
        ["rId2", "image", "../media/image1.png"],
        ["rId3", "image", "../media/image2.png"],
        ["rId4", "image", "../media/image3.svg"],
        ["rId9", "hyperlink", "https://example.invalid/", true],
      ]),
    },
    { name: "ppt/slideLayouts/slideLayout2.xml", data: quote },
    {
      name: "ppt/slideLayouts/_rels/slideLayout2.xml.rels",
      data: rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
    },
    { name: "ppt/theme/theme1.xml", data: theme },
    {
      name: "ppt/media/image1.png",
      data: realContrail
        ? realPng()
        : Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]),
      method: 0,
    },
    {
      name: "ppt/media/image2.png",
      data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]),
      method: 0,
    },
    { name: "ppt/media/image3.svg", data: SVG_LOGO },
    ...extra,
  ];
}
export const deck = (options) => zip(deckEntries(options));
