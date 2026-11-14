/**
 * DG-285 M2: the element edit modal's frame (RS-24 "Node-edit modal"). At most 960 by 760 px and
 * 32 px clear of the viewport; a 320 px preview beside the form once the dialog is 800 px wide;
 * below 640 px a sheet over the whole viewport with 44 px targets; a long title keeps clear of
 * the corner close. The classes Tailwind draws agree with the numbers the proof measures.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sizes = (
  await runnerImport(`${root}src/shell/dialog-sizes.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const PX = sizes.ELEMENT_EDIT_PX;
const rem = (value) => Number(value) * 16;

test("the frame at the item's widths: 1718, 1280, 1024, 200% zoom and a phone", () => {
  const frame = sizes.elementEditFrame;
  assert.deepEqual(frame({ width: 1718, height: 1000 }), {
    sheet: false,
    width: 960,
    height: 760,
    previewBeside: true,
  });
  assert.deepEqual(frame({ width: 1280, height: 800 }), {
    sheet: false,
    width: 960,
    height: 736,
    previewBeside: true,
  });
  assert.deepEqual(frame({ width: 1024, height: 768 }), {
    sheet: false,
    width: 960,
    height: 704,
    previewBeside: true,
  });
  // 1440 by 900 at 200% zoom: the preview folds above the form.
  assert.deepEqual(frame({ width: 720, height: 450 }), {
    sheet: false,
    width: 656,
    height: 386,
    previewBeside: false,
  });
  assert.deepEqual(frame({ width: 390, height: 844 }), {
    sheet: true,
    width: 390,
    height: 844,
    previewBeside: false,
  });
});

test("the preview sits beside the form from an 800 px dialog, a 864 px viewport", () => {
  const frame = sizes.elementEditFrame;
  assert.equal(frame({ width: 863, height: 800 }).previewBeside, false);
  assert.equal(frame({ width: 864, height: 800 }).previewBeside, true);
  assert.equal(frame({ width: 639, height: 800 }).sheet, true);
  assert.equal(frame({ width: 640, height: 800 }).sheet, false);
});

test("the classes draw the numbers: width, height, preview column and its breakpoint", () => {
  const frame = sizes.ELEMENT_EDIT_FRAME_CLASS;
  const width = /w-\[min\(([\d.]+)rem,calc\(100vw-([\d.]+)rem\)\)\]/.exec(
    frame,
  );
  const height = /h-\[min\(([\d.]+)rem,calc\(100dvh-([\d.]+)rem\)\)\]/.exec(
    frame,
  );
  assert.ok(width && height, frame);
  assert.equal(rem(width[1]), PX.width);
  assert.equal(rem(width[2]), 2 * PX.margin);
  assert.equal(rem(height[1]), PX.height);
  assert.equal(rem(height[2]), 2 * PX.margin);

  const from = PX.previewBesideFrom + 2 * PX.margin;
  assert.equal(
    sizes.ELEMENT_EDIT_PREVIEW_BESIDE_QUERY,
    `(min-width: ${from}px)`,
  );
  const column = /grid-cols-\[minmax\(0,1fr\)_([\d.]+)rem\]/.exec(
    sizes.ELEMENT_EDIT_GRID_CLASS,
  );
  assert.ok(column, sizes.ELEMENT_EDIT_GRID_CLASS);
  assert.equal(rem(column[1]), PX.preview);
  assert.match(sizes.ELEMENT_EDIT_GRID_CLASS, /(^| )gap-6( |$)/);
  for (const name of [
    "ELEMENT_EDIT_GRID_CLASS",
    "ELEMENT_EDIT_BODY_CLASS",
    "ELEMENT_EDIT_PANEL_CLASS",
  ])
    for (const [, px] of sizes[name].matchAll(/min-\[(\d+)px\]:/g))
      assert.equal(Number(px), from, `${name} breaks at ${px}px`);
});

test("over the shell's xl size the frame keeps its own height, not the wide dialogs' 90% cap", async () => {
  // The modal is a `DialogShell` of size xl, whose wide class caps the height at 90dvh: at
  // 1280 by 800 the walk measured 720 px instead of 736 (800 less 64).
  const { cn } = await import("@elabs-ai/components-ui");
  const drawn = cn(
    sizes.DIALOG_SIZE_CLASS.xl,
    sizes.ELEMENT_EDIT_FRAME_CLASS,
    sizes.PHONE_SHEET_CLASS,
  ).split(" ");
  const caps = drawn.filter((name) => /^max-h-/.test(name));
  assert.deepEqual(caps, ["max-h-[calc(100dvh-4rem)]"], drawn.join(" "));
  // The phone sheet still fills the viewport.
  assert.ok(drawn.includes("max-sm:max-h-dvh"));
});

test("on the sheet the footer, tabs, fields, body buttons and corner close are 44 px", () => {
  const touch = sizes.ELEMENT_EDIT_TOUCH_CLASS.split(" ");
  for (const target of [
    "max-sm:[&_[data-slot=dialog-footer]_button]:min-h-11",
    "max-sm:[&_[role=tab]]:min-h-11",
    "max-sm:[&_[data-slot=dialog-body]_button]:min-h-11",
    "max-sm:[&_[data-slot=dialog-body]_input]:min-h-11",
    "max-sm:[&>[data-slot=dialog-close]]:size-11",
  ])
    assert.ok(touch.includes(target), target);
  // `max-sm` is Tailwind's below 640 px: the sheet's breakpoint.
  assert.equal(PX.sheetBelow, 640);
});

test("the header keeps clear of the corner close", () => {
  const header = sizes.ELEMENT_EDIT_HEADER_CLASS.split(" ");
  assert.ok(header.includes("[&_[data-slot=dialog-header]]:pe-8"));
  assert.ok(header.includes("max-sm:[&_[data-slot=dialog-header]]:pe-10"));
});

test("the modal draws its frame from these classes, not its own sizes", () => {
  const source = readFileSync(
    `${root}src/interaction/element-edit-modal.tsx`,
    "utf8",
  );
  for (const name of [
    "ELEMENT_EDIT_FRAME_CLASS",
    "PHONE_SHEET_CLASS",
    "ELEMENT_EDIT_HEADER_CLASS",
    "ELEMENT_EDIT_TOUCH_CLASS",
    "ELEMENT_EDIT_GRID_CLASS",
    "ELEMENT_EDIT_BODY_CLASS",
    "ELEMENT_EDIT_PANEL_CLASS",
    "ELEMENT_EDIT_PREVIEW_BESIDE_QUERY",
  ])
    assert.match(source, new RegExp(`\\b${name}\\b`), name);
  assert.doesNotMatch(source, /min-\[960px\]|max-\[959px\]|TWO_PANE_HEIGHT/);
});
