/**
 * DG-585: the table editor on its hosted page, as one walk step (`--only tableEditorWalk`).
 *
 * An author saves a table of 260 rows through the rows API (never SQL): Name (text), Status (a
 * choice whose options Open, Doing, Done are not alphabetical, some cells empty), Owner (person),
 * Due (date), Hours (number) and Paid (check). A second person gets read access to this one table
 * only (an access list on the asset, not a folder). Every sub-step is a named check; the answers
 * the server holds are read back raw (the rows API through the page's own session) and compared
 * with what the grid shows.
 *
 *  W1  the page: tabs, grid, footer count, tools in order; light, dark and any further theme the
 *      pack declares, each with a screenshot and colours read from the tokens
 *  W2  type over a number, Enter; undo with the keyboard
 *  W3  a choice: Enter, type, Enter; a click selects, Enter opens the picker; the list
 *      shows the column's options, a click stores one, Enter then Enter changes nothing, Escape
 *      closes without a change
 *  W4  add three rows in the new-row line; a pasted 3 x 2 block makes rows; one undo takes them
 *  W5  tick three rows and change Status for all of them
 *  W6  a range of Hours shows count, sum and average once
 *  W7  the people search lists the second person; the person cell's picker finds and picks them,
 *      the row keeps the id and the cell shows the name; Enter, Enter keeps the id
 *  W8  Find on the loaded rows, and the note while more rows wait on the server
 *  W9  a Filter condition: chip, count equal to the raw count, removed again
 *  W10 Sort by Due descending: the arrow, and the order of the raw page
 *  W11 Group by Status: headings in option order, "No status" last, counts; screenshots
 *  W12 in the grouped view a copied Status pastes as its stored value, never the heading's text;
 *      the picker marks the stored value as current; fill down keeps the stored value
 *  W13 hide Hours; Row height Tall measured
 *  W14 Filter opens from the keyboard; Escape closes it and gives the focus back
 *  W15 a reload brings back filter, sort, group, hidden column and row height
 *  W16 the reader: the tools, no editing affordance, and the server refuses POST, PATCH, DELETE
 *  W17 Space on a row opens it beside the grid: its name as the field at the top and every other
 *      column below; Next row, Previous row; Close gives the focus back to the row's cell
 *  W18 the open icon opens a row; its newest change is listed; a cell's restore lists what
 *      changes first (the server unchanged), and Restore writes it back
 *  W19 the opened row's foot restores the table to a moment (to the second): the list on screen
 *      matches the server's own dry run for that moment, and Cancel writes nothing
 *  W20 the reader opens a row and its changes, sees no restore offer, and the server refuses a
 *      restore 403
 *  W21 redo from the keyboard: Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y bring the undone value back; with
 *      nothing left the page says "Nothing to redo"
 *  W22 undo never overwrites a newer value: the same cell changed elsewhere (by API, as the same
 *      person) stays, and the page says it was changed by you elsewhere
 *  W23 at phone width (390 px) the reader sees the rows as a list, not the grid: each row's name
 *      and the Status the server holds, every row at least 44 px high
 *  W24 one tap opens walk-7 full width; Close, Previous row and Next row are 44 px targets; Close
 *      gives the focus back to the row in the list
 *  W25 the Hours column's menu offers "Only for us"; choosing it says so in a toast and the
 *      header shows the eye icon
 *  W26 the saved head marks Hours (internal: true) and no other column
 *  W27 the toast's Undo takes the mark off: no icon, the saved head has no mark
 *  W28 marked again, the menu offers "Show to customers again"
 *  W29 the reader sees the eye icon on Hours and no column menu
 *  W30 the header menu's Largest first sorts the view as the tools bar does (its chip, the
 *      header's mark, rows in descending order); Clear sort takes it off again
 *  W31 a row deleted by API is listed first under the Restore table window's Deleted rows, with
 *      who deleted it; light and dark, each with a screenshot
 *  W32 its Restore lists the row coming back (the server's own dry run) and writes nothing
 *  W33 Restore brings it back: the server holds it, the grid draws it, the list no longer has it
 *  W40 Filter Status is Open, then Save for everyone: the toast, "Only you see this" gone, the
 *      saved head's view holds the condition; the reader, reloaded, sees the chip and the Open
 *      count; the filter taken off and saved again leaves the view without conditions
 *  W41 New view, Board: the name field opens on "New board"; named "Walk board" it is the selected
 *      tab, the saved head holds it (kind board, group status), the page shows lanes Open, Doing,
 *      Done and No status with the server's counts, and the tools bar's Group reads "Board columns"
 *      with no Row height
 *  W42 Right on an Open card moves it to Doing with the focus on it; the server row holds Doing;
 *      Ctrl/Cmd+Z puts it back in Open, on the server too
 *  W43 F2 on the tab renames the board to "Walk lanes"; its menu's Delete removes it with the toast
 *      "Deleted the view “Walk lanes”"; the toast's Undo puts it back with its id and definition
 *  W44 a row being worked in stays in place: with Filter Status is Open, a row's Status picked
 *      to Done (raw) keeps the row on screen; a click on another row lets it go, the row leaves
 *      and the tools bar says "Moved out of “All tasks”" with Show; Show drops the filter, the
 *      footer counts every row and the line is gone
 *  W50 the editor's column menu on Hours offers Edit column, Add column after and Delete; the
 *      reader has none of them and no column card
 *  W51 Add column after Hours, "Größe" as Text: the card closes, a toast says it was added, the
 *      header and the saved head put it right after Hours under the key grosse
 *  W52 Edit Größe, rename it to Size: the saved head has the new label and the same key; the
 *      toast's Undo brings Größe back in the header and the saved head
 *  W53 the formula card: "Double hours" as Formula `{Hours} * 2` shows the first row's result as
 *      its sample (light and dark screenshots); saved, the head reads the key and the first row's
 *      cell shows the result
 *  W54 Edit Hours as Text asks first and names Double hours; Cancel keeps the card open with
 *      Text still chosen; closing it saves nothing (Hours stays a number)
 *  W55 Delete on Hours is refused in words (no "Delete anyway", Hide it instead and Cancel); the
 *      two columns nothing uses are deleted at once with a toast and leave the saved head
 *  W56 a Status cell's picker offers Add for a new word: it is saved as a new choice and set in
 *      the cell; putting the cell back and removing the choice leaves Status as it was
 *  W57a adding a column named "Due date" chooses Date by itself; after Add the new column's
 *      first cell has the focus and is the grid's active cell (ArrowDown goes to Due date in the
 *      second row); Delete takes the column away again
 *  W58 rename a choice keeps the rows: a saved view filtering on Doing is added by API; the
 *      card renames Doing to Started, a toast says so and the saved head's options follow
 *  W59 the row shows Started (screen and raw), the view's filter reads Started and the view still
 *      shows the row
 *  W59a the toast's Undo brings Doing back in the row, the options and the filter; the view
 *      still shows the row; the walk's view is then removed again
 *  W60 Hours saved with `total: sum`: the footer shows the sum of every row the server holds
 *      (more rows wait, so the server sums it) as "Hours <sum>", with no note, as nothing is left
 *      out; the footer stays one line and no part of it runs out of it or over another; light and
 *      dark screenshots
 *  W61 Shift+arrows from walk-10's Hours down four rows: the status bar shows their sum once
 *  W62 a drag from walk-10's Hours to walk-14's: the same sum once
 *  W63 a range from walk-10's Status to walk-12's Hours (text, a person, dates and numbers): the
 *      sum counts the Hours only
 *  W64 Edit Hours: the card has At the bottom, showing Sum
 *  W65 Average chosen and Done: the card closes and a toast says Hours changed
 *  W66 the saved head has Hours with total: average
 *  W67 the footer shows the average of every row's Hours, as "Hours average <value>"
 *  W68 the toast's Undo brings Sum back: the saved head has total: sum, the footer the sum
 *  W69 a Text column's card (Name) has no At the bottom
 *  W70 a drag of the Paid header onto Status puts Paid before Status: "Only you see this" offers
 *      the editor Save for everyone (design A), and the table text keeps its column order until it
 *      is pressed
 *  W71 Shift+Right on the focused Paid header moves it back after Status, the focus kept on it
 *  W72 the narrow Paid header's resize grip (at most 8 px) covers none of its text, sort mark or
 *      menu button
 *  W73 Paid sized to about 140 px by its edge stays after a reload, kept in this browser for this
 *      view; the table text has no width
 *  W74 Escape from the Status column menu (Alt+Down from its header) puts the focus on the Status
 *      header; the cell stays selected and the grid does not scroll
 *  W75 the second person sees Paid at its start width in the authored order, sizes it for
 *      themselves only ("Only you see this", no Save for everyone), and the first person's width
 *      and the table text are unchanged
 *  W76 the editor moves Paid before Status and widens it, then Save for everyone: "Only you see
 *      this" goes, the saved head lists paid before status with the drawn width; the second
 *      person, reloaded, sees Paid before Status at that same width (the table is put back after)
 *  W80 the opened row edits in place: walk-2's Hours typed as 4545 in the opened row and left
 *      with Tab is written (raw 4545) and shown in the grid; Ctrl/Cmd+Z in the grid takes it back
 *      (raw as before); the reader's opened row (W20) shows the values with no field
 *  W90 the second brand theme: the pack's own further theme, or else "walk-brand", laid over
 *      light by the walk alone; most of light's colour tokens differ in it, the accent among
 *      them, and walk-brand's corners are wider
 *  W91 to W98, each screen worn in light, dark and the second theme in place, with a screenshot
 *      of each: the header text is at least 4.5:1 against what is drawn behind it; the screen's
 *      parts and its headers' text do not cross; in the second theme no element keeps a colour
 *      it had in light (a colour of its own, not the theme's). The screens: W91 the grouped
 *      table, W92 the opened row, W93 the "Only for us" eye, W94 the column menu, W95 Save for
 *      everyone, W96 the board, W97 the phone list, W98 the opened row on a phone.
 *  W99 after each screen's captures the page is back in its own theme
 *  W100 grouped and Tall (after W13): every heading and row measures 44 px, no blank band while
 *      scrolling to the end, and arrow Down to the last row keeps it in view; at Short and Medium
 *      every heading is drawn 24 and 28 px with its words and count inside the row
 *  W110 to W115, the column card's screens and the footer's totals, checked as W91 to W98 (the same
 *      three themes, contrast, crossing, no colour kept from light, screenshots, W99 after
 *      each): W110 the formula card with its first-row sample, W111 asking before a type change,
 *      W112 the refused delete, W113 the choice picker's Add, W114 the footer
 *      with its totals, W115 the column card with At the bottom
 *  W120 a Status cell's right-click menu offers Show only “<value>”; choosing it adds the chip
 *      "Status is <value>" and the footer equals the server's raw count; removed again
 *  W121 Shift+Enter on a Name cell makes an empty row right below it (the server's order puts it
 *      next after the source), its Name cell has the focus and is the grid's active cell, and a
 *      paste names the new row, not walk-5; undo removes it
 *  W122 two ticked rows and Duplicate: the toast "2 rows duplicated", a copy of each right below
 *      its source on the server, the ticks clear; the toast's Undo removes the copies
 *  W123 a paste with a value past the last drawn column says "1 value had no column to go to"
 *      (this table has no computed column, so only the past-the-last-column case is walked);
 *      with Name moved right by the keyboard, the open icon sits in the first drawn column, and
 *      Name moved back holds it again
 *  W130 a table of four rows of its own (a plain list): every row has a grip "Move row <name>"
 *  W131 Alt+Shift+Down on a cell moves its row one place; the server's raw order reads it back
 *  W132 the move is said in the live region, the grid draws the new order, the focus stays
 *  W133 a drag of the last row's grip to the top puts it first, on the server too
 *  W134 Ctrl/Cmd+Z puts the dragged row back, a second the row moved by the keys (raw order)
 *  W135 Alt+Shift+Up moves a row; a reload draws the order the server holds
 *  W136 sorted by Name, no row has a grip (Back to the saved view after)
 *  W137 grouped by Status, no row has a grip (Back to the saved view after)
 *  W138 the reader sees the moved order and no grip; Alt+Shift+Down moves nothing
 *  W139 the moved row's changes read "Moved the row", never the raw position
 *  W140 (after W9) an Owner condition asks for a person, not text: the field opens on the
 *      people the page knows and typing "Ch" lists the second person by name
 *  W141 the pick shows the name in the field; the chip reads "Owner is <name>" with no address
 *      or id, and the footer equals the raw count of the condition on the person's id
 *  W142 a reload keeps the condition and the name
 *  W143 "is not" keeps the person; chip "Owner is not <name>", footer equal to the raw count
 *  W144 Remove filter brings every row back
 *  W145 (after W19) the reader adds an Owner condition: the field lists the reader by name with
 *      no address, the page never asks the people search, the chip names the reader and the
 *      footer equals the raw count; Remove filter brings every row back
 *  W146 the reader picks "Me" (DG-585 "is me"): the chip reads "Owner is me", the footer equals
 *      the raw count of the reader's own rows, and the server resolves "@me" to the reader
 *  W150 to W168 prove the RS-45 prototype's acceptance checks on the real page:
 *  W150 typing over walk-3's Hours moves the Hours total at the bottom by the difference, and
 *      Ctrl/Cmd+Z puts the cell and the total back
 *  W151 typing over walk-3's Hours makes its Double hours formula cell follow with no reload,
 *      by one read of that row by id (GET …/rows?ids=); Ctrl/Cmd+Z puts both back, one more read
 *  W152 a letter typed on a selected Status cell opens the picker holding it; a word that is no
 *      choice is offered as Add and Enter adds it and sets the cell; both are put back
 *  W153 three rows typed into the new-row line: each Enter adds one row and the focus stays in
 *      the line, emptied; undone from the grid
 *  W154 two tab-separated lines pasted into the new-row line make two rows with each value in its
 *      column, the dotted date stored as an ISO date and shown in the grid's way; one undo
 *  W155 an unused column deleted from its menu goes at once with the toast "<column> deleted";
 *      the toast's Undo brings it back with its values
 *  W156 a card dragged with the pointer to the Doing lane takes Doing, on the server too;
 *      Ctrl/Cmd+Z puts it back
 *  W157 40 rows pasted into the new-row line: scrolled to the end, the column headers stay at the
 *      top and the line stays in view; one undo removes the 40
 *  W158 the open icon opens a row over the sheet: the grid keeps its width, the tools bar stays
 *      in view and usable, and the opened row's date reads as the grid shows it
 *  W159 three ticked rows: a choice typed by keyboard into one ticked row's cell is set in all
 *      three; one undo puts them back
 *  W160 a range over Status and Owner cleared with Delete; one Status copied and pasted onto a
 *      range of three fills all three; each undone
 *  W161 text typed in the new-row line is kept as a row when the focus leaves the line (a click
 *      elsewhere); undone from the grid
 *  W162 a pasted quoted field holding a line break stays in one cell (no new row); pasted at the
 *      last row, two lines over two text columns make one row whose second cell holds the break
 *  W163 Enter on a Status cell inside a selected range of three rows by Status and Owner opens the
 *      picker once and writes the word into the three Status cells: "Set 3 cells; 3 skipped: not a
 *      choice column", Owner untouched (raw), one Ctrl/Cmd+Z puts all three back ("Undone"); a
 *      range of Status alone says "Set 3 cells"
 *  W164 two ticked rows deleted from the ticked bar: "2 rows deleted", gone on the server, the
 *      toast's Undo (and Ctrl/Cmd+Z) brings them back with their values and places and with the
 *      same ids (undelete by id; no "came back as new rows" toast); the ask says Undo brings them
 *      back with their comments and history; a cell's menu offers "Delete row"; a ticked
 *      run of more than 20 rows asks "Delete N rows?" and Cancel deletes nothing
 *  W165 the reader has no tick column and no delete entry in a cell's menu
 *  W166 with Show only on a Status value, a row typed in the new-row line carries that Status
 *      (raw) and stays in view; undone
 *  W167 an opened row: plain ArrowDown in a field keeps the row, Alt+ArrowDown goes to the next
 *      row and Alt+ArrowUp back, plain ArrowDown off a field goes to the next row; the Previous
 *      and Next buttons are named with their keys
 *  W168 Ctrl/Cmd+Z in the empty new-row line is the person's undo ("Undone", focus stays in the
 *      line) and Ctrl/Cmd+Shift+Z redoes it ("Done again"); with text typed in the line the key
 *      is the field's own undo and the table is untouched
 *  W169 the plus after the last header adds a column at the end (header and saved head)
 *  W170 in a narrow window scrolled to the last column, the Name column stays in place
 *  W171 a board lane's Add makes a row with that lane's value, its card in the lane
 *  W172 the opened row's Delete closes the row and removes it, with a toast
 *  W173 the column menu's Filter opens the conditions with one on that column; its Group groups by
 *      the column and then offers Stop grouping
 *  W174 (before W41) rows open 28 px high with 13 px words; Short, Tall and Medium draw 24, 44 and
 *      28 px, no cell taller than its row, words and numbers on one line, the plus level with the header
 *
 * The words on screen are the ones in src/managed/tables/labels.ts, copied below as literals.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse as parseYaml } from "yaml";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import { defineTable } from "../../../src/spec/table-define.mjs";

const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;
const THEME_KEYS = [
  `${PACK.manifest.theme.storagePrefix}-theme-preference`,
  `${PACK.manifest.theme.storagePrefix}-theme`,
];
/** Any scheme the pack's theme stylesheets name besides light and dark (a second brand theme). */
const EXTRA_THEMES = [
  ...new Set(
    (PACK.manifest.theme.css ?? []).flatMap((file) =>
      [
        ...readFileSync(join(PACK.directory, file), "utf8").matchAll(
          /\[data-theme="([^"]+)"\]/g,
        ),
      ]
        .map((m) => m[1])
        .filter((name) => name !== LIGHT && name !== DARK),
    ),
  ),
];

/**
 * W90 to W99, the second brand theme. A pack that declares a further theme (EXTRA_THEMES) is that
 * theme. The neutral pack declares none, so the walk lays its own "walk-brand" over light, inside
 * the page under test only (no app or pack file): every colour literal of light's tokens turned
 * 150 degrees in hue (a grey gains a tint, white and black stay) and wider corners. A colour drawn
 * the same in light and in that theme did not come from the theme (RS-44: no hard-coded colour).
 */
const WALK_BRAND = "walk-brand";
const BRAND = EXTRA_THEMES[0] ?? WALK_BRAND;
const THEMES = [
  [LIGHT, "light"],
  [DARK, "dark"],
  [BRAND, BRAND === WALK_BRAND ? WALK_BRAND : `theme-${BRAND}`],
];

/**
 * Puts theme `name` on the page's root in place (no reload, the preference untouched), and gives
 * the root the light or dark marker its colour scheme asks for (the app marks only its own two).
 * Worn as the second theme, it answers how the colour tokens of light compare with that theme's.
 */
async function wearTheme(target, name) {
  return target.evaluate(
    async ([name, light, brand, walkBrand]) => {
      const html = document.documentElement;
      window.__walkRgba ??= (() => {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ink = canvas.getContext("2d", { willReadFrequently: true });
        return (colour) => {
          ink.clearRect(0, 0, 1, 1);
          ink.fillStyle = "rgba(0, 0, 0, 0)";
          ink.fillStyle = colour;
          ink.fillRect(0, 0, 1, 1);
          return [...ink.getImageData(0, 0, 1, 1).data];
        };
      })();
      const settle = () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
      let compared = null;
      if (name === brand) {
        const was = html.getAttribute("data-theme");
        // Light's tokens, as declared (a var() keeps pointing at the theme worn).
        const declared = new Map();
        const own = (selector) =>
          selector
            .split(",")
            .some(
              (part) =>
                part.trim().replace(/^(:root|html)/, "") ===
                `[data-theme="${light}"]`,
            );
        const visit = (rules) => {
          for (const rule of rules) {
            if (rule.cssRules) visit(rule.cssRules);
            if (rule.selectorText && own(rule.selectorText))
              for (const property of rule.style)
                if (property.startsWith("--"))
                  declared.set(
                    property,
                    rule.style.getPropertyValue(property).trim(),
                  );
          }
        };
        for (const sheet of document.styleSheets) {
          try {
            visit(sheet.cssRules);
          } catch {
            // A sheet of another origin: not the theme's.
          }
        }
        if (brand === walkBrand && !document.getElementById(walkBrand)) {
          const turn = (value) =>
            value.replace(
              /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+|none)(\s*\/\s*[^)]+)?\)/g,
              (all, l, percent, c, h, alpha = "") => {
                const lightness = percent ? Number(l) / 100 : Number(l);
                if (lightness >= 0.995 || lightness <= 0.005) return all;
                const hue = ((h === "none" ? 0 : Number(h)) + 150) % 360;
                return `oklch(${lightness} ${Math.max(Number(c), 0.04)} ${hue}${alpha})`;
              },
            );
          const lines = [...declared]
            .filter(([, value]) => value !== "")
            .map(([property, value]) => `  ${property}: ${turn(value)};`);
          const sheet = document.createElement("style");
          sheet.id = walkBrand;
          sheet.textContent = `[data-theme="${walkBrand}"] {\n  color-scheme: light;\n${lines.join("\n")}\n  --radius-base: 0.75rem;\n}`;
          document.head.append(sheet);
        }
        // Each colour token resolved in light, then in the second theme.
        const resolve = (theme) => {
          html.setAttribute("data-theme", theme);
          const holder = document.createElement("div");
          holder.style.color = "rgb(1, 2, 3)";
          const probe = document.createElement("div");
          holder.append(probe);
          document.body.append(holder);
          const out = {};
          for (const property of declared.keys()) {
            probe.style.color = "";
            probe.style.color = `var(${property})`;
            const colour = getComputedStyle(probe).color;
            if (colour !== "rgb(1, 2, 3)")
              out[property] = window.__walkRgba(colour).join(",");
          }
          const radius = getComputedStyle(probe).getPropertyValue("--radius");
          holder.remove();
          return { colours: out, radius: radius.trim() };
        };
        const before = resolve(light);
        const after = resolve(brand);
        const tokens = Object.keys(before.colours);
        const turned = tokens.filter(
          (property) => before.colours[property] !== after.colours[property],
        );
        // A colour token the second theme leaves as it is may be drawn the same in both.
        window.__walkSame = tokens
          .filter((property) => !turned.includes(property))
          .map((property) => before.colours[property]);
        compared = {
          tokens: tokens.length,
          turned: turned.length,
          primary: [before.colours["--primary"], after.colours["--primary"]],
          radius: [before.radius, after.radius],
        };
        html.setAttribute("data-theme", was ?? light);
        await settle();
      }
      html.setAttribute("data-theme", name);
      await settle();
      if (!html.hasAttribute("data-color-scheme"))
        html.setAttribute(
          "data-color-scheme",
          /dark/.test(getComputedStyle(html).colorScheme) ? "dark" : "light",
        );
      return compared;
    },
    [name, LIGHT, BRAND, WALK_BRAND],
  );
}

/**
 * Reads one screen in the theme worn: the weakest contrast of the text in `headers` against what
 * is drawn behind it, the boxes that cross (the parts in `apart` with each other, the headers'
 * text with each other and with those parts), and, worn as the second theme, every element whose
 * text, background or border colour is the one it had in light.
 */
async function readScreen(
  target,
  { scope, headers, apart = [], label, brand },
) {
  return target.evaluate(
    ([scope, headers, apart, label, brand]) => {
      const rgba = window.__walkRgba;
      const html = document.documentElement;
      const root = document.querySelector(scope);
      if (!root) return { missing: scope };
      // What of an element is drawn: its box cut by every scrolling or clipping box around it
      // (a board lane scrolls its cards; a card scrolled past the lane's end is not drawn, even
      // where its box runs on under the footer).
      const drawnBox = (el) => {
        const r = el.getBoundingClientRect();
        let box = {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
        };
        for (let at = el.parentElement; at; at = at.parentElement) {
          const style = getComputedStyle(at);
          if (style.overflowX === "visible" && style.overflowY === "visible")
            continue;
          const c = at.getBoundingClientRect();
          box = {
            left: Math.max(box.left, c.left),
            right: Math.min(box.right, c.right),
            top: Math.max(box.top, c.top),
            bottom: Math.min(box.bottom, c.bottom),
          };
        }
        return box;
      };
      const shown = (el) => {
        const r = drawnBox(el);
        return (
          r.right - r.left > 0 &&
          r.bottom - r.top > 0 &&
          r.bottom > 0 &&
          r.right > 0 &&
          r.top < innerHeight &&
          r.left < innerWidth &&
          getComputedStyle(el).visibility !== "hidden"
        );
      };
      const describe = (el) =>
        `${el.tagName.toLowerCase()}${el.dataset?.slot ? `[${el.dataset.slot}]` : ""} "${(el.textContent ?? "").trim().slice(0, 24)}"`;

      // Contrast: each header's text over the colours behind it (white below everything).
      const behind = (el) => {
        const layers = [];
        for (let at = el; at; at = at.parentElement) {
          const colour = rgba(getComputedStyle(at).backgroundColor);
          if (colour[3] > 0) layers.push(colour);
          if (colour[3] === 255) break;
        }
        let base = [255, 255, 255];
        for (const colour of layers.reverse()) {
          const a = colour[3] / 255;
          base = base.map((v, i) => colour[i] * a + v * (1 - a));
        }
        return base;
      };
      const luminance = (rgb) => {
        const [r, g, b] = rgb.map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const heads = [...root.querySelectorAll(headers)]
        .filter(shown)
        .filter((el) => !el.closest('[aria-disabled="true"], [data-disabled]'))
        .slice(0, 40);
      let weakest = null;
      for (const head of heads) {
        const walker = document.createTreeWalker(head, NodeFilter.SHOW_TEXT);
        const seen = new Set();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const el = node.parentElement;
          if (!node.textContent.trim() || seen.has(el) || !shown(el)) continue;
          seen.add(el);
          const ink = rgba(getComputedStyle(el).color);
          const back = behind(el);
          const a = ink[3] / 255;
          const text = back.map((v, i) => ink[i] * a + v * (1 - a));
          const [hi, lo] = [luminance(text), luminance(back)].sort(
            (x, y) => y - x,
          );
          const value = Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
          if (!weakest || value < weakest.value)
            weakest = { value, text: el.textContent.trim().slice(0, 24) };
          if (seen.size >= 3) break;
        }
      }

      // Overlap: parts by their boxes, headers by their text (within their own box).
      const crossing = (a, b) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      const inkBox = (el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const own = drawnBox(el);
        if (text.width === 0 || text.height === 0) return own;
        return {
          left: Math.max(text.left, own.left),
          right: Math.min(text.right, own.right),
          top: Math.max(text.top, own.top),
          bottom: Math.min(text.bottom, own.bottom),
        };
      };
      // Anywhere on the page: the views and the tools are drawn in the page's bar, outside the scope.
      const parts = apart.map((selector) => [
        selector,
        [...document.querySelectorAll(selector)].find(shown),
      ]);
      const missingParts = parts.filter(([, el]) => !el).map(([s]) => s);
      const placed = parts.filter(([, el]) => el);
      const overlaps = [];
      placed.forEach(([s, a], i) =>
        placed.slice(i + 1).forEach(([t, b]) => {
          if (!a.contains(b) && !b.contains(a))
            if (crossing(drawnBox(a), drawnBox(b)))
              overlaps.push(`${s} x ${t}`);
        }),
      );
      heads.forEach((a, i) => {
        heads.slice(i + 1).forEach((b) => {
          if (
            !a.contains(b) &&
            !b.contains(a) &&
            crossing(inkBox(a), inkBox(b))
          )
            overlaps.push(`${describe(a)} x ${describe(b)}`);
        });
        for (const [s, part] of placed)
          if (!a.contains(part) && !part.contains(a))
            if (crossing(inkBox(a), drawnBox(part)))
              overlaps.push(`${describe(a)} x ${s}`);
      });

      // Colours: kept per element in light; in the second theme, any colour still the same.
      const drawn = new Map();
      for (const el of [root, ...root.querySelectorAll("*")]
        .filter(shown)
        .slice(0, 1500)) {
        const style = getComputedStyle(el);
        const list = [
          ["text", style.color],
          ["background", style.backgroundColor],
        ];
        for (const side of ["Top", "Right", "Bottom", "Left"])
          if (parseFloat(style[`border${side}Width`]) > 0)
            list.push(["border", style[`border${side}Color`]]);
        drawn.set(
          el,
          list.map(([what, colour]) => [what, rgba(colour).join(",")]),
        );
      }
      const kept = [];
      let compared = 0;
      if (brand) {
        const same = new Set(window.__walkSame ?? []);
        for (const [el, now] of drawn) {
          const was = window.__walkLight?.get(el);
          if (!was) continue;
          compared += 1;
          now.forEach(([what, colour], i) => {
            if (was[i]?.[1] !== colour || same.has(colour)) return;
            const [r, g, b, a] = colour.split(",").map(Number);
            // Transparent, or white or black at any strength (a scrim, a shadow): no brand ink.
            if (a === 0 || (r === g && g === b && (r === 0 || r === 255)))
              return;
            kept.push(`${describe(el)} ${what} rgba(${colour})`);
          });
        }
      }
      if (label === "light") window.__walkLight = drawn;
      return {
        theme: html.getAttribute("data-theme"),
        scheme: html.getAttribute("data-color-scheme"),
        heads: heads.length,
        weakest,
        overlaps: overlaps.slice(0, 8),
        missingParts,
        compared,
        kept: kept.length,
        keptFirst: kept.slice(0, 8),
      };
    },
    [scope, headers, apart, label, brand],
  );
}

// The words (src/managed/tables/labels.ts).
const WORDS = {
  find: "Find",
  findPlaceholder: "Find in this table",
  filter: "Filter",
  sort: "Sort",
  group: "Group",
  stopGrouping: "Stop grouping",
  showColumns: "Show columns",
  rowHeight: "Row height",
  viewOptions: "View options",
  backToOptions: "Back to View options",
  removeFilter: "Remove filter",
  addCondition: "Condition",
  backToSaved: "Back to the saved view",
  loadMore: "Load more",
  newRow: "New row",
  setForTicked: "Set for ticked rows",
  clearTicks: "Clear ticks",
  saved: "Saved",
  valueLabel: "Value",
  columnLabel: "Column",
  conditionLabel: "Condition",
  isNot: "is not",
  findPerson: "Find a person",
  me: "Me",
  openRow: "Open row (Space)",
  previousRow: "Previous row (Alt+↑)",
  nextRow: "Next row (Alt+↓)",
  close: "Close",
  restoreTable: "Restore table",
  showChanges: "Show what changes",
  restore: "Restore",
  cancel: "Cancel",
  nothingToRedo: "Nothing to redo",
  ownCellElsewhere:
    "1 cell was changed by you elsewhere since and stays as it is.",
  columnOptions: (name) => `Column options, ${name}`,
  editColumn: "Edit column",
  addColumnAfter: "Add column after",
  deleteColumn: "Delete",
  addColumn: "Add column",
  done: "Done",
  hideInstead: "Hide it instead",
  removeChoice: "Remove choice",
  blockedDelete:
    "These would break, so it cannot be deleted. Change them first, or hide the column.",
  typeLabel: (type) =>
    ({ text: "Text", number: "Number", formula: "Formula", date: "Date" })[
      type
    ],
  askTitle: (verb, column) => `${verb} “${column}”?`,
  addedToast: (column) => `${column} added`,
  changedToast: (column) => `${column} changed`,
  deletedToast: (column) => `${column} deleted`,
  pickerAdd: (word) => `Add ${word}`,
  choiceInput: (n) => `Choice ${n}`,
  renamedToast: (from, to) => `“${from}” is now “${to}”`,
  onlyForUs: "Only for us",
  showAgain: "Show to customers again",
  sortDescending: "Largest first",
  clearSort: "Stop sorting",
  undo: "Undo",
  atBottom: "At the bottom",
  totals: { sum: "Sum", average: "Average" },
  markedToast: (name) => `${name} is left out of everything made for customers`,
  movedOutOf: (view) => `Moved out of \u201c${view}\u201d`,
  saveForEveryone: "Save for everyone",
  onlyYou: "Only you see this",
  savedForEveryone: (view) =>
    `\u201c${view}\u201d now looks like this for everyone`,
  showMoved: "Show",
  newView: "New view",
  board: "Board",
  boardColumns: "Board columns",
  viewName: "View name",
  newBoardName: "New board",
  // A tab's own menu names its actions as New view's menu does (one name per action).
  renameView: "Rename this view",
  deleteView: "Delete this view",
  deletedView: (view) => `Deleted the view \u201c${view}\u201d`,
  showOnly: (value) => `Show only \u201c${value}\u201d`,
  duplicate: "Duplicate",
  rowsDuplicated: (count) =>
    `${count} ${count === 1 ? "row" : "rows"} duplicated`,
  deleteRows: (count) => (count === 1 ? "Delete row" : `Delete ${count} rows`),
  deleteUndoKeeps: "Undo brings them back with their comments and history.",
  rowsDeleted: (count) => `${count} ${count === 1 ? "row" : "rows"} deleted`,
  rowsRecreated: "came back as new rows",
  deleteAskTitle: (count) => `Delete ${count} rows?`,
  noColumn: (count) =>
    `${count} ${count === 1 ? "value" : "values"} had no column to go to`,
  moveRow: (name) => `Move row ${name}`,
  rowMoved: (name, place, total) =>
    `Moved \u201c${name}\u201d to place ${place} of ${total}`,
  rowMovedChange: "Moved the row",
};
const TOOLS = [WORDS.find, WORDS.filter, WORDS.viewOptions];
const OPTIONS = ["Open", "Doing", "Done"];
const ROWS = 260;
/** The page asks for 100 rows at a time (ROWS_PAGE_SIZE in table-client.ts). */
const PAGE = 100;
const TABLE_TEXT = (title) => `table: 1
title: ${title}
one: task
columns:
  - { key: name, label: Name, type: text }
  - { key: status, label: Status, type: choice, options: [${OPTIONS.join(", ")}] }
  - { key: owner, label: Owner, type: person }
  - { key: due, label: Due, type: date }
  - { key: hours, label: Hours, type: number }
  - { key: paid, label: Paid, type: check }
views:
  - { id: all, name: All tasks, kind: grid }
`;

/** W130 to W139: a table small enough for the row grip (at most 80 rows), in its own order. */
const ORDER_NAMES = ["order-1", "order-2", "order-3", "order-4"];
const ORDER_TEXT = (title) => `table: 1
title: ${title}
one: order
columns:
  - { key: name, label: Name, type: text }
  - { key: status, label: Status, type: choice, options: [${OPTIONS.join(", ")}] }
views:
  - { id: all, name: All, kind: grid }
`;

/** Row n (1 to 260): Status cycles Open, Doing, Done, empty. */
const seedRow = (n) => ({
  cells: {
    name: `walk-${n}`,
    ...(n % 4 === 0 ? {} : { status: OPTIONS[(n % 4) - 1] }),
    due: new Date(Date.UTC(2026, 0, 1 + ((n * 7) % 180)))
      .toISOString()
      .slice(0, 10),
    hours: n,
    paid: n % 2 === 0,
  },
});

export async function tableEditorWalk(
  origin,
  {
    admin,
    adminName,
    reader,
    readerName,
    api,
    check,
    record,
    verify,
    shot,
    personalRootId,
    ownPrincipal,
    folderPrincipal,
  },
) {
  const who = adminName.split(" ")[0];
  const readerWho = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const title = `Walk tasks ${stamp}`;
  const keptTheme = await admin.evaluate(
    (keys) => keys.map((key) => localStorage.getItem(key)),
    THEME_KEYS,
  );

  // ----- seed: the table, 260 rows, and read access for one person on this table only -----
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const second = await folderPrincipal(admin, rootId, readerName);
  check(
    `Setup: ${who} finds both people as grant principals`,
    Boolean(rootId && self?.objectId && second?.objectId),
  );
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Table editor ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [{ principal: self, role: "folder-owner" }],
  });
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title,
    kind: "table",
    yaml: TABLE_TEXT(title),
    schemaVersion: "1",
    dependencySelections: [],
  });
  const tableId = made.body?.id;
  check(
    `Setup: ${who} saves a table of six columns`,
    folder.status === 201 && made.status === 201 && typeof tableId === "string",
    `${folder.status} ${made.status} ${made.body?.code ?? ""}`,
  );
  const rowsPath = `/api/v1/tables/${tableId}/rows`;
  let seeded = 0;
  for (let from = 1; from <= ROWS; from += 130) {
    const batch = Array.from(
      { length: Math.min(130, ROWS - from + 1) },
      (_, i) => seedRow(from + i),
    );
    const added = await api(admin, "POST", rowsPath, { rows: batch });
    if (added.status === 201) seeded += batch.length;
  }
  const access = await api(admin, "GET", `/api/v1/documents/${tableId}/access`);
  const shared = await api(
    admin,
    "PUT",
    `/api/v1/documents/${tableId}/access`,
    {
      grants: [
        ...(access.body?.items ?? []).map((row) => ({
          principal: {
            type: row.principal.type,
            tenantId: row.principal.tenantId,
            objectId: row.principal.objectId,
          },
          role: row.role,
        })),
        { principal: second, role: "reader" },
      ],
    },
    { "If-Match": access.etag },
  );
  check(
    `Setup: ${who} adds ${ROWS} rows by API and gives ${readerWho} read access to this table`,
    seeded === ROWS && access.status === 200 && shared.status === 200,
    `rows ${seeded}, access ${access.status}, share ${shared.status} ${shared.body?.code ?? ""}`,
  );
  // W19 restores the table to this moment (a list only, never written).
  const seededAt = Date.now();

  // ----- raw reads: what the server holds -----
  const readAll = async (page, query = "") => {
    const out = [];
    let after = null;
    do {
      const answer = await api(
        page,
        "GET",
        `${rowsPath}?limit=200${query}${after ? `&after=${encodeURIComponent(after)}` : ""}`,
      );
      if (answer.status !== 200)
        throw new Error(`GET rows answered ${answer.status}`);
      out.push(...answer.body.rows);
      after = answer.body.nextCursor ?? null;
    } while (after);
    return out;
  };
  const rawRows = () => readAll(admin);
  const rawRow = async (id) => (await rawRows()).find((r) => r.id === id);
  const rawByName = async (name) =>
    (await rawRows()).find((r) => r.cells.name === name);
  /** The server ids of the rows with these names, sorted (undelete by id keeps them). */
  const idsByName = async (names) =>
    (await rawRows())
      .filter((r) => names.includes(r.cells.name))
      .map((r) => r.id)
      .sort();
  const filterQuery = (list) =>
    `&filter=${encodeURIComponent(JSON.stringify(list))}`;

  // ----- the page, by its parts -----
  const page = admin;
  await admin
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin })
    .catch(() => undefined);
  const view = page.locator(
    '[data-slot="table-asset-view"][data-state="ready"]',
  );
  const grid = page.locator('[data-slot="table-grid"]');
  const footerCount = page.locator('[data-slot="table-row-count"]');
  const saving = page.locator('[data-slot="table-saving"]');
  const tool = (name) =>
    page
      .locator('[data-slot="table-toolbar"]')
      .getByRole("button", { name, exact: true });
  /** Opens View options, then its page (`sort`, `group` or `columns`) when one is named. */
  const optionsList = (p = page) => p.locator('[data-slot="table-options"]');
  const option = (name, p = page) => p.locator(`[data-option="${name}"]`);
  const openOptions = async (name) => {
    await tool(WORDS.viewOptions).click();
    if (name) await option(name).click();
  };
  /** The columns the person hid, as View options says it ("1 hidden"); closes it again. */
  const expectHidden = async (text) => {
    await openOptions();
    await expect(option("columns")).toContainText(text);
    await page.keyboard.press("Escape");
    await expect(optionsList()).toHaveCount(0);
  };
  const chip = (text) =>
    page
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: text, exact: true });
  const nameCell = (name) =>
    page.locator('[data-slot="table-grid"] tbody tr').filter({
      has: page.locator('td[data-column="name"]', {
        hasText: new RegExp(`^${name}$`),
      }),
    });
  const cell = (name, column) =>
    nameCell(name).locator(`td[data-column="${column}"]`);
  /** The column header that shows the view's sort, descending. */
  const sortArrow = page.locator(
    '[data-slot="table-grid"] thead th[aria-sort="descending"]',
  );
  // The footer says "1 row" for one (rowCountLabel), "N rows" otherwise.
  const countLabel = (total) =>
    new RegExp(
      `^(?:[\\d,]+ of )?${total.toLocaleString("en")} ${total === 1 ? "row" : "rows"}$`,
    );
  const open = async () => {
    await page.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(view).toBeVisible({ timeout: 60000 });
    // "1 row" for one (rowCountLabel), "N rows" otherwise.
    await expect(footerCount).toHaveText(/\brows?$/, { timeout: 60000 });
  };
  /** The grid's own scroll box, to its top or bottom (more pages load as the end shows). */
  const scrollGrid = (to) =>
    page.evaluate((to) => {
      const root = document.querySelector('[data-slot="table-grid"]');
      const box = [...(root?.querySelectorAll("*") ?? [])].find(
        (el) =>
          /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight + 4,
      );
      if (box) box.scrollTop = to === "top" ? 0 : box.scrollHeight;
      return Boolean(box);
    }, to);
  /** Scroll the grid body down one view (minus a row); false once the bottom is reached. */
  const scrollDown = () =>
    page.evaluate(() => {
      const root = document.querySelector('[data-slot="table-grid"]');
      const box = [...(root?.querySelectorAll("*") ?? [])].find(
        (el) =>
          /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight + 4,
      );
      if (!box) return false;
      const before = box.scrollTop;
      box.scrollTop = before + Math.max(36, box.clientHeight - 36);
      return box.scrollTop > before;
    });
  /** Rows are virtualized: scroll from the top, calling `visit` at each stop (capped steps). */
  const sweep = async (name, visit) => {
    await scrollGrid("top");
    // The virtualizer redraws after the scroll event: wait until the first row is
    // drawn, or the first visit reads the rows still drawn where the grid was.
    await expect(
      page.locator('[data-slot="table-grid"] tr[data-index="0"]'),
    ).toHaveCount(1);
    for (let step = 0; step < 80; step += 1) {
      if (await visit()) return true;
      if (!(await scrollDown())) return Boolean(await visit());
      await page.waitForTimeout(150);
    }
    throw new Error(
      `${name}: the grid did not reach its end or the target in 80 scroll steps`,
    );
  };
  /** Scroll until the group heading starting with `prefix` is drawn, then centre it. */
  const scrollToHeading = async (prefix) => {
    const heading = page
      .locator('[data-slot="data-table-group-label"]')
      .filter({ hasText: prefix })
      .first();
    const found = await sweep(
      `scroll to "${prefix}"`,
      async () => (await heading.count()) > 0,
    );
    if (found)
      await heading.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    return found;
  };
  const loadAll = async (total) => {
    await expect
      .poll(
        async () => {
          await scrollGrid("bottom");
          return (await footerCount.innerText()).trim();
        },
        { timeout: 90000, intervals: [400] },
      )
      .toBe(`${total.toLocaleString("en")} rows`);
  };
  /** The body rows in order: a group heading, or a row's name, status and due text. */
  const bodyOrder = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-slot="table-grid"] tbody tr')]
        .map((tr) => {
          const label = tr.querySelector(
            '[data-slot="data-table-group-label"]',
          );
          if (label)
            return { group: label.textContent.replace(/\s+/g, " ").trim() };
          const text = (key) =>
            tr.querySelector(`td[data-column="${key}"]`)?.textContent.trim() ??
            null;
          return {
            name: text("name"),
            status: text("status"),
            due: text("due"),
          };
        })
        .filter((entry) => entry.group !== undefined || entry.name !== null),
    );
  const clipboard = async (text) => {
    await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  };
  const expectRaw = (name, read, expected) =>
    verify(name, () =>
      expect.poll(read, { timeout: 30000, intervals: [300] }).toEqual(expected),
    );
  /**
   * W91 to W99: the screen on `target` as it stands, worn in light, dark and the second theme in
   * turn: its header text at least 4.5:1, nothing crossing, in the second theme no colour kept
   * from light, and a screenshot of each; then the theme the page had is put back.
   */
  const themeChecks = async (target, id, whom, screen, slug, layout) => {
    const had = await target.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    try {
      for (const [theme, label] of THEMES) {
        await wearTheme(target, theme);
        // Colours ease in over 150 ms or so: read them settled.
        await target.waitForTimeout(400);
        const seen = await readScreen(target, {
          ...layout,
          label,
          brand: theme === BRAND,
        });
        record(
          `${id} ${whom}: ${screen} in ${label}: the header text is at least 4.5:1 and nothing crosses`,
          !seen.missing &&
            seen.theme === theme &&
            seen.heads > 0 &&
            seen.weakest !== null &&
            seen.weakest.value >= 4.5 &&
            seen.overlaps.length === 0 &&
            seen.missingParts.length === 0,
          JSON.stringify({
            missing: seen.missing,
            theme: seen.theme,
            heads: seen.heads,
            weakest: seen.weakest,
            overlaps: seen.overlaps,
            missingParts: seen.missingParts,
          }),
        );
        if (theme === BRAND)
          record(
            `${id} ${whom}: ${screen} in ${label}: every colour drawn comes from the theme (none kept from light)`,
            !seen.missing && seen.compared > 0 && seen.kept === 0,
            `${seen.compared} elements compared, ${seen.kept} kept: ${(seen.keptFirst ?? []).join("; ")}`,
          );
        await shot(target, `table-${slug}-${label}`);
      }
    } finally {
      await wearTheme(target, had ?? LIGHT);
    }
    const back = await target.evaluate(() => [
      document.documentElement.getAttribute("data-theme"),
      document.documentElement.getAttribute("data-color-scheme"),
    ]);
    record(
      `W99 ${whom}: after the ${screen} captures the page is back in its own theme (${had})`,
      back[0] === had &&
        back[1] === (had === DARK ? "dark" : had === LIGHT ? "light" : back[1]),
      JSON.stringify(back),
    );
  };
  const GRID_PARTS = [
    '[data-slot="table-tabs"]',
    '[data-slot="table-toolbar"]',
    '[data-slot="table-grid"] [data-slot="data-grid"]',
    '[data-slot="table-new-row"]',
    '[data-slot="table-footer"]',
  ];
  // The column card: its title and field names are its headers; the header, the given parts of
  // its body and its buttons must not cross.
  const CARD_LAYOUT = (...body) => ({
    scope: '[data-slot="table-column-card"]',
    headers:
      '[data-slot="table-column-card-header"] h2, [data-slot="table-column-card"] label',
    apart: [
      '[data-slot="table-column-card-header"]',
      ...body,
      '[data-slot="table-column-card-footer"]',
    ],
  });
  // A question before a change (table-column-ask): its title and its words, apart from its buttons.
  const ASK_LAYOUT = {
    scope: '[data-slot="table-column-ask"]',
    headers:
      '[data-slot="alert-dialog-title"], [data-slot="alert-dialog-description"]',
    apart: [
      '[data-slot="alert-dialog-header"]',
      '[data-slot="alert-dialog-footer"]',
    ],
  };

  try {
    await open();
    const total0 = (await rawRows()).length;

    // ----- W1 -----
    await verify(
      `W1 ${who}: the page draws tab, grid, footer, tools in order`,
      async () => {
        await expect(page.locator('[data-slot="table-tabs"]')).toBeVisible();
        await expect(grid).toBeVisible();
        await expect(footerCount).toHaveText(countLabel(ROWS));
        const xs = [];
        for (const name of TOOLS) {
          await expect(tool(name)).toBeVisible();
          xs.push((await tool(name).boundingBox()).x);
        }
        expect(xs).toEqual([...xs].sort((a, b) => a - b));
      },
    );
    await verify(
      `W1 ${who}: the grid, the new-row line and the footer stack in the window without overlapping`,
      async () => {
        const box = (slot) =>
          page.locator(`[data-slot="${slot}"]`).first().boundingBox();
        const body = await page
          .locator('[data-slot="table-grid"] [data-slot="data-grid"]')
          .boundingBox();
        const newRow = await box("table-new-row");
        const footer = await box("table-footer");
        const viewport = page.viewportSize();
        expect(body.y + body.height).toBeLessThanOrEqual(newRow.y + 0.5);
        expect(newRow.y + newRow.height).toBeLessThanOrEqual(footer.y + 0.5);
        expect(footer.y + footer.height).toBeLessThanOrEqual(
          viewport.height + 0.5,
        );
      },
    );
    for (const [theme, label] of [
      [LIGHT, "light"],
      [DARK, "dark"],
      ...EXTRA_THEMES.map((name) => [name, `theme-${name}`]),
    ]) {
      await page.evaluate(
        ([keys, value]) =>
          keys.forEach((key) => localStorage.setItem(key, value)),
        [THEME_KEYS, theme],
      );
      await open();
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              document.documentElement.getAttribute("data-theme"),
            ),
          {
            timeout: 15000,
          },
        )
        .toBe(theme);
      // The drawn colours are the tokens', not colours of the table's own.
      const drawn = await page.evaluate(() => {
        const read = (property, value) => {
          const probe = document.createElement("div");
          probe.style.setProperty(property, value);
          document.body.append(probe);
          const colour = getComputedStyle(probe).getPropertyValue(property);
          probe.remove();
          return colour;
        };
        const asset = document.querySelector('[data-slot="table-asset-view"]');
        const foot = document.querySelector('[data-slot="table-footer"]');
        return {
          canvas: [
            getComputedStyle(asset).backgroundColor,
            read("background-color", "var(--canvas)"),
          ],
          muted: [
            getComputedStyle(foot).color,
            read("color", "var(--muted-foreground)"),
          ],
        };
      });
      record(
        `W1 ${who}: in ${label} the page's background and footer text are the theme's tokens`,
        drawn.canvas[0] === drawn.canvas[1] &&
          drawn.muted[0] === drawn.muted[1] &&
          Boolean(drawn.canvas[1]) &&
          !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(drawn.canvas[1].trim()),
        JSON.stringify(drawn),
      );
      await shot(page, `table-editor-${label}`);
    }
    await page.evaluate(
      ([keys, value]) =>
        keys.forEach((key) => localStorage.setItem(key, value)),
      [THEME_KEYS, LIGHT],
    );
    await open();

    // ----- W90: the second brand theme differs from light -----
    const brandLabel = THEMES[2][1];
    const brandWorn = await wearTheme(page, BRAND);
    record(
      `W90 ${who}: ${brandLabel} is a second theme: most colour tokens of light differ in it, the accent among them${BRAND === WALK_BRAND ? ", and its corners are wider" : ""}`,
      brandWorn !== null &&
        brandWorn.tokens > 20 &&
        brandWorn.turned * 2 > brandWorn.tokens &&
        Boolean(brandWorn.primary[0]) &&
        brandWorn.primary[0] !== brandWorn.primary[1] &&
        (BRAND !== WALK_BRAND || brandWorn.radius[0] !== brandWorn.radius[1]),
      JSON.stringify(brandWorn),
    );
    await wearTheme(page, LIGHT);

    // ----- W2: type over a number, then undo from the keyboard -----
    const hours3 = (await rawByName("walk-3")).id;
    await cell("walk-3", "hours").click();
    await page.keyboard.type("4242");
    await page.keyboard.press("Enter");
    await verify(
      `W2 ${who}: the typed number shows and the footer says Saved`,
      async () => {
        await expect(cell("walk-3", "hours")).toHaveText("4,242");
        await expect(saving).toHaveText(WORDS.saved);
      },
    );
    const hoursOf = async (id) => (await rawRow(id)).cells.hours;
    await expectRaw(
      `W2 ${who}: the server holds 4242`,
      () => hoursOf(hours3),
      4242,
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W2 ${who}: Undo takes it back (raw 3)`,
      () => hoursOf(hours3),
      3,
    );

    // ----- W21: redo from the keyboard, both keys, and nothing left to redo -----
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expectRaw(
      `W21 ${who}: Ctrl/Cmd+Shift+Z does it again (raw 4242)`,
      () => hoursOf(hours3),
      4242,
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W21 ${who}: undone again (raw 3)`,
      () => hoursOf(hours3),
      3,
    );
    await page.keyboard.press("ControlOrMeta+y");
    await expectRaw(
      `W21 ${who}: Ctrl/Cmd+Y does it again (raw 4242)`,
      () => hoursOf(hours3),
      4242,
    );
    await page.keyboard.press("ControlOrMeta+y");
    await verify(`W21 ${who}: with nothing left it says Nothing to redo`, () =>
      expect(page.getByText(WORDS.nothingToRedo).first()).toBeVisible(),
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W21 ${who}: back to the start (raw 3)`,
      () => hoursOf(hours3),
      3,
    );

    // ----- W22: an undo meets the same cell changed elsewhere and leaves it -----
    await cell("walk-3", "hours").click();
    await page.keyboard.type("4343");
    await page.keyboard.press("Enter");
    await expectRaw(
      `W22 ${who}: the server holds 4343`,
      () => hoursOf(hours3),
      4343,
    );
    const typedRow = await rawRow(hours3);
    const elsewhere = await api(admin, "PATCH", rowsPath, {
      rows: [
        { rowId: hours3, version: typedRow.version, cells: { hours: 5151 } },
      ],
    });
    check(
      `W22 ${who}: the same cell is set to 5151 elsewhere (API)`,
      elsewhere.status === 200,
      `${elsewhere.status} ${elsewhere.body?.code ?? ""}`,
    );
    await page.keyboard.press("ControlOrMeta+z");
    await verify(
      `W22 ${who}: the undo says the cell was changed by you elsewhere`,
      () =>
        expect(page.getByText(WORDS.ownCellElsewhere).first()).toBeVisible(),
    );
    await expectRaw(
      `W22 ${who}: the newer value stays (raw 5151)`,
      () => hoursOf(hours3),
      5151,
    );
    await verify(`W22 ${who}: the cell shows the newer value`, () =>
      expect(cell("walk-3", "hours")).toHaveText("5,151"),
    );
    // Put walk-3 back for the later steps, and read the page again.
    const after = await rawRow(hours3);
    const back = await api(admin, "PATCH", rowsPath, {
      rows: [{ rowId: hours3, version: after.version, cells: { hours: 3 } }],
    });
    check(
      `W22 ${who}: walk-3 is put back to 3 (API)`,
      back.status === 200,
      `${back.status} ${back.body?.code ?? ""}`,
    );
    await open();

    // ----- W3: a choice by typing, then a click selects and Enter opens the picker -----
    // The item's interaction table: "Click a cell: selects it ... Enter opens the editor"; a
    // choice cell's editor is the picker.
    const row5 = (await rawByName("walk-5")).id;
    await cell("walk-5", "status").click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Do");
    await page.keyboard.press("Enter");
    await expectRaw(
      `W3 ${who}: typing "Do" in a choice stores the first option that fits`,
      async () => (await rawRow(row5)).cells.status,
      "Doing",
    );
    // The picker draws in a popover that Radix may portal outside the cell, so it is found on
    // the page, not under the cell.
    const picker = page.locator('[data-slot="table-cell-picker"]');
    const pickerInput = picker.locator('[data-slot="table-cell-picker-input"]');
    const pickerOption = (name) =>
      picker
        .locator('[data-slot="table-cell-picker-list"]')
        .getByRole("option", { name, exact: true });
    const statusOf = async (id) => (await rawRow(id)).cells.status;
    const row6 = (await rawByName("walk-6")).id;
    const picked = cell("walk-6", "status");
    await picked.click();
    const first = await picker.count();
    await page.keyboard.press("Enter");
    await verify(
      `W3 ${who}: a click selects, Enter opens the picker`,
      async () => {
        expect(first).toBe(0);
        await expect(picker).toHaveCount(1);
        await expect(pickerInput).toBeFocused();
      },
    );
    await verify(
      `W3 ${who}: the list shows the column's options (${OPTIONS.join(", ")}) by their words`,
      async () => {
        for (const option of OPTIONS)
          await expect(pickerOption(option)).toBeVisible();
      },
    );
    await page.keyboard.press("Escape");
    await verify(`W3 ${who}: Escape closes the picker`, () =>
      expect(picker).toHaveCount(0),
    );
    await expectRaw(
      `W3 ${who}: Escape changes nothing (raw still Doing)`,
      () => statusOf(row6),
      "Doing",
    );
    await picked.click();
    await page.keyboard.press("Enter");
    await pickerOption("Done").click();
    await verify(`W3 ${who}: a click on an option closes the picker`, () =>
      expect(picker).toHaveCount(0),
    );
    await expectRaw(
      `W3 ${who}: a click on "Done" stores it (raw)`,
      () => statusOf(row6),
      "Done",
    );
    await expect(picked).toHaveText("Done");
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(1);
    await page.keyboard.press("Enter");
    await verify(
      `W3 ${who}: Enter, Enter on a filled cell closes the picker`,
      () => expect(picker).toHaveCount(0),
    );
    await expectRaw(
      `W3 ${who}: Enter, Enter leaves the value (raw still Done), never Clear`,
      () => statusOf(row6),
      "Done",
    );

    // ----- W4: three rows by typing, a pasted block over the edge, one undo -----
    await loadAll(total0);
    const line = page
      .locator('[data-slot="table-new-row"]')
      .getByLabel(WORDS.newRow);
    for (const n of [1, 2, 3]) {
      await line.fill(`added-${n}`);
      await line.press("Enter");
      await expect(footerCount).toHaveText(countLabel(total0 + n), {
        timeout: 30000,
      });
    }
    check(
      `W4 ${who}: the footer counts ${total0 + 3} rows and the three rows are on the server`,
      (await rawRows()).filter((r) => r.cells.name?.startsWith("added-"))
        .length === 3,
    );
    await scrollGrid("bottom");
    await cell("added-3", "name").click();
    await clipboard("pasted-1\tDoing\npasted-2\tDone\npasted-3\tOpen");
    await page.keyboard.press("ControlOrMeta+v");
    await verify(
      `W4 ${who}: the block makes two more rows (${total0 + 5})`,
      () =>
        expect(footerCount).toHaveText(countLabel(total0 + 5), {
          timeout: 30000,
        }),
    );
    await expectRaw(
      `W4 ${who}: the pasted rows are on the server`,
      async () =>
        (await rawRows())
          .map((r) => r.cells.name)
          .filter((name) => name?.startsWith("pasted-"))
          .sort(),
      ["pasted-1", "pasted-2", "pasted-3"],
    );
    await page.keyboard.press("ControlOrMeta+z");
    await verify(`W4 ${who}: one Undo removes the rows the paste made`, () =>
      expect(footerCount).toHaveText(countLabel(total0 + 3), {
        timeout: 30000,
      }),
    );
    await expectRaw(
      `W4 ${who}: raw, the two made rows are gone`,
      async () => (await rawRows()).length,
      total0 + 3,
    );

    // The new-row line's steps (W153, W154, W157, W161) run here, with every row loaded. Ctrl/Cmd+Z
    // pressed in the line is the table's undo only while the line is empty (W168), so each undo
    // here is pressed on a Name cell drawn near the end of the grid: added-1's by default,
    // which these steps never change.
    const undoFromGrid = async (name = "added-1") => {
      await scrollGrid("bottom");
      await cell(name, "name").click();
      await page.keyboard.press("ControlOrMeta+z");
    };
    const kept = total0 + 3;

    // ----- W153: three rows by typing, the focus stays in the new-row line -----
    for (const n of [1, 2, 3]) {
      await line.click();
      await page.keyboard.type(`typed-${n}`);
      await page.keyboard.press("Enter");
      await verify(
        `W153 ${who}: Enter on "typed-${n}" adds a row (${kept + n}); the focus stays in the emptied line`,
        async () => {
          await expect(footerCount).toHaveText(countLabel(kept + n), {
            timeout: 30000,
          });
          await expect(line).toHaveValue("");
          await expect(line).toBeFocused();
        },
      );
    }
    await expectRaw(
      `W153 ${who}: the three typed rows are on the server, named as typed`,
      async () =>
        (await rawRows())
          .map((r) => r.cells.name)
          .filter((name) => name?.startsWith("typed-"))
          .sort(),
      ["typed-1", "typed-2", "typed-3"],
    );
    for (const n of [3, 2, 1]) {
      await undoFromGrid();
      await expect(footerCount).toHaveText(countLabel(kept + n - 1), {
        timeout: 30000,
      });
    }
    await expectRaw(
      `W153 ${who}: three undos from the grid remove the typed rows (raw ${kept})`,
      async () => (await rawRows()).length,
      kept,
    );

    // ----- W154: two lines of several columns pasted into the new-row line -----
    // The line spreads a pasted line over the editable columns in order (Name, Status, Owner, Due,
    // Hours, Paid), so Owner is left empty by an empty field.
    await line.click();
    await clipboard(
      "w154-a\tDoing\t\t20.01.2027\t5\nw154-b\tDone\t\t21.01.2027\t6",
    );
    await page.keyboard.press("ControlOrMeta+v");
    await verify(`W154 ${who}: the paste makes two rows (${kept + 2})`, () =>
      expect(footerCount).toHaveText(countLabel(kept + 2), { timeout: 30000 }),
    );
    await expectRaw(
      `W154 ${who}: each value is in its column on the server, the dotted date stored as ISO`,
      async () =>
        (await rawRows())
          .filter((r) => r.cells.name?.startsWith("w154-"))
          .sort((a, b) => a.cells.name.localeCompare(b.cells.name))
          .map((r) => [
            r.cells.name,
            r.cells.status ?? null,
            r.cells.owner ?? null,
            r.cells.due ?? null,
            r.cells.hours ?? null,
          ]),
      [
        ["w154-a", "Doing", null, "2027-01-20", 5],
        ["w154-b", "Done", null, "2027-01-21", 6],
      ],
    );
    await scrollGrid("bottom");
    await verify(
      `W154 ${who}: the grid shows the pasted values, the date as the grid shows dates (not as pasted)`,
      async () => {
        await expect(cell("w154-a", "status")).toHaveText("Doing", {
          timeout: 30000,
        });
        await expect(cell("w154-a", "hours")).toHaveText("5");
        const due = (await cell("w154-a", "due").innerText()).trim();
        expect(due).not.toBe("20.01.2027");
        // The year is drawn only for a day far from today; the cell always carries the whole date.
        expect(due).toMatch(/^20 Jan(?: 2027)?$/);
        const day = cell("w154-a", "due").locator("time");
        await expect(day).toHaveAttribute("datetime", "2027-01-20");
      },
    );
    await undoFromGrid();
    await verify(`W154 ${who}: one undo removes both pasted rows`, () =>
      expect(footerCount).toHaveText(countLabel(kept), { timeout: 30000 }),
    );
    await expectRaw(
      `W154 ${who}: raw, the pasted rows are gone`,
      async () =>
        (await rawRows()).filter((r) => r.cells.name?.startsWith("w154-"))
          .length,
      0,
    );

    // ----- W157: 40 more rows; the column headers and the new-row line stay -----
    await line.click();
    await clipboard(
      Array.from({ length: 40 }, (_, i) => `w157-${i + 1}\tOpen`).join("\n"),
    );
    await page.keyboard.press("ControlOrMeta+v");
    await verify(`W157 ${who}: the paste makes 40 rows (${kept + 40})`, () =>
      expect(footerCount).toHaveText(countLabel(kept + 40), { timeout: 30000 }),
    );
    const gridHead = page.locator('[data-slot="table-grid"] thead').first();
    await scrollGrid("top");
    await page.waitForTimeout(200);
    const headAtTop = await gridHead.boundingBox();
    await scrollGrid("bottom");
    await page.waitForTimeout(200);
    await verify(
      `W157 ${who}: scrolled to the end, the column headers stay where they were, at the top`,
      async () => {
        await expect(cell("w157-40", "name")).toBeVisible({ timeout: 30000 });
        await expect(gridHead).toBeInViewport();
        const headAtEnd = await gridHead.boundingBox();
        expect(Math.abs(headAtEnd.y - headAtTop.y)).toBeLessThanOrEqual(1);
      },
    );
    await verify(
      `W157 ${who}: the new-row line is still in view and takes the focus`,
      async () => {
        await expect(line).toBeInViewport();
        await line.click();
        await expect(line).toBeFocused();
      },
    );
    // added-1 is 40 rows up now and may not be drawn: the undo is pressed on the last made row.
    await undoFromGrid("w157-40");
    await verify(`W157 ${who}: one undo removes the 40 rows (${kept})`, () =>
      expect(footerCount).toHaveText(countLabel(kept), { timeout: 30000 }),
    );
    await expectRaw(
      `W157 ${who}: raw, the 40 rows are gone`,
      async () => (await rawRows()).length,
      kept,
    );

    // ----- W161: typed text survives a click away from the new-row line -----
    await line.click();
    await page.keyboard.type("w161-kept");
    await footerCount.click();
    await verify(
      `W161 ${who}: clicking away keeps the typed text as a row (${kept + 1}) and empties the line`,
      async () => {
        await expect(footerCount).toHaveText(countLabel(kept + 1), {
          timeout: 30000,
        });
        await expect(line).toHaveValue("");
      },
    );
    await expectRaw(
      `W161 ${who}: the kept row is on the server`,
      async () =>
        (await rawRows()).filter((r) => r.cells.name === "w161-kept").length,
      1,
    );
    // The undo is pressed in the grid (W168 walks Ctrl/Cmd+Z in the empty line itself).
    await undoFromGrid();
    await verify(
      `W161 ${who}: an undo from the grid removes the row (${kept})`,
      () =>
        expect(footerCount).toHaveText(countLabel(kept), { timeout: 30000 }),
    );
    await expectRaw(
      `W161 ${who}: raw, the kept row is gone`,
      async () => (await rawRows()).length,
      kept,
    );

    // ----- W168: Ctrl/Cmd+Z in an empty new-row line is the person's undo; with text it is not -----
    const hours168 = async () => (await rawByName("walk-5")).cells.hours;
    const was168 = await hours168();
    await scrollGrid("top");
    await cell("walk-5", "hours").click();
    await page.keyboard.type("99");
    await page.keyboard.press("Enter");
    await expectRaw(
      `W168 ${who}: walk-5's Hours typed as 99 is saved (raw)`,
      hours168,
      99,
    );
    const undone168 = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: /^Undone/ });
    await line.click();
    await expect(line).toHaveValue("");
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W168 ${who}: Ctrl/Cmd+Z in the empty line puts walk-5's Hours back to ${was168} (raw)`,
      hours168,
      was168,
    );
    await verify(
      `W168 ${who}: a toast starts "Undone" and the focus stays in the line`,
      async () => {
        await expect(undone168.first()).toBeVisible({ timeout: 30000 });
        await expect(line).toBeFocused();
      },
    );
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expectRaw(
      `W168 ${who}: Ctrl/Cmd+Shift+Z in the empty line does it again: Hours 99 (raw)`,
      hours168,
      99,
    );
    await verify(`W168 ${who}: a toast says "Done again"`, () =>
      expect(
        page.locator("[data-sonner-toast]").filter({ hasText: "Done again" }),
      ).not.toHaveCount(0, { timeout: 30000 }),
    );
    // With text in the line the key is the field's own undo: no person's undo, Hours stays 99.
    const undoneNow168 = await undone168.count();
    await line.click();
    await page.keyboard.type("abc");
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(800);
    check(
      `W168 ${who}: Ctrl/Cmd+Z with text in the line shows no new "Undone" toast`,
      (await undone168.count()) <= undoneNow168,
    );
    await expectRaw(
      `W168 ${who}: with text in the line walk-5's Hours stays 99 (raw)`,
      hours168,
      99,
    );
    await line.fill("");
    await expect(line).toHaveValue("");
    // One undo from the grid puts walk-5 back.
    await cell("walk-5", "name").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W168 ${who}: a grid undo puts walk-5's Hours back to ${was168} (raw)`,
      hours168,
      was168,
    );

    // ----- W5: tick three rows, change Status for all -----
    await scrollGrid("top");
    const ids5 = [];
    for (const n of [7, 8, 9]) {
      ids5.push((await rawByName(`walk-${n}`)).id);
      await nameCell(`walk-${n}`).getByRole("checkbox").click();
    }
    const bar = page.locator('[data-slot="table-ticked-bar"]');
    await verify(`W5 ${who}: the bar over the grid says 3 rows ticked`, () =>
      expect(bar.locator('[data-slot="table-ticked-count"]')).toHaveText(
        "3 rows ticked",
      ),
    );
    await bar.getByLabel(WORDS.columnLabel).selectOption({ label: "Status" });
    await bar.getByLabel(WORDS.valueLabel).fill("Done");
    await bar.getByRole("button", { name: WORDS.setForTicked }).click();
    await expectRaw(
      `W5 ${who}: all three ticked rows hold Done on the server`,
      async () =>
        (await rawRows())
          .filter((r) => ids5.includes(r.id))
          .map((r) => r.cells.status),
      ["Done", "Done", "Done"],
    );
    await bar.getByRole("button", { name: WORDS.clearTicks }).click();
    await expect(bar).toHaveCount(0);

    // ----- W159: three ticked rows; a choice typed into one ticked row's cell sets all three -----
    // walk-7 to walk-9 hold Done since W5.
    const statusOfTicked = async () =>
      (await rawRows())
        .filter((r) => ids5.includes(r.id))
        .map((r) => r.cells.status ?? null);
    for (const n of [7, 8, 9])
      await nameCell(`walk-${n}`).getByRole("checkbox").click();
    await expect(bar.locator('[data-slot="table-ticked-count"]')).toHaveText(
      "3 rows ticked",
    );
    await cell("walk-8", "status").click();
    // A letter on the selected cell opens the picker holding it; the rest is typed in the picker.
    await page.keyboard.type("D");
    await expect(picker).toHaveCount(1);
    await expect(pickerInput).toBeFocused();
    await page.keyboard.type("o");
    await page.keyboard.press("Enter");
    await expectRaw(
      `W159 ${who}: "Do" typed into ticked walk-8's Status sets Doing in all three ticked rows (raw)`,
      statusOfTicked,
      ["Doing", "Doing", "Doing"],
    );
    await verify(
      `W159 ${who}: the grid shows Doing in the three rows`,
      async () => {
        for (const n of [7, 8, 9])
          await expect(cell(`walk-${n}`, "status")).toHaveText("Doing", {
            timeout: 30000,
          });
      },
    );
    await cell("walk-8", "status").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W159 ${who}: one Ctrl/Cmd+Z puts all three back to Done (raw)`,
      statusOfTicked,
      ["Done", "Done", "Done"],
    );
    await bar.getByRole("button", { name: WORDS.clearTicks }).click();
    await expect(bar).toHaveCount(0);

    // ----- W6: a range of Hours -----
    await cell("walk-10", "hours").click();
    await cell("walk-14", "hours").click({ modifiers: ["Shift"] });
    const statusBar = page.locator('[data-slot="data-table-status-bar"]');
    await verify(
      `W6 ${who}: five Hours show count 5, sum 60, average 12 once`,
      async () => {
        await expect(statusBar).toContainText("60");
        const text = (await statusBar.innerText()).replace(/\s+/g, " ");
        expect(text.match(/\b60\b/g)?.length).toBe(1);
        expect(text.match(/\b12\b/g)?.length).toBe(1);
        expect(text.match(/\b5\b/g)?.length).toBe(1);
      },
    );
    await verify(
      `W6 ${who}: the row count shows once, in the footer, not again in the grid's bar`,
      async () => {
        await expect(footerCount).toHaveText(/\brows$/);
        const text = (await statusBar.innerText()).replace(/\s+/g, " ");
        expect(text).not.toMatch(/\brows?\b/);
      },
    );

    // ----- W7: the people search (the people slice must be on main) -----
    const search = await api(
      admin,
      "GET",
      `/api/v1/tables/${tableId}/people?q=Ch`,
    );
    const person = (search.body?.people ?? []).find(
      (p) => p.displayName === readerName,
    );
    check(
      `W7 ${who}: the people search for "Ch" lists ${readerWho} (200)`,
      search.status === 200 && Boolean(person?.id),
      `${search.status} ${search.body?.code ?? ""}`,
    );
    // The cell's own picker: open the Owner cell of walk-12, type "Ch", pick the person found.
    const row12 = (await rawByName("walk-12")).id;
    const ownerOf = async () => (await rawRow(row12)).cells.owner;
    const ownerCell = cell("walk-12", "owner");
    await ownerCell.click();
    await page.keyboard.press("Enter");
    await verify(`W7 ${who}: the Owner cell opens the person picker`, () =>
      expect(picker).toHaveCount(1),
    );
    await page.keyboard.type("Ch");
    const found = picker
      .locator('[data-slot="table-cell-picker-list"]')
      .getByRole("option")
      .filter({ hasText: readerName });
    await verify(
      `W7 ${who}: typing "Ch" in the picker lists ${readerWho} by name`,
      () => expect(found.first()).toBeVisible({ timeout: 15000 }),
    );
    await found.first().click();
    await verify(`W7 ${who}: picking a person closes the picker`, () =>
      expect(picker).toHaveCount(0),
    );
    await expectRaw(
      `W7 ${who}: the row keeps ${readerWho}'s id (raw)`,
      ownerOf,
      person?.id,
    );
    await verify(`W7 ${who}: the Owner cell shows ${readerWho}'s name`, () =>
      expect(ownerCell).toContainText(readerName, { timeout: 15000 }),
    );
    await ownerCell.click();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(1);
    await page.keyboard.press("Enter");
    await verify(
      `W7 ${who}: Enter, Enter on the filled person cell closes the picker`,
      () => expect(picker).toHaveCount(0),
    );
    await expectRaw(
      `W7 ${who}: Enter, Enter keeps ${readerWho}'s id (raw)`,
      ownerOf,
      person?.id,
    );

    // ----- W160: Delete over a range of choice and person cells; one value pasted on a range -----
    // walk-11 to walk-13: Status Done, none and Open as seeded, walk-12's Owner set in W7.
    const ids160 = [];
    for (const n of [11, 12, 13])
      ids160.push((await rawByName(`walk-${n}`)).id);
    const range160 = async () =>
      (await rawRows())
        .filter((r) => ids160.includes(r.id))
        .sort((a, b) => ids160.indexOf(a.id) - ids160.indexOf(b.id))
        .map((r) => [r.cells.status ?? null, r.cells.owner ?? null]);
    const before160 = await range160();
    await cell("walk-11", "status").click();
    await cell("walk-13", "owner").click({ modifiers: ["Shift"] });
    await page.keyboard.press("Delete");
    await expectRaw(
      `W160 ${who}: Delete over Status and Owner of three rows empties every cell (raw)`,
      range160,
      [
        [null, null],
        [null, null],
        [null, null],
      ],
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W160 ${who}: one Ctrl/Cmd+Z brings every cleared value back (raw)`,
      range160,
      before160,
    );
    // walk-10's Status (Doing) copied, then pasted onto Status of walk-11 to walk-13.
    const copied160 = (await rawByName("walk-10")).cells.status;
    await cell("walk-10", "status").click();
    await page.keyboard.press("ControlOrMeta+c");
    await cell("walk-11", "status").click();
    await cell("walk-13", "status").click({ modifiers: ["Shift"] });
    await page.keyboard.press("ControlOrMeta+v");
    await expectRaw(
      `W160 ${who}: one copied Status (${copied160}) pasted on a range of three fills every cell (raw)`,
      async () => (await range160()).map(([status]) => status),
      [copied160, copied160, copied160],
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W160 ${who}: one Ctrl/Cmd+Z puts the three Status values back (raw)`,
      range160,
      before160,
    );

    // ----- W163: Enter on a Status cell inside a range of several columns picks once for the range -----
    // Same rows as W160 (walk-11 to walk-13, back as seeded); Owner sits right of Status and is no
    // choice column.
    const toastOf = (text) =>
      page.locator("[data-sonner-toast]").filter({ hasText: text });
    const statusCellOf = (n) =>
      page.locator(
        `[data-grid-row="${ids160[n - 11]}"][data-grid-col="status"]`,
      );
    const statuses163 = async () => (await range160()).map(([s]) => s);
    const owners163 = async () => (await range160()).map(([, o]) => o);
    const ownersBefore163 = await owners163();
    const statusesBefore163 = await statuses163();
    await cell("walk-11", "status").click();
    await cell("walk-13", "owner").click({ modifiers: ["Shift"] });
    // Focus alone keeps the library's selection of the range.
    await statusCellOf(11).focus();
    await page.keyboard.press("Enter");
    await verify(
      `W163 ${who}: Enter on Status inside a range of 3 rows by 2 columns opens the picker once`,
      () => expect(picker).toHaveCount(1),
    );
    await pickerOption("Doing").click();
    await verify(`W163 ${who}: picking a word closes the picker`, () =>
      expect(picker).toHaveCount(0),
    );
    await expectRaw(
      `W163 ${who}: the three Status cells hold Doing, Owner is unchanged (raw)`,
      range160,
      before160.map(([, owner]) => ["Doing", owner]),
    );
    await verify(
      `W163 ${who}: one toast says "Set 3 cells; 3 skipped: not a choice column"`,
      () =>
        expect(
          toastOf("Set 3 cells; 3 skipped: not a choice column"),
        ).toHaveCount(1, { timeout: 30000 }),
    );
    await verify(
      `W163 ${who}: the grid shows Doing in the three rows`,
      async () => {
        for (const n of [11, 12, 13])
          await expect(cell(`walk-${n}`, "status")).toHaveText("Doing", {
            timeout: 30000,
          });
      },
    );
    await cell("walk-11", "status").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W163 ${who}: one Ctrl/Cmd+Z puts all three Status cells back, Owner as before (raw)`,
      range160,
      before160,
    );
    await verify(`W163 ${who}: a toast starts "Undone"`, () =>
      expect(toastOf(/Undone/).first()).toBeVisible({ timeout: 30000 }),
    );
    // A range of Status alone: every cell is a choice cell, nothing is skipped.
    await cell("walk-11", "status").click();
    await cell("walk-13", "status").click({ modifiers: ["Shift"] });
    await statusCellOf(11).focus();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(1);
    await pickerOption("Doing").click();
    await expectRaw(
      `W163 ${who}: a range of Status alone gets the word in all three cells (raw)`,
      statuses163,
      ["Doing", "Doing", "Doing"],
    );
    await verify(
      `W163 ${who}: the toast says "Set 3 cells" with nothing skipped`,
      () =>
        expect(toastOf(/Set 3 cells(?!;)/)).toHaveCount(1, { timeout: 30000 }),
    );
    await cell("walk-11", "status").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W163 ${who}: one Ctrl/Cmd+Z puts the three Status cells back (raw)`,
      async () => [await statuses163(), await owners163()],
      [statusesBefore163, ownersBefore163],
    );

    // ----- W164: delete rows from the ticked bar and the cell's menu; one undo brings them back -----
    // walk-15 and walk-16: neighbours near the top, no other step changes them.
    await scrollGrid("top");
    const shape164 = async () =>
      (await rawRows()).map((r) =>
        JSON.stringify(Object.entries(r.cells).sort()),
      );
    const before164 = await shape164();
    const count164 = before164.length;
    const ids164 = await idsByName(["walk-15", "walk-16"]);
    for (const n of [15, 16])
      await nameCell(`walk-${n}`).getByRole("checkbox").click();
    await expect(bar.locator('[data-slot="table-ticked-count"]')).toHaveText(
      "2 rows ticked",
    );
    await bar
      .getByRole("button", { name: WORDS.deleteRows(2), exact: true })
      .click();
    await verify(`W164 ${who}: the toast says "${WORDS.rowsDeleted(2)}"`, () =>
      expect(toastOf(WORDS.rowsDeleted(2))).toHaveCount(1, { timeout: 30000 }),
    );
    await expectRaw(
      `W164 ${who}: the two rows are gone on the server (raw count ${count164 - 2}, no walk-15 or walk-16)`,
      async () => {
        const rows = await rawRows();
        return [
          rows.length,
          rows.some((r) => ["walk-15", "walk-16"].includes(r.cells.name)),
        ];
      },
      [count164 - 2, false],
    );
    await verify(`W164 ${who}: the ticks clear with the rows`, () =>
      expect(bar).toHaveCount(0),
    );
    await cell("walk-14", "name").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W164 ${who}: one Ctrl/Cmd+Z brings both back with their values and places (raw, compared without ids)`,
      shape164,
      before164,
    );
    await expectRaw(
      `W164 ${who}: the undo brings the same rows back, by id (raw ids of walk-15 and walk-16)`,
      () => idsByName(["walk-15", "walk-16"]),
      ids164,
    );
    await verify(
      `W164 ${who}: no toast says the rows "${WORDS.rowsRecreated}"`,
      () => expect(toastOf(WORDS.rowsRecreated)).toHaveCount(0),
    );
    // The cell's own menu.
    await cell("walk-15", "status").click({ button: "right" });
    await verify(
      `W164 ${who}: the cell's menu offers "${WORDS.deleteRows(1)}"`,
      () =>
        expect(
          page.getByRole("menuitem", {
            name: WORDS.deleteRows(1),
            exact: true,
          }),
        ).toBeVisible(),
    );
    await page
      .getByRole("menuitem", { name: WORDS.deleteRows(1), exact: true })
      .click();
    await verify(
      `W164 ${who}: the menu's delete says "${WORDS.rowsDeleted(1)}"`,
      () =>
        expect(toastOf(WORDS.rowsDeleted(1))).toHaveCount(1, {
          timeout: 30000,
        }),
    );
    await expectRaw(
      `W164 ${who}: walk-15 is gone on the server (raw count ${count164 - 1})`,
      async () => (await rawRows()).length,
      count164 - 1,
    );
    await cell("walk-14", "name").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W164 ${who}: Ctrl/Cmd+Z brings walk-15 back in its place (raw)`,
      shape164,
      before164,
    );
    // Above 20 rows one ask comes first: walk-1, then Shift+click walk-30 ticks the run between.
    // The grid draws only the rows near its view, and the undo above left it at walk-14.
    await scrollGrid("top");
    await nameCell("walk-1").getByRole("checkbox").click();
    for (let tries = 0; tries < 15; tries += 1) {
      if ((await nameCell("walk-30").count()) > 0) break;
      await grid.hover();
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(150);
    }
    await nameCell("walk-30")
      .getByRole("checkbox")
      .click({ modifiers: ["Shift"] });
    const tickedText164 = await bar
      .locator('[data-slot="table-ticked-count"]')
      .innerText();
    const ticked164 = Number(tickedText164.match(/\d+/)?.[0] ?? 0);
    check(
      `W164 ${who}: Shift+click ticks a run of more than 20 rows ("${tickedText164}")`,
      ticked164 > 20,
    );
    await bar
      .getByRole("button", { name: WORDS.deleteRows(ticked164), exact: true })
      .click();
    const ask164 = page.locator('[data-slot="table-delete-rows-ask"]');
    await verify(
      `W164 ${who}: the ask "${WORDS.deleteAskTitle(ticked164)}" shows`,
      () =>
        expect(
          ask164.getByText(WORDS.deleteAskTitle(ticked164), { exact: true }),
        ).toBeVisible(),
    );
    await verify(
      `W164 ${who}: the ask's description is the warning "${WORDS.deleteUndoKeeps}"`,
      () => expect(ask164).toContainText(WORDS.deleteUndoKeeps),
    );
    await ask164
      .getByRole("button", { name: WORDS.cancel, exact: true })
      .click();
    await verify(`W164 ${who}: Cancel closes the ask`, () =>
      expect(ask164).toHaveCount(0),
    );
    await expectRaw(
      `W164 ${who}: after Cancel nothing is deleted (raw)`,
      shape164,
      before164,
    );
    await bar.getByRole("button", { name: WORDS.clearTicks }).click();
    await expect(bar).toHaveCount(0);
    await scrollGrid("top");

    // ----- W8: Find, after a reload so that pages are waiting again -----
    await open();
    await tool(WORDS.find).click();
    const finder = page.getByLabel(WORDS.findPlaceholder);
    await finder.fill("walk-7");
    await verify(
      `W8 ${who}: only matching rows show, and the note says more wait`,
      async () => {
        await expect(
          page.getByText(`Found in the first ${PAGE} rows.`),
        ).toBeVisible();
        const names = await page
          .locator('td[data-column="name"]')
          .allInnerTexts();
        expect(names.length).toBeGreaterThan(0);
        expect(names.every((name) => name.includes("walk-7"))).toBe(true);
      },
    );
    await page.getByRole("button", { name: WORDS.loadMore }).click();
    await verify(
      `W8 ${who}: Load more reads the next page and the note counts it`,
      () =>
        expect(
          page.getByText(`Found in the first ${PAGE * 2} rows.`),
        ).toBeVisible({
          timeout: 30000,
        }),
    );
    await finder.press("Escape");

    // ----- W9: Filter Status is Open -----
    const onlyOpen = filterQuery([{ key: "status", op: "is", value: "Open" }]);
    const openCount = (await readAll(admin, onlyOpen)).length;
    const addOpenFilter = async () => {
      await tool(WORDS.filter).click();
      const menu = page.locator('[data-slot="table-filter-menu"]');
      await menu.getByRole("button", { name: WORDS.addCondition }).click();
      await menu.getByRole("combobox", { name: WORDS.valueLabel }).click();
      await page.getByRole("option", { name: "Open", exact: true }).click();
      // The value list fades out after the pick; an Escape pressed while it
      // is still there closes the list, not the menu.
      await expect(page.getByRole("listbox")).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
    };
    await addOpenFilter();
    await verify(
      `W9 ${who}: chip "Status is Open", footer ${openCount} rows`,
      async () => {
        await expect(chip("Status is Open")).toBeVisible();
        await expect(footerCount).toHaveText(countLabel(openCount), {
          timeout: 30000,
        });
      },
    );
    const drawnOpen = (await bodyOrder()).filter(
      (entry) => entry.name !== undefined,
    );
    check(
      `W9 ${who}: rows are drawn and every one is an Open row`,
      drawnOpen.length > 0 &&
        drawnOpen.every((entry) => entry.status === "Open"),
    );
    await page
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await verify(`W9 ${who}: Remove filter brings every row back`, () =>
      expect(footerCount).toHaveText(countLabel(total0 + 3), {
        timeout: 30000,
      }),
    );

    // ----- W120: a cell's menu: Show only its value -----
    // Every value here is short (under 24 characters), so the label is not cut.
    const showValue = (await rawByName("walk-5")).cells.status;
    const showQuery = filterQuery([
      { key: "status", op: "is", value: showValue },
    ]);
    const showCount = (await readAll(admin, showQuery)).length;
    await scrollGrid("top");
    await cell("walk-5", "status").click({ button: "right" });
    await verify(
      `W120 ${who}: the cell's menu offers "${WORDS.showOnly(showValue)}"`,
      () =>
        expect(
          page.getByRole("menuitem", {
            name: WORDS.showOnly(showValue),
            exact: true,
          }),
        ).toBeVisible(),
    );
    await page
      .getByRole("menuitem", { name: WORDS.showOnly(showValue), exact: true })
      .click();
    await verify(
      `W120 ${who}: chip "Status is ${showValue}", footer ${showCount} rows (the server's raw count)`,
      async () => {
        await expect(chip(`Status is ${showValue}`)).toBeVisible();
        await expect(footerCount).toHaveText(countLabel(showCount), {
          timeout: 30000,
        });
      },
    );
    await page
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await verify(`W120 ${who}: Remove filter brings every row back`, () =>
      expect(footerCount).toHaveText(countLabel(total0 + 3), {
        timeout: 30000,
      }),
    );

    // ----- W166: a row typed while Show only is on carries the filtered value and stays in view -----
    const filtered166 = `filtered-${stamp}`;
    await scrollGrid("top");
    await cell("walk-5", "status").click({ button: "right" });
    await page
      .getByRole("menuitem", { name: WORDS.showOnly(showValue), exact: true })
      .click();
    await expect(chip(`Status is ${showValue}`)).toBeVisible();
    await expect(footerCount).toHaveText(countLabel(showCount), {
      timeout: 30000,
    });
    await line.fill(filtered166);
    await line.press("Enter");
    await expectRaw(
      `W166 ${who}: the row typed under "Status is ${showValue}" holds ${showValue} (raw)`,
      async () =>
        (await rawRows()).find((r) => r.cells.name === filtered166)?.cells
          .status,
      showValue,
    );
    await verify(
      `W166 ${who}: the new row stays in view and the footer counts it (${showCount + 1})`,
      async () => {
        await expect(footerCount).toHaveText(countLabel(showCount + 1), {
          timeout: 30000,
        });
        await scrollGrid("bottom");
        await expect(cell(filtered166, "name")).toBeVisible({
          timeout: 30000,
        });
        await expect(cell(filtered166, "status")).toHaveText(showValue);
      },
    );
    await cell(filtered166, "name").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W166 ${who}: one Ctrl/Cmd+Z removes the row (raw)`,
      async () => (await rawRows()).length,
      total0 + 3,
    );
    await page
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await expect(footerCount).toHaveText(countLabel(total0 + 3), {
      timeout: 30000,
    });

    // ----- W121: Shift+Enter makes a row right below -----
    await scrollGrid("top");
    const idsBefore = (await rawRows()).map((r) => r.id);
    const sourceAt = idsBefore.indexOf((await rawByName("walk-5")).id);
    const belowName = `below-${stamp}`;
    await cell("walk-5", "name").click();
    await page.keyboard.press("Shift+Enter");
    await verify(
      `W121 ${who}: Shift+Enter makes one row (${total0 + 4}) and the server puts it right after walk-5`,
      async () => {
        await expect(footerCount).toHaveText(countLabel(total0 + 4), {
          timeout: 30000,
        });
        await expect
          .poll(
            async () => {
              const ids = (await rawRows()).map((r) => r.id);
              return (
                ids.length === idsBefore.length + 1 &&
                !idsBefore.includes(ids[sourceAt + 1]) &&
                ids[sourceAt] === idsBefore[sourceAt]
              );
            },
            { timeout: 30000, intervals: [300] },
          )
          .toBe(true);
      },
    );
    const madeBelow = (await rawRows())[sourceAt + 1].id;
    await verify(`W121 ${who}: the focus is on the new row's Name cell`, () =>
      expect(
        page.locator(`[data-grid-row="${madeBelow}"][data-grid-col="name"]`),
      ).toBeFocused({ timeout: 10000 }),
    );
    // Focus alone left the grid's active cell on walk-5, where a paste then landed.
    await verify(
      `W121 ${who}: the new row's Name cell is the active cell`,
      () =>
        expect(
          page.locator(`[data-grid-row="${madeBelow}"][data-grid-col="name"]`),
        ).toHaveAttribute("data-active", "true", { timeout: 10000 }),
    );
    await clipboard(belowName);
    await page.keyboard.press("ControlOrMeta+v");
    await expectRaw(
      `W121 ${who}: a paste names the new row on the server`,
      async () => (await rawRow(madeBelow)).cells.name,
      belowName,
    );
    check(
      `W121 ${who}: the paste left walk-5 as it was`,
      (await rawRow(idsBefore[sourceAt])).cells.name === "walk-5",
    );
    await verify(
      `W121 ${who}: the grid draws it right below walk-5`,
      async () => {
        const names = (await bodyOrder()).map((e) => e.name);
        expect(names[names.indexOf("walk-5") + 1]).toBe(belowName);
      },
    );
    // The pasted name and the made row are two steps of the history.
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await verify(`W121 ${who}: Undo takes the made row away again`, () =>
      expect(footerCount).toHaveText(countLabel(total0 + 3), {
        timeout: 30000,
      }),
    );
    await expectRaw(
      `W121 ${who}: raw, the made row is gone`,
      async () => (await rawRows()).length,
      total0 + 3,
    );

    // ----- W122: Duplicate in the ticked-rows bar -----
    await scrollGrid("top");
    const dupNames = ["walk-10", "walk-11"];
    for (const name of dupNames)
      await nameCell(name).getByRole("checkbox").click();
    const dupBar = page.locator('[data-slot="table-ticked-bar"]');
    await expect(dupBar.locator('[data-slot="table-ticked-count"]')).toHaveText(
      "2 rows ticked",
    );
    await dupBar
      .getByRole("button", { name: WORDS.duplicate, exact: true })
      .click();
    const dupToast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: WORDS.rowsDuplicated(2) });
    await verify(
      `W122 ${who}: the toast says "${WORDS.rowsDuplicated(2)}"`,
      () => expect(dupToast.first()).toBeVisible({ timeout: 30000 }),
    );
    await expectRaw(
      `W122 ${who}: a copy of each ticked row sits right below its source on the server`,
      async () => {
        const names = (await rawRows()).map((r) => r.cells.name);
        const at = names.indexOf("walk-10");
        return names.slice(at, at + 4);
      },
      ["walk-10", "walk-10", "walk-11", "walk-11"],
    );
    await verify(`W122 ${who}: the ticks clear`, () =>
      expect(dupBar).toHaveCount(0, { timeout: 30000 }),
    );
    await dupToast
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await expectRaw(
      `W122 ${who}: the toast's Undo removes the copies`,
      async () => (await rawRows()).length,
      total0 + 3,
    );
    await expectRaw(
      `W122 ${who}: raw, one row of each name is left`,
      async () =>
        (await rawRows()).filter((r) => dupNames.includes(r.cells.name)).length,
      2,
    );

    // ----- W123: a paste past the last column says so (P8) -----
    // This table has no computed column, so only the past-the-last-column case is walked.
    // walk-13 has Paid unchecked; "x" checks it, "extra" has no column (Paid is the last one).
    await scrollGrid("top");
    const paidRow = (await rawByName("walk-13")).id;
    await cell("walk-13", "paid").click();
    await clipboard("x\textra");
    await page.keyboard.press("ControlOrMeta+v");
    await verify(`W123 ${who}: the toast says "${WORDS.noColumn(1)}"`, () =>
      expect(
        page
          .locator("[data-sonner-toast]")
          .filter({ hasText: WORDS.noColumn(1) })
          .first(),
      ).toBeVisible({ timeout: 30000 }),
    );
    await expectRaw(
      `W123 ${who}: the value that had a column is stored (Paid true)`,
      async () => (await rawRow(paidRow)).cells.paid,
      true,
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W123 ${who}: Undo puts Paid back to false`,
      async () => (await rawRow(paidRow)).cells.paid,
      false,
    );
    // The open icon follows the first drawn column (orchestrator's call, 2026-12-20): Name moved
    // right by the keyboard (Shift+Right on its header, as W71 moves Paid), the icon sits in the
    // column now drawn first, not in Name. Shift+Left puts Name back, the authored order again.
    const firstDrawn = () =>
      page.evaluate(
        () =>
          [
            ...document.querySelectorAll(
              '[data-slot="table-grid"] thead th[data-column]',
            ),
          ]
            .map((th) => th.getAttribute("data-column"))
            .find((key) => key !== "select") ?? null,
      );
    const nameHeader = page.locator(
      '[data-slot="table-grid"] thead th[data-column="name"]',
    );
    const openIn = (column) =>
      cell("walk-13", column).getByRole("button", {
        name: WORDS.openRow,
        exact: true,
      });
    await nameHeader.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await verify(
      `W123 ${who}: with Name moved right, the open icon sits in the first drawn column, not in Name`,
      async () => {
        await expect
          .poll(firstDrawn, { timeout: 30000, intervals: [300] })
          .not.toBe("name");
        await expect(openIn(await firstDrawn())).toHaveCount(1);
        await expect(openIn("name")).toHaveCount(0);
      },
    );
    await nameHeader.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await verify(
      `W123 ${who}: Name moved back is drawn first again and holds the open icon`,
      async () => {
        await expect
          .poll(firstDrawn, { timeout: 30000, intervals: [300] })
          .toBe("name");
        await expect(openIn("name")).toHaveCount(1);
      },
    );

    // ----- W140–W144: a person condition, picked from people, never typed -----
    const filterMenu = page.locator('[data-slot="table-filter-menu"]');
    const personField = filterMenu.locator(
      'input[data-slot="table-filter-person"]',
    );
    const personOptions = page
      .locator('[data-slot="table-filter-person-option"]')
      .filter({ visible: true });
    /** Closes the Filter popover: an Escape may first close the person list. */
    const closeFilterMenu = (p, menu) =>
      expect(async () => {
        if (await menu.isVisible()) await p.keyboard.press("Escape");
        await expect(menu).toBeHidden({ timeout: 1000 });
      }).toPass({ timeout: 10000 });
    const ownerIs = filterQuery([
      { key: "owner", op: "is", value: person?.id },
    ]);
    const ownerIsNot = filterQuery([
      { key: "owner", op: "is-not", value: person?.id },
    ]);
    const ownerIsCount = (await readAll(admin, ownerIs)).length;
    const ownerIsNotCount = (await readAll(admin, ownerIsNot)).length;
    check(
      `W141 ${who}: the raw rows owned by ${readerWho} include walk-12`,
      ownerIsCount >= 1,
      `${ownerIsCount}`,
    );
    await tool(WORDS.filter).click();
    await filterMenu.getByRole("button", { name: WORDS.addCondition }).click();
    await filterMenu.getByRole("combobox", { name: WORDS.columnLabel }).click();
    await page.getByRole("option", { name: "Owner", exact: true }).click();
    await verify(
      `W140 ${who}: an Owner condition asks for a person, with no free-text box`,
      async () => {
        await expect(personField).toBeVisible();
        await expect(personField).toHaveAttribute(
          "placeholder",
          WORDS.findPerson,
        );
        await expect(
          filterMenu.locator('input:not([data-slot="table-filter-person"])'),
        ).toHaveCount(0);
      },
    );
    await personField.click();
    await verify(
      `W140 ${who}: the person field opens on the people the page knows`,
      () => expect(personOptions.first()).toBeVisible({ timeout: 15000 }),
    );
    await personField.fill("Ch");
    const readerOption = personOptions.filter({ hasText: readerName });
    await verify(`W140 ${who}: typing "Ch" lists ${readerWho} by name`, () =>
      expect(readerOption.first()).toBeVisible({ timeout: 15000 }),
    );
    await readerOption.first().click();
    await verify(
      `W141 ${who}: the field shows ${readerWho}'s name after the pick`,
      () => expect(personField).toHaveValue(readerName),
    );
    await closeFilterMenu(page, filterMenu);
    await verify(
      `W141 ${who}: chip "Owner is ${readerName}" (no address, no id), footer ${ownerIsCount} rows`,
      async () => {
        await expect(chip(`Owner is ${readerName}`)).toBeVisible();
        const chips = await page
          .locator('[data-slot="table-chip"]')
          .allInnerTexts();
        expect(chips.join(" ")).not.toMatch(/@/);
        if (person?.id) expect(chips.join(" ")).not.toContain(person.id);
        await expect(footerCount).toHaveText(countLabel(ownerIsCount), {
          timeout: 30000,
        });
      },
    );
    await open();
    await verify(
      `W142 ${who}: after a reload the condition and the name are still there`,
      async () => {
        await expect(chip(`Owner is ${readerName}`)).toBeVisible({
          timeout: 30000,
        });
        await expect(footerCount).toHaveText(countLabel(ownerIsCount), {
          timeout: 30000,
        });
      },
    );
    await tool(WORDS.filter).click();
    await filterMenu
      .getByRole("combobox", { name: WORDS.conditionLabel })
      .click();
    await page.getByRole("option", { name: WORDS.isNot, exact: true }).click();
    await verify(`W143 ${who}: "is not" keeps the person in the field`, () =>
      expect(personField).toHaveValue(readerName),
    );
    await closeFilterMenu(page, filterMenu);
    await verify(
      `W143 ${who}: chip "Owner is not ${readerName}", footer ${ownerIsNotCount} rows`,
      async () => {
        await expect(chip(`Owner is not ${readerName}`)).toBeVisible();
        await expect(footerCount).toHaveText(countLabel(ownerIsNotCount), {
          timeout: 30000,
        });
      },
    );
    await page
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await verify(`W144 ${who}: Remove filter brings every row back`, () =>
      expect(footerCount).toHaveText(countLabel(total0 + 3), {
        timeout: 30000,
      }),
    );

    // ----- W10: Sort by Due, descending -----
    await openOptions("sort");
    const sortMenu = page
      .getByRole("dialog")
      .getByRole("button", { name: /^Due/ });
    await sortMenu.click();
    await sortMenu.click();
    await verify(`W10 ${who}: the arrow on Due says descending`, async () => {
      await expect(
        page.getByLabel("descending", { exact: true }),
      ).toBeVisible();
      await expect(sortArrow).toBeVisible();
      // The header shows the view's sort too (the header sorts the view, DG-585 W30).
      await expect(
        page
          .locator('[data-slot="table-grid"] thead th')
          .filter({ hasText: /^Due/ }),
      ).toHaveAttribute("aria-sort", "descending");
    });
    await page.keyboard.press("Escape");
    const sorted10 = await readAll(admin, "&sort=-due");
    const raw10 = sorted10.map((r) => r.cells.due).filter(Boolean);
    check(
      `W10 ${who}: the raw page is in descending Due order`,
      raw10.length >= ROWS &&
        raw10.every((due, i) => i === 0 || raw10[i - 1] >= due),
    );
    await expect
      .poll(async () => {
        // By row, against the raw page: the dates' words ("9 Jun", "10 Jun") do not sort as dates.
        const drawn = (await bodyOrder()).map((e) => e.name);
        const names = sorted10.map((r) => r.cells.name ?? "");
        return drawn.length > 1 && drawn.every((name, i) => name === names[i]);
      })
      .toBe(true);

    // ----- W11: Group by Status -----
    await openOptions("group");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Status" })
      .click();
    await verify(
      `W11 ${who}: View options says the view is grouped by Status`,
      async () => {
        await page.getByRole("button", { name: WORDS.backToOptions }).click();
        await expect(option("group")).toContainText("Status");
        await page.keyboard.press("Escape");
        await expect(optionsList()).toHaveCount(0);
      },
    );
    await loadAll(total0 + 3);
    const counts = {};
    for (const r of await rawRows()) {
      const key = r.cells.status ?? null;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    // Rows are virtualized, so collect the headings while scrolling, in first-seen order.
    const headings = async () => {
      const seen = new Set();
      await sweep("W11 headings", async () => {
        const list = await page
          .locator('[data-slot="data-table-group-label"]')
          .allInnerTexts();
        for (const text of list) seen.add(text.replace(/\s+/g, " ").trim());
        return false;
      });
      return [...seen];
    };
    await verify(
      `W11 ${who}: headings in option order, "No status" last, counts`,
      async () => {
        const wanted = [
          ...OPTIONS.map((o) => `Status: ${o}`),
          "Status: No status",
        ];
        // A sweep can start before the virtualizer redraws at the top and miss the first heading
        // (seen 2026-12-20 and 2026-12-21): sweep again until the headings are all drawn.
        let found = [];
        await expect(async () => {
          found = await headings();
          expect(found.map((t) => t.replace(/ \(\d+\)$/, ""))).toEqual(wanted);
        }).toPass({ timeout: 40_000 });
        OPTIONS.forEach((name, i) =>
          expect(found[i]).toContain(`(${counts[name]})`),
        );
        expect(found[3]).toContain(`(${counts.null})`);
      },
    );
    await scrollGrid("top");
    await page.waitForTimeout(200);
    await verify(
      `W11 ${who}: grouped, each tick box stays in its own column, clear of the row's name`,
      async () => {
        const gaps = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '[data-slot="table-grid"] tbody tr:has(td[data-column="name"]) [data-slot="data-table-select-cell"]',
            ),
          ]
            .slice(0, 5)
            .map((tick) => {
              const own = tick.closest("td").getBoundingClientRect();
              const name = tick
                .closest("tr")
                .querySelector('td[data-column="name"]')
                .getBoundingClientRect();
              const at = tick.getBoundingClientRect();
              return {
                inside: at.right <= own.right + 0.5,
                gap: Math.round(name.left - at.right),
              };
            }),
        );
        expect(gaps.length).toBeGreaterThan(0);
        for (const { inside, gap } of gaps) {
          expect(inside).toBe(true);
          expect(gap).toBeGreaterThanOrEqual(8);
        }
      },
    );
    await shot(page, "table-editor-grouped");
    // ----- W91: the grouped table, in every theme -----
    await themeChecks(page, "W91", who, "the grouped table", "editor-grouped", {
      scope: '[data-slot="table-asset-view"]',
      headers:
        '[data-slot="table-grid"] thead th, [data-slot="data-table-group-label"]',
      apart: GRID_PARTS,
    });

    // ----- W12: copy, editor and fill down in the grouped view -----
    const order = await bodyOrder();
    const openRows = order.filter(
      (e) => e.status === "Open" && /^walk-/.test(e.name ?? ""),
    );
    const firstOpen = openRows[0];
    const targetName = openRows[1].name;
    const targetId = (await rawByName(targetName)).id;
    await cell(firstOpen.name, "status").click();
    await page.keyboard.press("ControlOrMeta+c");
    await cell(targetName, "name").click();
    await page.keyboard.press("ControlOrMeta+v");
    await expectRaw(
      `W12 ${who}: a Status copied in the grouped view pastes as "Open", not the heading's text`,
      async () => (await rawRow(targetId)).cells.name,
      "Open",
    );
    const editing = cell(firstOpen.name, "status");
    await editing.click();
    await page.keyboard.press("Enter");
    // Enter opens the picker; the stored value carries the check mark, the heading's text never
    // reaches it.
    await verify(
      `W12 ${who}: the picker on a grouped Status cell marks "Open" as the current value`,
      async () => {
        await expect(picker).toHaveCount(1);
        await expect(pickerOption("Open").locator("svg")).toHaveCount(1);
        for (const option of OPTIONS.filter((o) => o !== "Open"))
          await expect(pickerOption(option).locator("svg")).toHaveCount(0);
      },
    );
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    // Fill down over the edge between the Open and the Doing group: the Doing row keeps "Open".
    await scrollGrid("top");
    check(
      `W12 ${who}: the "Status: Doing" heading is reached by scrolling`,
      await scrollToHeading("Status: Doing"),
    );
    const now = await bodyOrder();
    const doingAt = now.findIndex((e) => e.group?.startsWith("Status: Doing"));
    const edge = doingAt > 0 && now[doingAt + 1]?.name !== undefined;
    check(
      `W12 ${who}: rows are drawn on both sides of the Doing heading`,
      edge,
    );
    // Without the edge the failed check above names the cause; W13 to W16 still run.
    if (edge) {
      const lastOpen = now[doingAt - 1];
      const firstDoing = now[doingAt + 1];
      const fillId = (await rawByName(firstDoing.name)).id;
      await cell(lastOpen.name ?? "", "status").click();
      await cell(firstDoing.name, "status").click({ modifiers: ["Shift"] });
      await page.keyboard.press("ControlOrMeta+d");
      await expectRaw(
        `W12 ${who}: fill down over two grouped cells stores "Open", never heading text`,
        async () => (await rawRow(fillId)).cells.status,
        "Open",
      );
    }

    // ----- W13: hide Hours, Row height Tall -----
    await openOptions("columns");
    await page.getByRole("switch", { name: "Hours" }).click();
    await page.keyboard.press("Escape");
    await verify(
      `W13 ${who}: Hours is not drawn and View options reads "1 hidden"`,
      async () => {
        await expectHidden("1 hidden");
        await expect(
          page.locator('[data-slot="table-grid"] td[data-column="hours"]'),
        ).toHaveCount(0);
      },
    );
    await openOptions();
    await page.getByRole("button", { name: "Tall", exact: true }).click();
    await page.keyboard.press("Escape");
    await verify(`W13 ${who}: a row measures 44 px`, () =>
      expect
        .poll(() =>
          page.evaluate(
            () =>
              document
                .querySelector(
                  '[data-slot="table-grid"] td[data-column="name"]',
                )
                ?.closest("tr")
                ?.getBoundingClientRect().height,
          ),
        )
        .toBe(44),
    );

    // ----- W100: grouped and Tall, the headings keep the rows' height (DG-585 carry-over) -----
    // The grid scrolls by the fixed row height and measures no row, so a heading drawn at any
    // other height shifts every row below it: a blank band under the drawn rows, and a row moved
    // to by the keyboard placed out of view.
    /** The grid's scroll box, its visible rectangle, and every drawn row's index and height. */
    const gridView = () =>
      page.evaluate(() => {
        const root = document.querySelector('[data-slot="table-grid"]');
        const box = [...(root?.querySelectorAll("*") ?? [])].find(
          (el) =>
            /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
            el.scrollHeight > el.clientHeight + 4,
        );
        if (!box) return null;
        const at = box.getBoundingClientRect();
        const rows = [...box.querySelectorAll("tbody tr[data-index]")].map(
          (tr) => {
            const r = tr.getBoundingClientRect();
            return {
              index: Number(tr.dataset.index),
              heading:
                tr.querySelector('[data-slot="data-table-group-label"]') !==
                null,
              height: Math.round(r.height),
              top: r.top,
              bottom: r.bottom,
            };
          },
        );
        // What is drawn 4 px above the box's visible bottom, in the name column: a row, never
        // the spacer the virtualizer puts where it expects rows.
        const nameCell = box.querySelector('td[data-column="name"]');
        const x = nameCell
          ? nameCell.getBoundingClientRect().left + 8
          : at.left + 40;
        const hit = document.elementFromPoint(x, at.top + box.clientHeight - 4);
        const hitRow = hit?.closest("tr");
        return {
          top: at.top,
          bottom: at.top + box.clientHeight,
          end: box.scrollTop + box.clientHeight >= box.scrollHeight - 1,
          rows,
          blank:
            hit === box ||
            hit?.tagName === "TABLE" ||
            hit?.tagName === "TBODY" ||
            (hitRow != null &&
              hitRow.closest("tbody") != null &&
              !hitRow.hasAttribute("data-index")),
        };
      });
    await verify(
      `W100 ${who}: grouped and Tall, every heading and row drawn measures 44 px, and no blank band shows while scrolling to the end`,
      async () => {
        await scrollGrid("top");
        await page.waitForTimeout(200);
        let headings = 0;
        for (let step = 0; step < 80; step += 1) {
          const view = await gridView();
          expect(view).not.toBeNull();
          for (const row of view.rows) {
            if (row.heading) headings += 1;
            expect(row.height, `row ${row.index}`).toBe(44);
          }
          expect(view.blank, `blank band at scroll step ${step}`).toBe(false);
          if (view.end) break;
          await scrollDown();
          await page.waitForTimeout(150);
        }
        expect(headings).toBeGreaterThan(0);
        const last = await gridView();
        expect(last.end).toBe(true);
        const end = last.rows.at(-1);
        expect(end.bottom).toBeLessThanOrEqual(last.bottom + 1);
        expect(end.bottom).toBeGreaterThanOrEqual(last.bottom - 2);
      },
    );
    await verify(
      `W100 ${who}: arrow Down from ten rows above the end to the last row keeps the focused row in view`,
      async () => {
        await scrollGrid("bottom");
        await page.waitForTimeout(300);
        const view = await gridView();
        const bodyRows = view.rows.filter((row) => !row.heading);
        const lastIndex = Math.max(...view.rows.map((row) => row.index));
        const start = bodyRows.find((row) => row.index >= lastIndex - 10);
        expect(start).toBeDefined();
        await page
          .locator(
            `[data-slot="table-grid"] tr[data-index="${start.index}"] td[data-column="name"]`,
          )
          .click();
        let reached = -1;
        for (let press = 0; press < 20 && reached < lastIndex; press += 1) {
          await page.keyboard.press("ArrowDown");
          await page.waitForTimeout(120);
          const focused = await page.evaluate(() => {
            const tr = document.activeElement?.closest("tr[data-index]");
            if (!tr) return null;
            const r = tr.getBoundingClientRect();
            return {
              index: Number(tr.dataset.index),
              top: r.top,
              bottom: r.bottom,
            };
          });
          expect(
            focused,
            `focus in a row after ${press + 1} presses`,
          ).not.toBeNull();
          const now = await gridView();
          expect(focused.top).toBeGreaterThanOrEqual(now.top - 1);
          expect(focused.bottom).toBeLessThanOrEqual(now.bottom + 1);
          reached = focused.index;
        }
        expect(reached).toBe(lastIndex);
      },
    );
    await page.keyboard.press("Escape");
    // Short and Medium, where the heading's expander and words were crowded: each heading drawn
    // at the row height, its words and count inside the row, nothing cut off.
    /** Every heading drawn: its row's height, and whether its label, words and count fit in it. */
    const headingFit = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '[data-slot="table-grid"] [data-slot="data-table-group-label"]',
          ),
        ].map((el) => {
          const td = el.closest("td");
          const row = el.closest("tr").getBoundingClientRect();
          const inside = (r) =>
            r.top >= row.top - 0.5 &&
            r.bottom <= row.bottom + 0.5 &&
            r.left >= row.left - 0.5 &&
            r.right <= row.right + 0.5;
          return {
            height: Math.round(row.height),
            fits:
              el.scrollWidth <= el.clientWidth &&
              el.scrollHeight <= el.clientHeight &&
              td.scrollHeight <= td.clientHeight &&
              inside(el.getBoundingClientRect()) &&
              [...el.children].every((part) =>
                inside(part.getBoundingClientRect()),
              ),
          };
        }),
      );
    for (const [label, height] of [
      ["Short", 24],
      ["Medium", 28],
    ]) {
      await openOptions();
      await page.getByRole("button", { name: label, exact: true }).click();
      await page.keyboard.press("Escape");
      await verify(
        `W100 ${who}: grouped and ${label}, every heading is drawn ${height} px and its words and count fit inside it`,
        async () => {
          await scrollGrid("top");
          await expect
            .poll(async () => {
              // An empty list is not "every heading redrawn": wait for the headings too.
              const drawn = await headingFit();
              return (
                drawn.length > 0 && drawn.every((h) => h.height === height)
              );
            })
            .toBe(true);
          const headings = await headingFit();
          expect(headings.length).toBeGreaterThan(0);
          for (const [i, heading] of headings.entries())
            expect(heading, `heading ${i}`).toEqual({ height, fits: true });
        },
      );
    }
    // W15 expects the Tall rows W13 set.
    await openOptions();
    await page.getByRole("button", { name: "Tall", exact: true }).click();
    await page.keyboard.press("Escape");

    // ----- W14: Filter from the keyboard, Escape gives the focus back -----
    await tool(WORDS.filter).focus();
    await page.keyboard.press("Enter");
    await verify(
      `W14 ${who}: Enter opens Filter, Escape closes it, focus back`,
      async () => {
        await expect(
          page.locator('[data-slot="table-filter-menu"]'),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(
          page.locator('[data-slot="table-filter-menu"]'),
        ).toBeHidden();
        await expect(tool(WORDS.filter)).toBeFocused();
      },
    );

    // ----- W15: a reload brings the person's own look back -----
    await addOpenFilter();
    await open();
    await verify(
      `W15 ${who}: a reload brings the whole look back`,
      async () => {
        await expect(chip("Status is Open")).toBeVisible();
        await expect(
          page.locator('[data-slot="data-table-group-label"]').first(),
        ).toBeVisible();
        await expectHidden("1 hidden");
        await expect(sortArrow).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document
                  .querySelector(
                    '[data-slot="table-grid"] td[data-column="name"]',
                  )
                  ?.closest("tr")
                  ?.getBoundingClientRect().height,
            ),
          )
          .toBe(44);
      },
    );
    await page.getByRole("button", { name: WORDS.backToSaved }).click();

    // ----- W17: Space opens the row; Next, Previous, Close -----
    const rowPanel = page.locator('[data-slot="table-row-panel"]');
    // An editor's panel names the row in the field at its top; the title is for a screen reader.
    const rowTitle = rowPanel.locator('[data-slot="table-row-title"]');
    const rowName = rowPanel.locator(
      '[data-slot="table-row-name"] [data-slot="table-row-field"]',
    );
    await cell("walk-2", "hours").click();
    await page.keyboard.press("Space");
    await verify(
      `W17 ${who}: Space opens walk-2 beside the grid with every column`,
      async () => {
        await expect(rowPanel).toBeVisible();
        await expect(rowTitle).toHaveText("walk-2");
        await expect(rowName).toBeVisible();
        await expect(rowName).toHaveValue("walk-2");
        for (const label of ["Status", "Owner", "Due", "Hours", "Paid"])
          await expect(
            rowPanel.locator('[data-slot="table-row-values"] dt', {
              hasText: new RegExp(`^${label}$`),
            }),
          ).toBeVisible();
        // The name shows once: at the top, not again among the values.
        await expect(
          rowPanel.locator('[data-slot="table-row-values"] dt', {
            hasText: /^Name$/,
          }),
        ).toHaveCount(0);
        await expect(grid).toBeVisible();
      },
    );
    await shot(page, "table-editor-row-open");
    // ----- W92: the opened row in every theme -----
    await themeChecks(page, "W92", who, "the opened row", "editor-row-open", {
      scope: '[data-slot="table-row-panel"]',
      headers:
        '[data-slot="table-row-name"] textarea, [data-slot="table-row-values"] dt',
      apart: [
        '[data-slot="table-row-name"]',
        '[data-slot="sheet-close"]',
        '[data-slot="table-row-previous"]',
        '[data-slot="table-row-next"]',
        '[data-slot="table-row-values"]',
      ],
    });
    await verify(
      `W17 ${who}: Next row and Previous row follow the grid's order`,
      async () => {
        const order = (await bodyOrder())
          .map((entry) => entry.name)
          .filter(Boolean);
        const at = order.indexOf("walk-2");
        await rowPanel
          .getByRole("button", { name: WORDS.nextRow, exact: true })
          .click();
        await expect(rowTitle).toHaveText(order[at + 1]);
        await rowPanel
          .getByRole("button", { name: WORDS.previousRow, exact: true })
          .click();
        await expect(rowTitle).toHaveText("walk-2");
      },
    );
    const walk2Id = (await rawByName("walk-2")).id;
    await verify(
      `W17 ${who}: Close closes the row and the focus is back on walk-2's cell`,
      async () => {
        await rowPanel
          .getByRole("button", { name: WORDS.close, exact: true })
          .click();
        await expect(rowPanel).toBeHidden();
        await expect
          .poll(() =>
            page.evaluate(() =>
              document.activeElement?.closest('[data-slot="table-grid"]')
                ? document.activeElement.getAttribute("data-grid-row")
                : null,
            ),
          )
          .toBe(walk2Id);
      },
    );

    // ----- W80: the opened row edits in place, as the grid does -----
    const walk2Hours = (await rawByName("walk-2")).cells.hours;
    await cell("walk-2", "hours").click();
    await page.keyboard.press("Space");
    await expect(rowTitle).toHaveText("walk-2");
    const hoursField = rowPanel.locator(
      '[data-slot="table-row-values"] [data-column="hours"] [data-slot="table-row-field"]',
    );
    await verify(
      `W80 ${who}: the opened row shows Hours as a field holding the stored value`,
      () => expect(hoursField).toHaveValue(String(walk2Hours ?? "")),
    );
    await hoursField.fill("4545");
    await hoursField.press("Tab");
    await expectRaw(
      `W80 ${who}: leaving the field writes Hours (raw 4545)`,
      async () => (await rawRow(walk2Id)).cells.hours,
      4545,
    );
    await verify(`W80 ${who}: the grid shows 4545 for walk-2`, () =>
      expect(cell("walk-2", "hours")).toHaveText("4,545"),
    );
    await shot(page, "table-editor-row-edit");
    await cell("walk-2", "hours").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W80 ${who}: Ctrl/Cmd+Z in the grid takes it back (raw as before)`,
      async () => (await rawRow(walk2Id)).cells.hours ?? null,
      walk2Hours ?? null,
    );
    await verify(`W80 ${who}: the opened row's field follows the undo`, () =>
      expect(hoursField).toHaveValue(String(walk2Hours ?? "")),
    );
    await rowPanel
      .getByRole("button", { name: WORDS.close, exact: true })
      .click();
    await expect(rowPanel).toBeHidden();

    // ----- W158: the open icon opens a row over the sheet; the tools bar stays; the date is
    // the grid's day, always with its year -----
    const toolbar = page.locator('[data-slot="table-toolbar"]');
    const gridWidth = async () => (await grid.boundingBox())?.width ?? 0;
    const widthBefore = await gridWidth();
    const dueInGrid = (await cell("walk-2", "due").innerText()).trim();
    const dueIso = await cell("walk-2", "due")
      .locator("time")
      .getAttribute("datetime");
    const dueWithYear = `${dueInGrid.replace(/ \d{4}$/, "")} ${dueIso.slice(0, 4)}`;
    await cell("walk-2", "name").hover();
    await cell("walk-2", "name")
      .locator('[data-slot="table-open-row"]')
      .click();
    await verify(`W158 ${who}: the open icon opens walk-2`, async () => {
      await expect(rowPanel).toBeVisible({ timeout: 30000 });
      await expect(rowTitle).toHaveText("walk-2");
    });
    await verify(
      `W158 ${who}: the row opens over the sheet: the grid keeps its width (${Math.round(widthBefore)} px)`,
      async () => {
        // The panel slides in; read the grid once it has settled.
        await page.waitForTimeout(400);
        expect(Math.abs((await gridWidth()) - widthBefore)).toBeLessThanOrEqual(
          1,
        );
      },
    );
    await verify(
      `W158 ${who}: the tools bar stays in view and its first tool is not under the opened row`,
      async () => {
        await expect(toolbar).toBeVisible();
        const firstTool = toolbar.getByRole("button").first();
        await expect(firstTool).toBeVisible();
        expect(
          await firstTool.evaluate((button) => {
            const box = button.getBoundingClientRect();
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            );
            return Boolean(hit && button.contains(hit));
          }),
        ).toBe(true);
      },
    );
    // The opened row's date: the text of its field (a visible input's value) or of its value.
    const dueInRow = () =>
      rowPanel
        .locator('[data-slot="table-row-values"] [data-column="due"] dd')
        .evaluate((dd) => {
          const input = [...dd.querySelectorAll("input")].find(
            (el) => el.type !== "hidden" && el.getClientRects().length > 0,
          );
          return (input ? input.value : dd.innerText).trim();
        });
    await verify(
      `W158 ${who}: the opened row's Due is the grid's day ("${dueInGrid}") with its year`,
      () =>
        expect
          .poll(dueInRow, { timeout: 30000, intervals: [300] })
          .toBe(dueWithYear),
    );
    await rowPanel
      .getByRole("button", { name: WORDS.close, exact: true })
      .click();
    await expect(rowPanel).toBeHidden();

    // ----- W167: in the opened row, Alt+ArrowUp/ArrowDown step the rows; plain arrows only off a field -----
    const order167 = (await bodyOrder())
      .map((entry) => entry.name)
      .filter(Boolean);
    const at167 = order167.indexOf("walk-2");
    await cell("walk-2", "name").hover();
    await cell("walk-2", "name")
      .locator('[data-slot="table-open-row"]')
      .click();
    await expect(rowTitle).toHaveText("walk-2");
    await verify(
      `W167 ${who}: Previous row and Next row are named with their keys`,
      async () => {
        await expect(
          rowPanel.locator('[data-slot="table-row-previous"]'),
        ).toHaveAccessibleName(WORDS.previousRow);
        await expect(
          rowPanel.locator('[data-slot="table-row-next"]'),
        ).toHaveAccessibleName(WORDS.nextRow);
      },
    );
    await rowPanel
      .locator('[data-slot="table-row-field"][aria-label="Hours"]')
      .click();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(400);
    await verify(
      `W167 ${who}: plain ArrowDown in a field keeps the same row (walk-2)`,
      () => expect(rowTitle).toHaveText("walk-2"),
    );
    // A typed value is written to the row being left before Alt+ArrowDown steps (the field writes on
    // blur; stepping must not unmount it unwritten).
    const was167 = (await rawByName("walk-2")).cells.hours;
    const typed167 = was167 === 42 ? 43 : 42;
    await rowPanel
      .locator('[data-slot="table-row-field"][aria-label="Hours"]')
      .fill(String(typed167));
    await page.keyboard.press("Alt+ArrowDown");
    await verify(
      `W167 ${who}: Alt+ArrowDown in the field goes to the next row (${order167[at167 + 1]})`,
      () => expect(rowTitle).toHaveText(order167[at167 + 1]),
    );
    await verify(
      `W167 ${who}: the Hours typed before Alt+ArrowDown is saved on walk-2 (raw ${typed167})`,
      () =>
        expect
          .poll(async () => (await rawByName("walk-2")).cells.hours, {
            timeout: 10000,
          })
          .toBe(typed167),
    );
    await page.keyboard.press("Alt+ArrowUp");
    await verify(`W167 ${who}: Alt+ArrowUp goes back to walk-2`, () =>
      expect(rowTitle).toHaveText("walk-2"),
    );
    // Focus on the panel, off every field: a plain arrow steps.
    await rowPanel.getByText("Changes", { exact: true }).click();
    await page.keyboard.press("ArrowDown");
    await verify(
      `W167 ${who}: plain ArrowDown off a field goes to the next row (${order167[at167 + 1]})`,
      () => expect(rowTitle).toHaveText(order167[at167 + 1]),
    );
    await rowPanel
      .getByRole("button", { name: WORDS.close, exact: true })
      .click();
    await expect(rowPanel).toBeHidden();
    // walk-2's Hours goes back to what it was, for the steps after.
    const two167 = await rawByName("walk-2");
    const back167 = await api(admin, "PATCH", rowsPath, {
      rows: [
        {
          rowId: two167.id,
          version: two167.version,
          cells: { hours: was167 },
        },
      ],
    });
    check(
      `W167 ${who}: walk-2's Hours is put back to ${was167} by API`,
      back167.status === 200,
      `${back167.status} ${back167.body?.code ?? ""}`,
    );

    // ----- W18: a cell's restore lists first, then writes -----
    const seven = await rawByName("walk-7");
    const patched = await api(admin, "PATCH", rowsPath, {
      rows: [
        { rowId: seven.id, version: seven.version, cells: { hours: 777 } },
      ],
    });
    check(
      `W18 ${who}: walk-7's Hours is set to 777 by API`,
      patched.status === 200,
      `${patched.status} ${patched.body?.code ?? ""}`,
    );
    await open();
    await cell("walk-7", "name").hover();
    await cell("walk-7", "name")
      .getByRole("button", { name: WORDS.openRow, exact: true })
      .click();
    const newest = rowPanel.locator('[data-slot="table-row-change"]').first();
    await verify(
      `W18 ${who}: the open icon opens walk-7 and its newest change is Hours 7 to 777`,
      async () => {
        await expect(rowTitle).toHaveText("walk-7");
        await expect(newest).toContainText(/Hours:.*7.*→.*777/);
      },
    );
    await newest
      .getByRole("button", { name: "Restore Hours to “7”", exact: true })
      .click();
    const restoreWindow = page.locator('[data-slot="table-restore"]');
    await verify(
      `W18 ${who}: the restore window lists walk-7's Hours 777 to 7 before writing`,
      async () => {
        await expect(
          restoreWindow.locator('[data-slot="table-restore-list"] li'),
        ).toHaveCount(1);
        await expect(
          restoreWindow.locator('[data-slot="table-restore-list"] li'),
        ).toContainText(/walk-7[\s\S]*Hours:.*777.*→.*7/);
      },
    );
    await shot(page, "table-editor-restore-cell");
    await expectRaw(
      `W18 ${who}: the list wrote nothing (raw 777)`,
      async () => (await rawRow(seven.id)).cells.hours,
      777,
    );
    await restoreWindow
      .getByRole("button", { name: WORDS.restore, exact: true })
      .click();
    await expectRaw(
      `W18 ${who}: Restore writes Hours back (raw 7)`,
      async () => (await rawRow(seven.id)).cells.hours,
      7,
    );
    await verify(`W18 ${who}: the grid shows 7 again`, () =>
      expect(cell("walk-7", "hours")).toHaveText("7"),
    );
    await rowPanel
      .getByRole("button", { name: WORDS.close, exact: true })
      .click();

    // ----- W19: the opened row's foot: the table to a moment, the list, then Cancel -----
    const beforeMoment = await rawRows();
    await cell("walk-2", "hours").click();
    await page.keyboard.press("Space");
    await expect(rowTitle).toHaveText("walk-2");
    await rowPanel
      .getByRole("button", { name: WORDS.restoreTable, exact: true })
      .click();
    const momentInput = restoreWindow.locator(
      '[data-slot="table-restore-moment"] input',
    );
    // The first whole second after the seed, in the page's own clock: the text the input takes
    // (to the second) and the instant the page sends for it.
    const moment = await page.evaluate((time) => {
      const t = new Date(Math.ceil(time / 1000) * 1000);
      const pad = (n) => String(n).padStart(2, "0");
      const local = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`;
      return { local, at: new Date(local).toISOString() };
    }, seededAt);
    await momentInput.fill(moment.local);
    await restoreWindow
      .getByRole("button", { name: WORDS.showChanges, exact: true })
      .click();
    const momentList = restoreWindow.locator(
      '[data-slot="table-restore-list"] li',
    );
    await verify(
      `W19 ${who}: the opened row's Restore table lists what changes for the moment after the seed`,
      () => expect(momentList.first()).toBeVisible({ timeout: 30000 }),
    );
    const dry = await api(admin, "POST", `/api/v1/tables/${tableId}/restore`, {
      scope: "table",
      at: moment.at,
      dryRun: true,
    });
    const shownCount = await momentList.count();
    const shownFirst = await momentList.first().getAttribute("data-action");
    check(
      `W19 ${who}: the list on screen is the server's dry run for the same moment (count, first action)`,
      dry.status === 200 &&
        shownCount === Math.min(dry.body.rows.length, 50) &&
        shownFirst === dry.body.rows[0]?.action,
      `api ${dry.status} ${dry.body?.code ?? ""} rows ${dry.body?.rows?.length} first ${dry.body?.rows?.[0]?.action}; shown ${shownCount} first ${shownFirst}`,
    );
    await shot(page, "table-editor-restore-moment");
    await restoreWindow
      .getByRole("button", { name: WORDS.cancel, exact: true })
      .click();
    await verify(`W19 ${who}: Cancel closes the window`, () =>
      expect(restoreWindow).toBeHidden(),
    );
    check(
      `W19 ${who}: Cancel wrote nothing (the server's rows are unchanged)`,
      JSON.stringify(await rawRows()) === JSON.stringify(beforeMoment),
    );
    await rowPanel
      .getByRole("button", { name: WORDS.close, exact: true })
      .click();
    await expect(rowPanel).toBeHidden();

    // ----- W25 to W28: "Only for us" from the column menu, the toast's Undo, the saved head -----
    const headYaml = async () => {
      const doc = await api(admin, "GET", `/api/v1/documents/${tableId}`);
      const rev = await api(
        admin,
        "GET",
        `/api/v1/documents/${tableId}/revisions/${doc.body?.headRevisionId}`,
      );
      return String(rev.body?.yaml ?? "");
    };
    const hoursHeader = page
      .locator('[data-slot="table-grid"] thead th')
      .filter({ hasText: /^Hours/ });
    const eye = hoursHeader.getByRole("img", {
      name: WORDS.onlyForUs,
      exact: true,
    });
    const openHoursMenu = async () => {
      await hoursHeader.hover();
      await hoursHeader
        .getByRole("button", {
          name: WORDS.columnOptions("Hours"),
          exact: true,
        })
        .click();
    };
    const markHours = async () => {
      await openHoursMenu();
      await page
        .getByRole("menuitem", { name: WORDS.onlyForUs, exact: true })
        .click();
    };
    const markedToast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: WORDS.markedToast("Hours") });
    await markHours();
    await verify(
      `W25 ${who}: "Only for us" on Hours says so in a toast and the header shows the eye icon`,
      async () => {
        await expect(markedToast.first()).toBeVisible({ timeout: 30000 });
        await expect(eye).toBeVisible();
      },
    );
    await shot(page, "table-editor-only-for-us");
    const marked = await headYaml();
    check(
      `W26 ${who}: the saved head marks Hours (internal: true) and no other column`,
      /key: hours[^}\n]*internal: true/.test(marked) &&
        (marked.match(/internal:/g) ?? []).length === 1,
      marked
        .split("\n")
        .filter((l) => l.includes("internal"))
        .join(" | "),
    );
    await markedToast
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await verify(`W27 ${who}: the toast's Undo takes the eye icon away`, () =>
      expect(eye).toHaveCount(0, { timeout: 30000 }),
    );
    const unmarked = await headYaml();
    check(
      `W27 ${who}: the saved head has no mark after Undo`,
      !/internal:/.test(unmarked),
      unmarked
        .split("\n")
        .filter((l) => l.includes("internal"))
        .join(" | "),
    );
    await markHours();
    await expect(eye).toBeVisible({ timeout: 30000 });
    // W93 runs on this second mark: its three theme captures outlast the toast, so they come
    // after the first mark's Undo (W27), not between the toast and its Undo.
    // ----- W93: the "Only for us" eye in every theme -----
    // Off the header, whose menu button lies over the end of its name while pointed at.
    await cell("walk-2", "name").hover();
    await themeChecks(
      page,
      "W93",
      who,
      'the "Only for us" eye',
      "editor-only-for-us",
      {
        scope: '[data-slot="table-asset-view"]',
        headers: '[data-slot="table-grid"] thead th',
        apart: [
          '[data-slot="table-header-internal"] .truncate',
          '[data-slot="table-header-internal"] [role="img"]',
        ],
      },
    );
    await openHoursMenu();
    await verify(
      `W28 ${who}: marked again, the menu offers "Show to customers again"`,
      () =>
        expect(
          page.getByRole("menuitem", { name: WORDS.showAgain, exact: true }),
        ).toBeVisible(),
    );
    // ----- W94: the column menu in every theme -----
    await themeChecks(
      page,
      "W94",
      who,
      "the column menu",
      "editor-column-menu",
      {
        scope: '[role="menu"]',
        headers: '[role="menuitem"]',
      },
    );
    await page.keyboard.press("Escape");

    // ----- W30: the header menu sorts the view, as the tools bar does -----
    await openHoursMenu();
    await page
      .getByRole("menuitem", { name: WORDS.sortDescending, exact: true })
      .click();
    await verify(
      `W30 ${who}: Largest first from the Hours menu shows on the header's mark`,
      async () => {
        await expect(sortArrow).toBeVisible({ timeout: 30000 });
        await expect(hoursHeader).toHaveAttribute("aria-sort", "descending");
      },
    );
    await verify(
      `W30 ${who}: the rows on screen are in descending Hours order`,
      () =>
        expect
          .poll(
            async () => {
              const shown = await page.evaluate(() =>
                [
                  ...document.querySelectorAll(
                    '[data-slot="table-grid"] tbody td[data-column="hours"]',
                  ),
                ]
                  .map((td) => td.textContent.replace(/[^0-9.-]/g, ""))
                  .filter((t) => t !== "")
                  .map(Number),
              );
              return (
                shown.length > 1 &&
                shown.every((h, i) => i === 0 || shown[i - 1] >= h)
              );
            },
            { timeout: 30000 },
          )
          .toBe(true),
    );
    await openHoursMenu();
    await page
      .getByRole("menuitem", { name: WORDS.clearSort, exact: true })
      .click();
    await verify(
      `W30 ${who}: Stop sorting takes the view's sort off`,
      async () => {
        await expect(sortArrow).toHaveCount(0, { timeout: 30000 });
        await expect(hoursHeader).toHaveAttribute("aria-sort", "none");
      },
    );

    // ----- W50 to W56: the column card (add, edit, formula, type change, delete, choice Add) -----
    const headColumns = async () => parseYaml(await headYaml()).columns ?? [];
    const keysOf = (columns) => columns.map((c) => c.key);
    const headerOf = (label) =>
      page
        .locator('[data-slot="table-grid"] thead th')
        .filter({ hasText: new RegExp(`^${label}`) });
    const headerTexts = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[data-slot="table-grid"] thead th')].map(
          (th) => th.textContent.trim(),
        ),
      );
    const openColumnMenu = async (label) => {
      const header = headerOf(label);
      await header.hover();
      await header
        .getByRole("button", {
          name: WORDS.columnOptions(label),
          exact: true,
        })
        .click();
    };
    const menuItem = (name) =>
      page.getByRole("menuitem", { name, exact: true });
    const columnToast = (text) =>
      page.locator("[data-sonner-toast]").filter({ hasText: text });
    const card = page.locator('[data-slot="table-column-card"]');
    const ask = page.locator('[data-slot="table-column-ask"]');
    const formulaField = card.locator('[data-slot="table-column-formula"]');
    const cardButton = (name) =>
      card.getByRole("button", { name, exact: true });
    const askButton = (name) => ask.getByRole("button", { name, exact: true });
    const numberOf = (text) => Number(String(text).replace(/[^0-9.-]/g, ""));
    const firstHours = async () =>
      numberOf(
        await page
          .locator('[data-slot="table-grid"] tbody td[data-column="hours"]')
          .first()
          .innerText(),
      );

    // W50 (editor): the menu of Hours offers the three entries of the card.
    await openColumnMenu("Hours");
    await verify(
      `W50 ${who}: the Hours menu offers Edit column, Add column after and Delete`,
      async () => {
        for (const name of [
          WORDS.editColumn,
          WORDS.addColumnAfter,
          WORDS.deleteColumn,
        ])
          await expect(menuItem(name)).toBeVisible();
      },
    );
    await page.keyboard.press("Escape");
    await expect(menuItem(WORDS.editColumn)).toHaveCount(0);

    // W173: Filter and Group from the Status menu, then back to the saved view.
    await openColumnMenu("Status");
    await menuItem(WORDS.filter).click();
    await verify(
      `W173 ${who}: Filter in the Status menu opens the conditions with one on Status`,
      async () => {
        const conditions = page.locator('[data-slot="table-filter-menu"]');
        await expect(conditions).toBeVisible();
        await expect(conditions).toContainText("Status");
        await expect(page.locator('[data-slot="table-chip"]')).toHaveCount(1);
      },
    );
    await page.keyboard.press("Escape");
    await openColumnMenu("Status");
    await menuItem(WORDS.group).click();
    await verify(
      `W173 ${who}: Group in the Status menu groups the rows, and the menu then offers Stop grouping`,
      async () => {
        await expect(
          page.locator('[data-slot="data-table-group-label"]').first(),
        ).toBeVisible();
        await openColumnMenu("Status");
        await menuItem(WORDS.stopGrouping).click();
        await expect(
          page.locator('[data-slot="data-table-group-label"]'),
        ).toHaveCount(0);
      },
    );
    await page
      .locator('[data-slot="table-only-you"]')
      .getByRole("button", { name: WORDS.backToSaved })
      .click();
    await expect(page.locator('[data-slot="table-chip"]')).toHaveCount(0);

    // W51: Add column after Hours: Größe, Text.
    const keysBefore = keysOf(await headColumns());
    await openColumnMenu("Hours");
    await menuItem(WORDS.addColumnAfter).click();
    await expect(card).toBeVisible();
    await card.getByLabel("Name", { exact: true }).fill("Größe");
    await card
      .getByRole("radio", { name: WORDS.typeLabel("text"), exact: true })
      .click();
    await cardButton(WORDS.addColumn).click();
    await verify(
      `W51 ${who}: the card closes and a toast says Größe was added`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect(
          columnToast(WORDS.addedToast("Größe")).first(),
        ).toBeVisible({ timeout: 30000 });
      },
    );
    await verify(`W51 ${who}: the header shows Größe right after Hours`, () =>
      expect
        .poll(
          async () => {
            const texts = await headerTexts();
            const at = texts.findIndex((t) => /^Hours/.test(t));
            return at >= 0 && /^Größe/.test(texts[at + 1] ?? "");
          },
          { timeout: 30000 },
        )
        .toBe(true),
    );
    const afterAdd = await headColumns();
    const hoursAt = keysOf(afterAdd).indexOf("hours");
    check(
      `W51 ${who}: the saved head has key grosse (Text) right after hours`,
      hoursAt >= 0 &&
        afterAdd[hoursAt + 1]?.key === "grosse" &&
        afterAdd[hoursAt + 1]?.label === "Größe" &&
        afterAdd[hoursAt + 1]?.type === "text" &&
        afterAdd.length === keysBefore.length + 1,
      JSON.stringify(afterAdd[hoursAt + 1]),
    );

    // W52: rename Größe to Size; the key stays; the toast's Undo brings Größe back.
    await openColumnMenu("Größe");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    await card.getByLabel("Name", { exact: true }).fill("Size");
    await cardButton(WORDS.done).click();
    await verify(
      `W52 ${who}: the header shows Size and a toast says so`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect(headerOf("Size")).toHaveCount(1, { timeout: 30000 });
        await expect(
          columnToast(WORDS.changedToast("Size")).first(),
        ).toBeVisible({ timeout: 30000 });
      },
    );
    const renamed = (await headColumns()).find((c) => c.key === "grosse");
    check(
      `W52 ${who}: the saved head has label Size and the key is still grosse`,
      renamed?.label === "Size",
      JSON.stringify(renamed),
    );
    await columnToast(WORDS.changedToast("Size"))
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await verify(
      `W52 ${who}: the toast's Undo brings Größe back in the header`,
      async () => {
        await expect(headerOf("Größe")).toHaveCount(1, { timeout: 30000 });
        await expect(headerOf("Size")).toHaveCount(0);
      },
    );
    const undone = (await headColumns()).find((c) => c.key === "grosse");
    check(
      `W52 ${who}: the saved head has label Größe again under the same key`,
      undone?.label === "Größe",
      JSON.stringify(undone),
    );

    // W53: the formula card: sample for the first row, light and dark, then saved.
    const doubled = String((await firstHours()) * 2);
    const openFormulaCard = async () => {
      await openColumnMenu("Hours");
      await menuItem(WORDS.addColumnAfter).click();
      await expect(card).toBeVisible();
      await card.getByLabel("Name", { exact: true }).fill("Double hours");
      await card
        .getByRole("radio", { name: WORDS.typeLabel("formula"), exact: true })
        .click();
      // The editor loads when the field first opens: wait for it before typing.
      await expect(
        formulaField.locator(".monaco-editor textarea"),
      ).toBeAttached({ timeout: 30000 });
      await formulaField.locator(".view-lines").click();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.press("Delete");
      await page.keyboard.insertText("{Hours} * 2");
      await expect
        .poll(
          async () =>
            ((await formulaField.locator(".view-lines").textContent()) ?? "")
              .replace(/[^\S ]/g, " ")
              .trim(),
          { timeout: 10000 },
        )
        .toBe("{Hours} * 2");
      await expect(
        formulaField.locator('[data-slot="formula-value"] b'),
      ).toHaveText(doubled, { timeout: 30000 });
    };
    for (const [theme, label] of [
      [DARK, "dark"],
      [LIGHT, "light"],
    ]) {
      await page.evaluate(
        ([keys, value]) =>
          keys.forEach((key) => localStorage.setItem(key, value)),
        [THEME_KEYS, theme],
      );
      await open();
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              document.documentElement.getAttribute("data-theme"),
            ),
          { timeout: 15000 },
        )
        .toBe(theme);
      await openFormulaCard();
      if (label === "light")
        await verify(
          `W53 ${who}: the formula card's sample shows the first row's result (${doubled})`,
          async () => {
            await expect(
              formulaField.locator('[data-slot="formula-value"]'),
            ).toContainText("First row");
            await expect(
              formulaField.locator('[data-slot="formula-value"] b'),
            ).toHaveText(doubled);
          },
        );
      await shot(page, `table-column-formula-card-${label}`);
      if (label === "dark") {
        await cardButton(WORDS.cancel).click();
        await expect(card).toHaveCount(0);
      }
    }
    // ----- W110: the formula card in every theme (the page is back in light) -----
    await themeChecks(
      page,
      "W110",
      who,
      "the formula card",
      "column-formula-card",
      CARD_LAYOUT('[data-slot="table-column-formula"]'),
    );
    await cardButton(WORDS.addColumn).click();
    await verify(
      `W53 ${who}: the card closes, a toast says Double hours was added, the header shows it after Hours`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect(
          columnToast(WORDS.addedToast("Double hours")).first(),
        ).toBeVisible({ timeout: 30000 });
        await expect
          .poll(
            async () => {
              const texts = await headerTexts();
              const at = texts.findIndex((t) => /^Hours/.test(t));
              return at >= 0 && /^Double hours/.test(texts[at + 1] ?? "");
            },
            { timeout: 30000 },
          )
          .toBe(true);
      },
    );
    const withFormula = (await headColumns()).find(
      (c) => c.key === "double_hours",
    );
    check(
      `W53 ${who}: the saved head has the formula reading the key ({hours} * 2)`,
      withFormula?.type === "formula" &&
        String(withFormula.formula).replace(/\s+/g, " ").trim() ===
          "{hours} * 2",
      JSON.stringify(withFormula),
    );
    await verify(
      `W53 ${who}: the first row's Double hours cell shows ${doubled}`,
      () =>
        expect
          .poll(
            async () =>
              numberOf(
                await page
                  .locator(
                    '[data-slot="table-grid"] tbody td[data-column="double_hours"]',
                  )
                  .first()
                  .innerText(),
              ),
            { timeout: 30000 },
          )
          .toBe(Number(doubled)),
    );

    // ----- W151: a formula cell follows an edit: one read of the edited row by id; undo too -----
    const row151 = await rawByName("walk-3");
    const hours151 = row151.cells.hours;
    const typed151 = hours151 + 4;
    const idsReads151 = [];
    const onRequest151 = (request) => {
      if (
        request.method() === "GET" &&
        request.url().includes(`/api/v1/tables/${tableId}/rows?ids=`)
      )
        idsReads151.push(request.url());
    };
    page.on("request", onRequest151);
    try {
      await cell("walk-3", "hours").click();
      await page.keyboard.type(String(typed151));
      await page.keyboard.press("Enter");
      await expectRaw(
        `W151 ${who}: walk-3's Hours typed over as ${typed151} is saved (raw)`,
        async () => (await rawRow(row151.id)).cells.hours,
        typed151,
      );
      await expectRaw(
        `W151 ${who}: the server computes walk-3's Double hours as ${typed151 * 2} (raw)`,
        async () => (await rawRow(row151.id)).cells.double_hours,
        typed151 * 2,
      );
      await verify(
        `W151 ${who}: walk-3's Double hours cell follows the edit (${typed151 * 2}) without a reload`,
        () =>
          expect
            .poll(
              async () =>
                numberOf(await cell("walk-3", "double_hours").innerText()),
              { timeout: 30000, intervals: [300] },
            )
            .toBe(typed151 * 2),
      );
      check(
        `W151 ${who}: the edit read walk-3 again once, by id (GET …/rows?ids=)`,
        idsReads151.length === 1 &&
          new URL(idsReads151[0]).searchParams.get("ids") === row151.id,
        JSON.stringify(idsReads151),
      );
      await cell("walk-3", "hours").click();
      await page.keyboard.press("ControlOrMeta+z");
      await expectRaw(
        `W151 ${who}: Ctrl/Cmd+Z puts walk-3's Hours back (raw ${hours151})`,
        async () => (await rawRow(row151.id)).cells.hours,
        hours151,
      );
      await verify(
        `W151 ${who}: after undo the Hours and Double hours cells show ${hours151} and ${hours151 * 2}`,
        async () => {
          await expect(cell("walk-3", "hours")).toHaveText(String(hours151));
          await expect
            .poll(
              async () =>
                numberOf(await cell("walk-3", "double_hours").innerText()),
              { timeout: 30000, intervals: [300] },
            )
            .toBe(hours151 * 2);
        },
      );
      check(
        `W151 ${who}: the undo read walk-3 again once more, by id`,
        idsReads151.length === 2,
        JSON.stringify(idsReads151),
      );
    } finally {
      page.off("request", onRequest151);
    }

    // W54: Edit Hours as Text asks first; Cancel keeps the card open; nothing is saved.
    const headBefore = await headYaml();
    await openColumnMenu("Hours");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    const textRadio = card.getByRole("radio", {
      name: WORDS.typeLabel("text"),
      exact: true,
    });
    await textRadio.click();
    await cardButton(WORDS.done).click();
    await verify(
      `W54 ${who}: changing Hours to Text asks first and names Double hours`,
      async () => {
        await expect(ask).toBeVisible({ timeout: 30000 });
        await expect(ask).toContainText(WORDS.askTitle("Change", "Hours"));
        await expect(ask).toContainText("Double hours");
      },
    );
    await shot(page, "table-column-ask-change");
    // ----- W111: asking before a type change, in every theme -----
    await themeChecks(
      page,
      "W111",
      who,
      "the question before a type change",
      "column-ask-change",
      ASK_LAYOUT,
    );
    await askButton(WORDS.cancel).click();
    await verify(
      `W54 ${who}: Cancel closes the question and the card is still open with Text chosen`,
      async () => {
        await expect(ask).toHaveCount(0);
        await expect(card).toBeVisible();
        await expect(textRadio).toHaveAttribute("data-state", "checked");
      },
    );
    await cardButton(WORDS.cancel).click();
    await expect(card).toHaveCount(0);
    const hoursAfter = (await headColumns()).find((c) => c.key === "hours");
    check(
      `W54 ${who}: nothing was saved (the head is unchanged and Hours is still a number)`,
      (await headYaml()) === headBefore && hoursAfter?.type === "number",
      JSON.stringify(hoursAfter),
    );

    // W55: Delete on Hours is refused in words; unused columns go at once.
    await openColumnMenu("Hours");
    await menuItem(WORDS.deleteColumn).click();
    await verify(
      `W55 ${who}: deleting Hours (Double hours reads it) says it would break: no "Delete anyway"`,
      async () => {
        await expect(ask).toBeVisible({ timeout: 30000 });
        await expect(ask).toContainText(WORDS.askTitle("Delete", "Hours"));
        await expect(ask).toContainText("Double hours");
        await expect(ask).toContainText(WORDS.blockedDelete);
        await expect(askButton("Delete anyway")).toHaveCount(0);
        await expect(askButton(WORDS.hideInstead)).toBeVisible();
        await expect(askButton(WORDS.cancel)).toBeVisible();
      },
    );
    await shot(page, "table-column-ask-delete");
    // ----- W112: the refused delete, in every theme -----
    await themeChecks(
      page,
      "W112",
      who,
      "the refused delete",
      "column-ask-delete",
      ASK_LAYOUT,
    );
    await askButton(WORDS.cancel).click();
    await expect(ask).toHaveCount(0);
    check(
      `W55 ${who}: Cancel deleted nothing (hours is still in the saved head)`,
      keysOf(await headColumns()).includes("hours"),
    );
    for (const [label, key] of [
      ["Double hours", "double_hours"],
      ["Größe", "grosse"],
    ]) {
      await openColumnMenu(label);
      await menuItem(WORDS.deleteColumn).click();
      await verify(
        `W55 ${who}: deleting ${label} (nothing uses it) removes it at once with a toast`,
        async () => {
          await expect(headerOf(label)).toHaveCount(0, { timeout: 30000 });
          await expect(
            columnToast(WORDS.deletedToast(label)).first(),
          ).toBeVisible({ timeout: 30000 });
          await expect(ask).toHaveCount(0);
        },
      );
      check(
        `W55 ${who}: the saved head no longer has ${key}`,
        !keysOf(await headColumns()).includes(key),
      );
    }
    check(
      `W55 ${who}: the table ends with its six seeded columns`,
      JSON.stringify(keysOf(await headColumns())) ===
        JSON.stringify(["name", "status", "owner", "due", "hours", "paid"]),
      keysOf(await headColumns()).join(", "),
    );

    // W56: the choice picker's Add: a new word becomes a choice and is set in the cell.
    const word = "Waiting";
    const rowAdd = await rawByName("walk-9");
    const keptStatus = rowAdd?.cells.status;
    if (!keptStatus)
      throw new Error("W56: walk-9 has no Status to put back after the check");
    await cell("walk-9", "status").click();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(1);
    await pickerInput.fill(word);
    await verify(`W56 ${who}: a new word is offered as Add ${word}`, () =>
      expect(pickerOption(WORDS.pickerAdd(word))).toBeVisible(),
    );
    // ----- W113: the choice picker offering Add, in every theme -----
    await themeChecks(
      page,
      "W113",
      who,
      "the choice picker's Add",
      "editor-picker-add",
      {
        scope: '[data-slot="table-cell-picker"]',
        headers: '[data-slot="table-cell-picker-option"]',
        apart: [
          '[data-slot="table-cell-picker-input"]',
          '[data-slot="table-cell-picker-list"]',
        ],
      },
    );
    await pickerOption(WORDS.pickerAdd(word)).click();
    await verify(
      `W56 ${who}: the picker closes and the cell shows ${word}`,
      async () => {
        await expect(picker).toHaveCount(0);
        await expect(cell("walk-9", "status")).toHaveText(word, {
          timeout: 30000,
        });
      },
    );
    await expectRaw(
      `W56 ${who}: the saved head's Status options end with ${word}`,
      async () =>
        (await headColumns()).find((c) => c.key === "status")?.options,
      [...OPTIONS, word],
    );
    await expectRaw(
      `W56 ${who}: the row holds ${word} (raw)`,
      async () => (await rawRow(rowAdd.id)).cells.status,
      word,
    );
    // Put the cell back, then remove the extra choice through the card.
    await cell("walk-9", "status").click();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(1);
    await pickerOption(keptStatus).click();
    await expectRaw(
      `W56 ${who}: the cell is back to ${keptStatus} (raw)`,
      async () => (await rawRow(rowAdd.id)).cells.status,
      keptStatus,
    );
    await openColumnMenu("Status");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    await card
      .getByRole("button", { name: WORDS.removeChoice, exact: true })
      .nth(OPTIONS.length)
      .click();
    await cardButton(WORDS.done).click();
    await expect(card).toHaveCount(0);
    await expectRaw(
      `W56 ${who}: removing the extra choice leaves Status options as ${OPTIONS.join(", ")}`,
      async () =>
        (await headColumns()).find((c) => c.key === "status")?.options,
      OPTIONS,
    );

    // ----- W152: a word typed on a selected (not open) choice cell; Enter adds it -----
    const word152 = "Blocked";
    const kept152 = (await rawByName("walk-9"))?.cells.status;
    if (!kept152)
      throw new Error("W152: walk-9 has no Status to put back after the check");
    await cell("walk-9", "status").click();
    await expect(picker).toHaveCount(0);
    // The first letter opens the picker holding it; the rest is typed in the picker.
    await page.keyboard.type(word152.slice(0, 1));
    await verify(
      `W152 ${who}: a letter typed on the selected Status cell opens the picker holding it`,
      async () => {
        await expect(picker).toHaveCount(1);
        await expect(pickerInput).toBeFocused();
        await expect(pickerInput).toHaveValue(word152.slice(0, 1));
      },
    );
    await page.keyboard.type(word152.slice(1));
    await verify(
      `W152 ${who}: "${word152}" is no choice, so the picker offers Add ${word152}`,
      async () => {
        await expect(pickerInput).toHaveValue(word152);
        await expect(pickerOption(WORDS.pickerAdd(word152))).toBeVisible();
      },
    );
    await page.keyboard.press("Enter");
    await verify(
      `W152 ${who}: Enter adds it: the picker closes and the cell shows ${word152}`,
      async () => {
        await expect(picker).toHaveCount(0);
        await expect(cell("walk-9", "status")).toHaveText(word152, {
          timeout: 30000,
        });
      },
    );
    await expectRaw(
      `W152 ${who}: the saved head's Status options end with ${word152}`,
      async () =>
        (await headColumns()).find((c) => c.key === "status")?.options,
      [...OPTIONS, word152],
    );
    await expectRaw(
      `W152 ${who}: the row holds ${word152} (raw)`,
      async () => (await rawByName("walk-9")).cells.status,
      word152,
    );
    // Put the cell back, then remove the extra choice through the card, as W56 does.
    await cell("walk-9", "status").click();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(1);
    await pickerOption(kept152).click();
    await expectRaw(
      `W152 ${who}: the cell is back to ${kept152} (raw)`,
      async () => (await rawByName("walk-9")).cells.status,
      kept152,
    );
    await openColumnMenu("Status");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    await card
      .getByRole("button", { name: WORDS.removeChoice, exact: true })
      .nth(OPTIONS.length)
      .click();
    await cardButton(WORDS.done).click();
    await expect(card).toHaveCount(0);
    await expectRaw(
      `W152 ${who}: removing the extra choice leaves Status options as ${OPTIONS.join(", ")}`,
      async () =>
        (await headColumns()).find((c) => c.key === "status")?.options,
      OPTIONS,
    );

    // W57a: adding a column, the name guesses its type until a type is picked; after Add the new
    // column's first cell has the focus and is the grid's active cell, so an arrow key starts
    // there. Nothing uses the column, so Delete takes it away again.
    await openColumnMenu("Hours");
    await menuItem(WORDS.addColumnAfter).click();
    await expect(card).toBeVisible();
    await card.getByLabel("Name", { exact: true }).fill("Due date");
    await verify(
      `W57a ${who}: naming the new column "Due date" chooses Date`,
      () =>
        expect(
          card.getByRole("radio", {
            name: WORDS.typeLabel("date"),
            exact: true,
          }),
        ).toHaveAttribute("data-state", "checked"),
    );
    await cardButton(WORDS.addColumn).click();
    await verify(
      `W57a ${who}: the card closes and the focus is in Due date's first cell`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect
          .poll(
            () =>
              page.evaluate(() => {
                const first = document.querySelector(
                  '[data-slot="table-grid"] tbody [data-grid-col="due_date"]',
                );
                return Boolean(first) && document.activeElement === first;
              }),
            { timeout: 30000, intervals: [300] },
          )
          .toBe(true);
      },
    );
    const dueCells = page.locator(
      '[data-slot="table-grid"] tbody [data-grid-col="due_date"]',
    );
    await verify(`W57a ${who}: Due date's first cell is the active cell`, () =>
      expect(dueCells.first()).toHaveAttribute("data-active", "true", {
        timeout: 10000,
      }),
    );
    await page.keyboard.press("ArrowDown");
    await verify(
      `W57a ${who}: ArrowDown goes to Due date in the second row`,
      () => expect(dueCells.nth(1)).toBeFocused({ timeout: 10000 }),
    );
    const dueDate = (await headColumns()).find((c) => c.key === "due_date");
    check(
      `W57a ${who}: the saved head has due_date as a date`,
      dueDate?.type === "date" && dueDate?.label === "Due date",
      JSON.stringify(dueDate),
    );
    await openColumnMenu("Due date");
    await menuItem(WORDS.deleteColumn).click();
    await expect(headerOf("Due date")).toHaveCount(0, { timeout: 30000 });
    check(
      `W57a ${who}: deleting Due date leaves the saved head without due_date`,
      !keysOf(await headColumns()).includes("due_date"),
    );

    // ----- W169: the plus after the last header adds a column at the end -----
    const headerPlus = page.locator('[data-slot="table-add-column"]');
    await verify(
      `W169 ${who}: the plus stands right after the last column's header, on its line`,
      async () => {
        await expect(headerPlus).toBeVisible();
        const plus = await headerPlus.boundingBox();
        const last = await page
          .locator('[data-slot="table-grid"] thead th')
          .last()
          .boundingBox();
        const gap = plus.x - (last.x + last.width);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThanOrEqual(16);
        expect(plus.y).toBeGreaterThanOrEqual(last.y);
        expect(plus.y + plus.height).toBeLessThanOrEqual(
          last.y + last.height + 0.5,
        );
      },
    );
    await headerPlus.click();
    await expect(card).toBeVisible();
    await card.getByLabel("Name", { exact: true }).fill("Remark");
    await card
      .getByRole("radio", { name: WORDS.typeLabel("text"), exact: true })
      .click();
    await cardButton(WORDS.addColumn).click();
    await verify(
      `W169 ${who}: Remark is added as the last column, in the header and the saved head`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect
          .poll(async () => /^Remark/.test((await headerTexts()).at(-1)), {
            timeout: 30000,
          })
          .toBe(true);
        expect(keysOf(await headColumns()).at(-1)).toBe("remark");
      },
    );
    await openColumnMenu("Remark");
    await menuItem(WORDS.deleteColumn).click();
    await expect(headerOf("Remark")).toHaveCount(0, { timeout: 30000 });

    // ----- W170: scrolled sideways, the row numbers and the first column stay in view -----
    const size170 = page.viewportSize();
    try {
      await page.setViewportSize({ width: 800, height: size170.height });
      await verify(
        `W170 ${who}: scrolled to the last column, Name stays where it was, over the others`,
        async () => {
          const at = () =>
            page.evaluate(() => {
              const box = document.querySelector(
                '[data-slot="table-grid"] table',
              ).parentElement;
              const td = box.querySelector('tbody td[data-column="name"]');
              const th = box.querySelector('thead th[data-column="name"]');
              const seen = [td, th].map((el) => {
                const r = el.getBoundingClientRect();
                const hit = document.elementFromPoint(
                  r.left + 20,
                  r.top + r.height / 2,
                );
                return {
                  left: Math.round(r.left),
                  onTop: Boolean(hit && el.contains(hit)),
                };
              });
              return { scrolled: box.scrollLeft, seen };
            });
          const before = await at();
          await page.evaluate(() => {
            const box = document.querySelector(
              '[data-slot="table-grid"] table',
            ).parentElement;
            box.scrollLeft = box.scrollWidth;
          });
          await expect
            .poll(async () => (await at()).scrolled)
            .toBeGreaterThan(50);
          const after = await at();
          expect(after.seen.map((x) => x.left)).toEqual(
            before.seen.map((x) => x.left),
          );
          expect(after.seen.every((x) => x.onTop)).toBe(true);
        },
      );
    } finally {
      await page.setViewportSize(size170);
    }

    // ----- W58 to W59a: rename a choice keeps the rows (DG-585) -----
    // A saved view filtering on Doing, added by API so the rename has a filter to carry.
    const saveHead = async (yaml, summary) => {
      const doc = await api(admin, "GET", `/api/v1/documents/${tableId}`);
      return api(
        admin,
        "POST",
        `/api/v1/documents/${tableId}/revisions`,
        {
          expectedRevisionId: doc.body?.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary,
        },
        { "If-Match": doc.etag },
      );
    };
    const DOING_VIEW =
      "  - { id: doing, name: Doing, kind: grid, filters: [{ key: status, op: is, value: Doing }] }\n";
    const withView = await saveHead(
      (await headYaml()).replace(/\nviews:\n/, `\nviews:\n${DOING_VIEW}`),
      "Walk: a view on Doing",
    );
    if (withView.status !== 201 && withView.status !== 200)
      throw new Error(
        `W58: the Doing view was not saved (${withView.status} ${withView.body?.code ?? ""})`,
      );
    const doingRow = (await rawRows())
      .filter((r) => r.cells.status === "Doing")
      .sort(
        (a, b) =>
          Number(a.cells.name.replace(/\D/g, "")) -
          Number(b.cells.name.replace(/\D/g, "")),
      )[0];
    if (!doingRow) throw new Error("W58: no row holds Doing");
    const viewIds = async () =>
      (await readAll(admin, "&view=doing")).map((r) => r.id);
    const doingFilter = async () =>
      parseYaml(await headYaml()).views?.find((v) => v.id === "doing")
        ?.filters?.[0]?.value;

    // W58: rename Doing to Started in the card.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(view).toBeVisible({ timeout: 60000 });
    await openColumnMenu("Status");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    await card
      .getByLabel(WORDS.choiceInput(OPTIONS.indexOf("Doing") + 1), {
        exact: true,
      })
      .fill("Started");
    await cardButton(WORDS.done).click();
    await verify(
      `W58 ${who}: rename a choice keeps the rows: the card closes and a toast says Doing is now Started`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect(
          columnToast(WORDS.renamedToast("Doing", "Started")).first(),
        ).toBeVisible({ timeout: 30000 });
      },
    );
    await expectRaw(
      `W58 ${who}: the saved head's Status options read Started in Doing's place`,
      async () =>
        (await headColumns()).find((c) => c.key === "status")?.options,
      OPTIONS.map((o) => (o === "Doing" ? "Started" : o)),
    );

    // W59: the row shows the new word; the saved view's filter follows and still shows it.
    await verify(
      `W59 ${who}: rename a choice keeps the rows: ${doingRow.cells.name} shows Started`,
      () =>
        expect(cell(doingRow.cells.name, "status")).toHaveText("Started", {
          timeout: 30000,
        }),
    );
    await expectRaw(
      `W59 ${who}: the row holds Started (raw)`,
      async () => (await rawRow(doingRow.id)).cells.status,
      "Started",
    );
    await expectRaw(
      `W59 ${who}: the Doing view's filter now reads Started`,
      doingFilter,
      "Started",
    );
    await expectRaw(
      `W59 ${who}: the Doing view still shows ${doingRow.cells.name}`,
      async () => (await viewIds()).includes(doingRow.id),
      true,
    );

    // W59a: the toast's Undo brings the old word back, in the rows and the filter.
    await columnToast(WORDS.renamedToast("Doing", "Started"))
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await verify(
      `W59a ${who}: rename a choice keeps the rows: the toast's Undo shows Doing again`,
      () =>
        expect(cell(doingRow.cells.name, "status")).toHaveText("Doing", {
          timeout: 30000,
        }),
    );
    await expectRaw(
      `W59a ${who}: the row holds Doing again (raw)`,
      async () => (await rawRow(doingRow.id)).cells.status,
      "Doing",
    );
    await expectRaw(
      `W59a ${who}: Status options are ${OPTIONS.join(", ")} and the view's filter reads Doing`,
      async () => [
        (await headColumns()).find((c) => c.key === "status")?.options,
        await doingFilter(),
      ],
      [OPTIONS, "Doing"],
    );
    await expectRaw(
      `W59a ${who}: the Doing view still shows ${doingRow.cells.name}`,
      async () => (await viewIds()).includes(doingRow.id),
      true,
    );
    // Take the walk's view off again so the later steps see the table as seeded. The rename and
    // its Undo wrote the view again in the definition's own form, so it goes by its id, not by
    // the text it was added with; a view still there stops the walk here.
    const withoutView = await saveHead(
      defineTable(await headYaml(), [{ op: "removeView", id: "doing" }]).yaml,
      "Walk: the Doing view removed",
    );
    if (
      (withoutView.status !== 201 && withoutView.status !== 200) ||
      parseYaml(await headYaml()).views?.some((v) => v.id === "doing")
    )
      throw new Error(
        `W59a: the Doing view was not removed (${withoutView.status} ${withoutView.body?.code ?? ""})`,
      );

    // W155 and W162 use a text column Note right after Name, added by API with one value in
    // walk-4 (no Status, so no earlier step renamed it); it is removed again after W162.
    const saveHeadOps = async (ops, summary) => {
      const yaml = defineTable(await headYaml(), ops).yaml;
      const head = await api(admin, "GET", `/api/v1/documents/${tableId}`);
      return api(
        admin,
        "POST",
        `/api/v1/documents/${tableId}/revisions`,
        {
          expectedRevisionId: head.body?.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary,
        },
        { "If-Match": head.etag },
      );
    };
    const noteAdded = await saveHeadOps(
      [
        {
          op: "addColumn",
          column: { key: "note", label: "Note", type: "text" },
          after: "name",
        },
      ],
      "A Note column for the walk.",
    );
    const row4 = await rawByName("walk-4");
    const noteSet = await api(admin, "PATCH", rowsPath, {
      rows: [
        { rowId: row4.id, version: row4.version, cells: { note: "kept note" } },
      ],
    });
    check(
      `W155 ${who}: a Note column after Name is saved and walk-4's Note set to "kept note" (API)`,
      noteAdded.status === 201 &&
        noteSet.status === 200 &&
        JSON.stringify(keysOf(await headColumns()).slice(0, 2)) ===
          JSON.stringify(["name", "note"]),
      `${noteAdded.status} ${noteAdded.body?.code ?? ""} ${noteSet.status} ${noteSet.body?.code ?? ""}`,
    );
    await open();
    await expect(cell("walk-4", "note")).toHaveText("kept note", {
      timeout: 30000,
    });
    const noteOf4 = async () => (await rawRow(row4.id))?.cells.note ?? null;

    // ----- W155: an unused column deleted, then the toast's Undo brings it back -----
    await openColumnMenu("Note");
    await menuItem(WORDS.deleteColumn).click();
    const noteToast = columnToast(WORDS.deletedToast("Note"));
    await verify(
      `W155 ${who}: deleting Note (nothing uses it) removes it at once with the toast "${WORDS.deletedToast("Note")}"`,
      async () => {
        await expect(headerOf("Note")).toHaveCount(0, { timeout: 30000 });
        await expect(noteToast.first()).toBeVisible({ timeout: 30000 });
        await expect(ask).toHaveCount(0);
      },
    );
    check(
      `W155 ${who}: the saved head no longer has note`,
      !keysOf(await headColumns()).includes("note"),
    );
    await noteToast
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await verify(
      `W155 ${who}: the toast's Undo brings Note back, in the grid and in the saved head`,
      async () => {
        await expect(headerOf("Note")).toHaveCount(1, { timeout: 30000 });
        await expect
          .poll(async () => keysOf(await headColumns()).slice(0, 2), {
            timeout: 30000,
            intervals: [300],
          })
          .toEqual(["name", "note"]);
      },
    );
    await verify(`W155 ${who}: Note comes back with its value in walk-4`, () =>
      expect(cell("walk-4", "note")).toHaveText("kept note", {
        timeout: 30000,
      }),
    );
    await expectRaw(
      `W155 ${who}: walk-4 still holds its Note (raw)`,
      noteOf4,
      "kept note",
    );

    // ----- W162: a pasted cell with a line break stays one cell -----
    const rows162 = (await rawRows()).length;
    await cell("walk-4", "note").click();
    await clipboard('"Two\nlines"');
    await page.keyboard.press("ControlOrMeta+v");
    await expectRaw(
      `W162 ${who}: a quoted field holding a line break pastes as one value with the break (raw)`,
      noteOf4,
      "Two\nlines",
    );
    await verify(
      `W162 ${who}: the one cell reads "Two" and "lines"; no row is made (${rows162})`,
      async () => {
        await expect(cell("walk-4", "note")).toContainText("Two");
        await expect(cell("walk-4", "note")).toContainText("lines");
        await expect(footerCount).toHaveText(countLabel(rows162));
      },
    );
    check(
      `W162 ${who}: raw, the row count is unchanged`,
      (await rawRows()).length === rows162,
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W162 ${who}: Ctrl/Cmd+Z puts walk-4's Note back (raw)`,
      noteOf4,
      "kept note",
    );
    // At the last row, two lines over Name and Note: the first line goes over the last row, the
    // second makes one row whose Note holds the break.
    await loadAll(rows162);
    // The rows arrive in parts: the last row is the server's, and the grid is scrolled until it
    // is drawn, not whichever row was the lowest while a part was still on its way.
    const lastName = (await rawRows()).at(-1).cells.name;
    await expect
      .poll(
        async () => {
          await scrollGrid("bottom");
          return (await bodyOrder()).at(-1)?.name;
        },
        { timeout: 30000, intervals: [300] },
      )
      .toBe(lastName);
    const last162 = await rawByName(lastName);
    await cell(lastName, "name").click();
    await clipboard('A\tfirst\nB\t"two\nlines"\n');
    await page.keyboard.press("ControlOrMeta+v");
    await verify(
      `W162 ${who}: two pasted lines at the last row make exactly one row (${rows162 + 1})`,
      () =>
        expect(footerCount).toHaveText(countLabel(rows162 + 1), {
          timeout: 30000,
        }),
    );
    await expectRaw(
      `W162 ${who}: the last row takes the first line and the new row holds the break in its Note (raw)`,
      async () => {
        const all = await rawRows();
        return [
          all.length,
          all.find((r) => r.id === last162.id)?.cells.note ?? null,
          all.filter((r) => r.cells.name === "B").map((r) => r.cells.note),
        ];
      },
      [rows162 + 1, "first", ["two\nlines"]],
    );
    await scrollGrid("bottom");
    await verify(
      `W162 ${who}: the new row's Note cell reads "two" and "lines"`,
      async () => {
        await expect(cell("B", "note")).toContainText("two", {
          timeout: 30000,
        });
        await expect(cell("B", "note")).toContainText("lines");
      },
    );
    await cell("A", "name").click();
    await page.keyboard.press("ControlOrMeta+z");
    await verify(
      `W162 ${who}: one Ctrl/Cmd+Z removes the made row (${rows162})`,
      () =>
        expect(footerCount).toHaveText(countLabel(rows162), {
          timeout: 30000,
        }),
    );
    await expectRaw(
      `W162 ${who}: raw, the last row has its name and Note back and the made row is gone`,
      async () => {
        const all = await rawRows();
        const was = all.find((r) => r.id === last162.id);
        return [all.length, was?.cells.name ?? null, was?.cells.note ?? null];
      },
      [rows162, lastName, last162.cells.note ?? null],
    );
    // Note goes again (by API), and the page reads the six seeded columns.
    const noteRemoved = await saveHeadOps(
      [{ op: "removeColumn", key: "note" }],
      "The walk's Note column goes.",
    );
    check(
      `W162 ${who}: Note is removed again and the table has its six seeded columns`,
      noteRemoved.status === 201 &&
        JSON.stringify(keysOf(await headColumns())) ===
          JSON.stringify(["name", "status", "owner", "due", "hours", "paid"]),
      `${noteRemoved.status} ${noteRemoved.body?.code ?? ""}`,
    );
    await open();

    // ----- W60 to W63: totals at the bottom and the range sum -----
    const hoursTotal = page.locator(
      '[data-slot="table-footer"] [data-slot="table-totals"] [data-total="hours"]',
    );
    const totalsNote = page.locator('[data-slot="table-totals-note"]');
    const totalsHours = async () =>
      numberOf(await hoursTotal.locator("b").innerText());
    const withTotal = defineTable(await headYaml(), [
      { op: "setColumn", key: "hours", set: { total: "sum" } },
    ]).yaml;
    const headNow = await api(admin, "GET", `/api/v1/documents/${tableId}`);
    const totalSaved = await api(
      admin,
      "POST",
      `/api/v1/documents/${tableId}/revisions`,
      {
        expectedRevisionId: headNow.body?.headRevisionId,
        yaml: withTotal,
        schemaVersion: "1",
        summary: "Hours shows its sum at the bottom.",
      },
      { "If-Match": headNow.etag },
    );
    check(
      `W60 ${who}: Hours is saved with total: sum`,
      totalSaved.status === 201 &&
        (await headColumns()).find((c) => c.key === "hours")?.total === "sum",
      `${totalSaved.status} ${totalSaved.body?.code ?? ""}`,
    );
    const rowsNow = await rawRows();
    const hoursSum = rowsNow
      .map((r) => r.cells.hours)
      .filter((v) => typeof v === "number" && Number.isFinite(v))
      .reduce((a, b) => a + b, 0);
    for (const [theme, label] of [
      [DARK, "dark"],
      [LIGHT, "light"],
    ]) {
      await page.evaluate(
        ([keys, value]) =>
          keys.forEach((key) => localStorage.setItem(key, value)),
        [THEME_KEYS, theme],
      );
      await open();
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              document.documentElement.getAttribute("data-theme"),
            ),
          { timeout: 15000 },
        )
        .toBe(theme);
      await verify(
        `W60 ${who} (${label}): the footer shows the sum of all ${rowsNow.length} rows' Hours (${hoursSum}), named "Hours"`,
        async () => {
          await expect(hoursTotal).toBeVisible({ timeout: 30000 });
          await expect(hoursTotal).toHaveAttribute("data-kind", "sum");
          await expect
            .poll(totalsHours, { timeout: 30000, intervals: [300] })
            .toBe(hoursSum);
          await expect(hoursTotal).toHaveText(/^Hours [\d,.-]+$/);
        },
      );
      await verify(
        `W60 ${who} (${label}): the total counts every row, so the footer adds no note to it`,
        () => expect(totalsNote).toHaveCount(0),
      );
      await shot(page, `table-editor-totals-${label}`);
    }
    // Reviewer finding C1: a total cut off is still "visible" to Playwright, so the footer's parts
    // are measured: each lies inside the footer, holds its own words and reaches no other part,
    // and all of them stand on one line.
    const footParts = await page
      .locator('[data-slot="table-footer"]')
      .evaluate((footer) => {
        const box = (el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        };
        return {
          footer: box(footer),
          parts: [
            ...footer.querySelectorAll(
              '[data-slot="table-row-count"], [data-slot="table-totals"] > [data-total]',
            ),
          ].map((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return {
              text: el.textContent.trim(),
              box: box(el),
              words: box(range),
            };
          }),
        };
      });
    const outside = (a, b) =>
      a.left < b.left - 0.5 ||
      a.right > b.right + 0.5 ||
      a.top < b.top - 0.5 ||
      a.bottom > b.bottom + 0.5;
    check(
      `W60 ${who}: the row count and the total stand on one line in the footer, whole and apart`,
      footParts.parts.length === 2 &&
        footParts.parts.every(
          (part, i) =>
            !outside(part.box, footParts.footer) &&
            part.words.left >= part.box.left - 0.5 &&
            part.words.right <= part.box.right + 0.5 &&
            (i === 0 ||
              (part.box.left >= footParts.parts[i - 1].box.right &&
                Math.abs(part.box.top - footParts.parts[i - 1].box.top) <= 4)),
        ),
      JSON.stringify(footParts),
    );
    // ----- W114: the footer with its totals, in every theme -----
    await themeChecks(page, "W114", who, "the totals", "editor-totals", {
      scope: '[data-slot="table-asset-view"]',
      headers:
        '[data-slot="table-row-count"], [data-slot="table-totals"] > [data-total]',
      apart: [
        '[data-slot="table-toolbar"]',
        '[data-slot="table-grid"] [data-slot="data-grid"]',
        '[data-slot="table-new-row"]',
        '[data-slot="table-footer"]',
      ],
    });

    const rangeSum = async (names) => {
      let sum = 0;
      for (const name of names) {
        const value = (await rawByName(name))?.cells.hours;
        if (typeof value === "number") sum += value;
      }
      return sum;
    };
    const fiveSum = await rangeSum([
      "walk-10",
      "walk-11",
      "walk-12",
      "walk-13",
      "walk-14",
    ]);
    const showsOnce = (value) => async () => {
      await expect(statusBar).toContainText(value.toLocaleString("en"));
      const text = (await statusBar.innerText()).replace(/\s+/g, " ");
      const plain = value.toLocaleString("en").replace(/[.,]/g, "\\$&");
      expect(
        text.match(new RegExp(`(?<![\\d,.])${plain}(?![\\d,.])`, "g"))?.length,
      ).toBe(1);
    };
    // W61: Shift+arrows.
    await cell("walk-10", "hours").click();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("Shift+ArrowDown");
    await verify(
      `W61 ${who}: Shift+ArrowDown four times from walk-10's Hours shows their sum ${fiveSum} once`,
      showsOnce(fiveSum),
    );
    // W62: a drag over the same cells. The person drags over cells they can see: walk-14 is
    // centred first, or it can sit under the new-row line, and the drag ends on the last row in
    // view.
    await page.keyboard.press("Escape");
    await cell("walk-14", "hours").evaluate((el) =>
      el.scrollIntoView({ block: "center" }),
    );
    await expect(cell("walk-10", "hours")).toBeInViewport({ ratio: 1 });
    const from = await cell("walk-10", "hours").boundingBox();
    const to = await cell("walk-14", "hours").boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    await verify(
      `W62 ${who}: a drag from walk-10's Hours to walk-14's shows their sum ${fiveSum} once`,
      showsOnce(fiveSum),
    );
    // W63: a range over text, a person, dates and numbers sums the numbers only.
    const threeSum = await rangeSum(["walk-10", "walk-11", "walk-12"]);
    await cell("walk-10", "status").click();
    await cell("walk-12", "hours").click({ modifiers: ["Shift"] });
    await verify(
      `W63 ${who}: Status to Hours over three rows sums the Hours only (${threeSum})`,
      showsOnce(threeSum),
    );
    await page.keyboard.press("Escape");

    // ----- W64 to W69: At the bottom in the column card -----
    const totalField = card.locator('[data-slot="table-column-total"]');
    const hoursValues = rowsNow
      .map((r) => r.cells.hours)
      .filter((v) => typeof v === "number" && Number.isFinite(v));
    const hoursAverage = hoursValues.length ? hoursSum / hoursValues.length : 0;
    await openColumnMenu("Hours");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    await verify(
      `W64 ${who}: the Hours card has At the bottom, showing Sum`,
      async () => {
        await expect(totalField).toBeVisible();
        await expect(totalField).toContainText(WORDS.atBottom);
        await expect(totalField.getByRole("combobox")).toHaveText(
          WORDS.totals.sum,
        );
      },
    );
    // ----- W115: the column card with At the bottom, in every theme -----
    await themeChecks(
      page,
      "W115",
      who,
      "the column card",
      "column-card",
      CARD_LAYOUT(
        '[data-slot="table-column-card"] input',
        '[data-slot="table-column-total"] label',
        '[data-slot="table-column-total"] [role="combobox"]',
      ),
    );
    await totalField.getByRole("combobox").click();
    await page
      .getByRole("option", { name: WORDS.totals.average, exact: true })
      .click();
    await expect(totalField.getByRole("combobox")).toHaveText(
      WORDS.totals.average,
    );
    await cardButton(WORDS.done).click();
    await verify(
      `W65 ${who}: the card closes and a toast says Hours changed`,
      async () => {
        await expect(card).toHaveCount(0);
        await expect(
          columnToast(WORDS.changedToast("Hours")).first(),
        ).toBeVisible({ timeout: 30000 });
      },
    );
    const averaged = (await headColumns()).find((c) => c.key === "hours");
    check(
      `W66 ${who}: the saved head has Hours with total: average`,
      averaged?.total === "average",
      JSON.stringify(averaged),
    );
    await verify(
      `W67 ${who}: the footer shows the average of all ${rowsNow.length} rows' Hours (${hoursAverage.toFixed(2)})`,
      // Within the precision the cell shows: half a unit of its last digit.
      () =>
        expect
          .poll(
            async () => {
              const text = await hoursTotal.locator("b").innerText();
              const digits = /[.](\d+)/.exec(text)?.[1]?.length ?? 0;
              return (
                Math.abs(numberOf(text) - hoursAverage) <=
                0.5 * 10 ** -digits + 1e-9
              );
            },
            { timeout: 30000, intervals: [300] },
          )
          .toBe(true),
    );
    await verify(
      `W67 ${who}: the total is named "Hours average" before its value`,
      () => expect(hoursTotal).toHaveText(/^Hours average [\d,.-]+$/),
    );
    await columnToast(WORDS.changedToast("Hours"))
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await headColumns()).find((c) => c.key === "hours")?.total ?? null,
        { timeout: 30000, intervals: [300] },
      )
      .toBe("sum")
      .catch(() => undefined);
    const backToSum = (await headColumns()).find((c) => c.key === "hours");
    check(
      `W68 ${who}: the toast's Undo brings total: sum back in the saved head`,
      backToSum?.total === "sum",
      JSON.stringify(backToSum),
    );
    await verify(
      `W68 ${who}: the footer shows the sum again (${hoursSum})`,
      () =>
        expect
          .poll(totalsHours, { timeout: 30000, intervals: [300] })
          .toBe(hoursSum),
    );
    await openColumnMenu("Name");
    await menuItem(WORDS.editColumn).click();
    await expect(card).toBeVisible();
    await verify(
      `W69 ${who}: the card of Name (Text) has no At the bottom`,
      () => expect(totalField).toHaveCount(0),
    );
    await cardButton(WORDS.cancel).click();
    await expect(card).toHaveCount(0);

    // ----- W150: typing over a number moves the total at the bottom; undo puts both back -----
    // The prototype check also has the row's computed cell follow the typed number: W151 walks
    // that half, while the formula column Double hours still exists (W55 deletes it).
    const row150 = await rawByName("walk-3");
    const hours150 = row150.cells.hours;
    const sum150 = (await rawRows())
      .map((r) => r.cells.hours)
      .filter((v) => typeof v === "number" && Number.isFinite(v))
      .reduce((a, b) => a + b, 0);
    const typed150 = hours150 + 100;
    await verify(
      `W150 ${who}: before typing, the Hours total reads the server's sum (${sum150})`,
      () =>
        expect
          .poll(totalsHours, { timeout: 30000, intervals: [300] })
          .toBe(sum150),
    );
    await cell("walk-3", "hours").click();
    await page.keyboard.type(String(typed150));
    await page.keyboard.press("Enter");
    await expectRaw(
      `W150 ${who}: walk-3's Hours typed over as ${typed150} is saved (raw)`,
      async () => (await rawRow(row150.id)).cells.hours,
      typed150,
    );
    await verify(
      `W150 ${who}: the cell shows ${typed150} and the Hours total follows (${sum150 + 100})`,
      async () => {
        await expect(cell("walk-3", "hours")).toHaveText(String(typed150));
        await expect
          .poll(totalsHours, { timeout: 30000, intervals: [300] })
          .toBe(sum150 + 100);
      },
    );
    await cell("walk-3", "hours").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expectRaw(
      `W150 ${who}: Ctrl/Cmd+Z puts walk-3's Hours back (raw ${hours150})`,
      async () => (await rawRow(row150.id)).cells.hours,
      hours150,
    );
    await verify(
      `W150 ${who}: the cell and the Hours total are back (${hours150}, ${sum150})`,
      async () => {
        await expect(cell("walk-3", "hours")).toHaveText(String(hours150));
        await expect
          .poll(totalsHours, { timeout: 30000, intervals: [300] })
          .toBe(sum150);
      },
    );

    // ----- W44: a row being worked in stays in place, then moves out -----
    await addOpenFilter();
    await expect(chip("Status is Open")).toBeVisible();
    await scrollGrid("top");
    const openShown = (await bodyOrder()).filter(
      (entry) => entry.status === "Open",
    );
    const [worked, other] = openShown.map((entry) => entry.name);
    check(
      `W44 ${who}: two Open rows are drawn under Filter Status is Open`,
      typeof worked === "string" && typeof other === "string",
      `${openShown.length} drawn`,
    );
    const workedId = (await rawByName(worked)).id;
    const movedOut = page.locator('[data-slot="table-moved-out"]');
    await cell(worked, "status").click();
    await page.keyboard.press("Enter");
    await pickerOption("Done").click();
    await expectRaw(
      `W44 ${who}: ${worked}'s Status is picked to Done (raw)`,
      () => statusOf(workedId),
      "Done",
    );
    await verify(
      `W44 ${who}: while worked in, ${worked} stays on screen out of the filter, and nothing is said`,
      async () => {
        await expect(cell(worked, "status")).toHaveText("Done");
        await expect(movedOut).toHaveCount(0);
      },
    );
    await cell(other, "name").click();
    await verify(
      `W44 ${who}: a click on another row lets ${worked} go: it leaves, and the bar says "${WORDS.movedOutOf("All tasks")}" with ${WORDS.showMoved}`,
      async () => {
        await expect(nameCell(worked)).toHaveCount(0, { timeout: 30000 });
        await expect(movedOut).toContainText(WORDS.movedOutOf("All tasks"));
        await expect(
          movedOut.getByRole("button", { name: WORDS.showMoved, exact: true }),
        ).toBeVisible();
      },
    );
    const everyRow = (await rawRows()).length;
    await movedOut
      .getByRole("button", { name: WORDS.showMoved, exact: true })
      .click();
    await verify(
      `W44 ${who}: ${WORDS.showMoved} drops the filter: no chip, the footer counts all ${everyRow} rows, the line is gone`,
      async () => {
        await expect(chip("Status is Open")).toHaveCount(0);
        await expect(footerCount).toHaveText(countLabel(everyRow), {
          timeout: 30000,
        });
        await expect(movedOut).toHaveCount(0);
      },
    );
    const workedNow = await rawRow(workedId);
    const putBack = await api(admin, "PATCH", rowsPath, {
      rows: [
        {
          rowId: workedId,
          version: workedNow.version,
          cells: { status: "Open" },
        },
      ],
    });
    check(
      `W44 ${who}: ${worked} is put back to Open (API)`,
      putBack.status === 200,
      `${putBack.status} ${putBack.body?.code ?? ""}`,
    );
    // The person's own look (no filter now) is put back to the saved view for the steps after.
    const backToSaved = page
      .locator('[data-slot="table-only-you"]')
      .getByRole("button", { name: WORDS.backToSaved });
    if (await backToSaved.count()) await backToSaved.click();

    // ----- W40: Save for everyone, then the reader sees the saved view -----
    const onlyYouLine = page.locator('[data-slot="table-only-you"]');
    const saveForEveryone = onlyYouLine.getByRole("button", {
      name: WORDS.saveForEveryone,
      exact: true,
    });
    const savedToast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: WORDS.savedForEveryone("All tasks") });
    const viewLines = (text, pattern) =>
      text
        .split("\n")
        .filter((l) => pattern.test(l))
        .join(" | ");
    await addOpenFilter();
    await verify(
      `W40 ${who}: with Filter Status is Open the bar says "${WORDS.onlyYou}" and offers ${WORDS.saveForEveryone}`,
      async () => {
        await expect(onlyYouLine).toContainText(WORDS.onlyYou);
        await expect(saveForEveryone).toBeVisible();
      },
    );
    // ----- W95: Save for everyone in every theme -----
    await themeChecks(
      page,
      "W95",
      who,
      "Save for everyone",
      "editor-save-for-everyone",
      {
        scope: '[data-slot="table-asset-view"]',
        headers: '[data-slot="table-only-you"], [data-slot="table-chip"]',
        apart: [
          '[data-slot="table-tabs"]',
          '[data-slot="table-only-you"]',
          '[data-slot="table-grid"] [data-slot="data-grid"]',
          '[data-slot="table-footer"]',
        ],
      },
    );
    await saveForEveryone.click();
    await verify(
      `W40 ${who}: the toast says "${WORDS.savedForEveryone("All tasks")}" and "${WORDS.onlyYou}" goes`,
      async () => {
        await expect(savedToast.first()).toBeVisible({ timeout: 30000 });
        await expect(onlyYouLine).toHaveCount(0, { timeout: 30000 });
      },
    );
    const savedView = await headYaml();
    check(
      `W40 ${who}: the saved head's view All tasks filters by Status is Open`,
      /filters:[\s\S]*key: status[\s\S]*op: is[\s\S]*value: Open/.test(
        savedView,
      ),
      viewLines(savedView, /filters|op:|value:/),
    );
    // The steps before changed some rows' Status: the Open count as the server holds it now.
    const openNow = (await readAll(admin, onlyOpen)).length;
    await reader.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await reader.reload({ waitUntil: "domcontentloaded" });
    await verify(
      `W40 ${readerWho}: reloaded, the reader sees the chip "Status is Open", ${openNow} rows and no ${WORDS.saveForEveryone}`,
      async () => {
        await expect(
          reader
            .locator('[data-slot="table-chip"]')
            .getByRole("button", { name: "Status is Open", exact: true }),
        ).toBeVisible({ timeout: 60000 });
        await expect(
          reader.locator('[data-slot="table-row-count"]'),
        ).toHaveText(countLabel(openNow), { timeout: 30000 });
        await expect(
          reader.getByRole("button", {
            name: WORDS.saveForEveryone,
            exact: true,
          }),
        ).toHaveCount(0);
      },
    );
    // Put the view back: the filter off, saved for everyone again.
    await page
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await saveForEveryone.click();
    await expect(onlyYouLine).toHaveCount(0, { timeout: 30000 });
    const putBackView = await headYaml();
    check(
      `W40 ${who}: saved again without the filter, the view has no conditions`,
      !/filters:/.test(putBackView),
      viewLines(putBackView, /filters/),
    );

    // ----- W174: rows as low and words as small as a sheet's, and the three heights as drawn -----
    const rowBox = () =>
      page.evaluate(() => {
        const row = document.querySelector(
          '[data-slot="table-grid"] .table-sheet-row',
        );
        const cells = [...(row?.querySelectorAll("td") ?? [])];
        const wordsTop = (key) => {
          // The letters, not the boxes around them: one cell's box is higher than another's.
          const words = document.createRange();
          words.selectNodeContents(
            document
              .createTreeWalker(
                row?.querySelector(`td[data-column="${key}"]`) ?? document.body,
                NodeFilter.SHOW_TEXT,
              )
              .nextNode() ?? document.body,
          );
          return words.getBoundingClientRect().top;
        };
        const middle = (element) => {
          const box = element?.getBoundingClientRect();
          return box ? box.top + box.height / 2 : NaN;
        };
        const plus = document.querySelector('[data-slot="table-add-column"]');
        const head = document.querySelector(
          '[data-slot="table-grid"] thead th',
        );
        return {
          height: Math.round(row?.getBoundingClientRect().height ?? 0),
          font: cells.length ? getComputedStyle(cells[1]).fontSize : "",
          fits: cells.every((c) => c.scrollHeight <= c.clientHeight + 1),
          level:
            Math.abs(wordsTop("name") - wordsTop("hours")) < 0.5 &&
            Math.abs(middle(plus) - middle(head)) <= 1,
        };
      });
    const drawnAs = (height) =>
      expect
        .poll(rowBox, { timeout: 15000, intervals: [100] })
        .toEqual({ height, font: "13px", fits: true, level: true });
    await verify(
      `W174 ${who}: a table opens with rows 28 px high and 13 px words`,
      () => drawnAs(28),
    );
    for (const [label, height] of [
      ["Short", 24],
      ["Tall", 44],
      ["Medium", 28],
    ])
      await verify(
        `W174 ${who}: Row height ${label} draws rows ${height} px high, every cell inside its row`,
        async () => {
          await openOptions();
          await optionsList()
            .getByRole("group", { name: WORDS.rowHeight })
            .getByRole("button", { name: label, exact: true })
            .click();
          await page.keyboard.press("Escape");
          await expect(optionsList()).toHaveCount(0);
          await drawnAs(height);
        },
      );

    // ----- W41: a new board view, named, with lanes by Status -----
    const tabNamed = (name) =>
      page
        .locator('[data-slot="table-tabs"]')
        .getByRole("tab", { name, exact: true });
    const nameField = page.locator('[data-slot="table-view-name"]');
    const boardEl = page.locator(
      '[data-slot="table-board"][data-state="ready"]',
    );
    const laneOf = (value) =>
      page.locator(`[data-slot="table-board-lane"][data-lane="${value}"]`);
    await page.locator('[data-slot="table-new-view"]').click();
    await page
      .getByRole("menuitem", { name: WORDS.board, exact: true })
      .click();
    await verify(
      `W41 ${who}: New view, Board opens the name field on "${WORDS.newBoardName}"`,
      () =>
        expect(nameField).toHaveValue(WORDS.newBoardName, { timeout: 30000 }),
    );
    await nameField.fill("Walk board");
    await nameField.press("Enter");
    const boardView = (text) =>
      /- id: board\b[\s\S]*?kind: board/.test(text) ||
      /id: board,[^}]*kind: board/.test(text);
    await verify(`W41 ${who}: "Walk board" is the selected tab`, () =>
      expect(tabNamed("Walk board")).toHaveAttribute("aria-selected", "true", {
        timeout: 30000,
      }),
    );
    let boardHead = "";
    await verify(
      `W41 ${who}: the saved head holds the board (kind board, group status)`,
      () =>
        expect
          .poll(
            async () => {
              boardHead = await headYaml();
              return (
                boardView(boardHead) &&
                /Walk board/.test(boardHead) &&
                /group: status/.test(boardHead)
              );
            },
            { timeout: 30000, intervals: [300] },
          )
          .toBe(true),
    );
    const laneRows = await rawRows();
    const countOf = (value) =>
      laneRows.filter((r) => (r.cells.status ?? null) === value).length;
    await verify(
      `W41 ${who}: lanes Open, Doing, Done and No status with the server's counts`,
      async () => {
        await expect(boardEl).toHaveAttribute("data-group", "status", {
          timeout: 60000,
        });
        for (const [value, label] of [
          ["Open", "Open"],
          ["Doing", "Doing"],
          ["Done", "Done"],
          ["", "No status"],
        ]) {
          const heading = laneOf(value).locator(
            '[data-slot="table-board-lane-heading"]',
          );
          await expect(heading).toContainText(label);
          await expect(
            heading.locator('[data-slot="table-board-lane-count"]'),
          ).toHaveText(String(countOf(value || null)), { timeout: 30000 });
        }
      },
    );
    await verify(
      `W41 ${who}: on the board Group reads "${WORDS.boardColumns}" and Row height is gone`,
      async () => {
        await openOptions();
        await expect(option("group")).toContainText(WORDS.boardColumns);
        await expect(
          optionsList().getByRole("group", { name: WORDS.rowHeight }),
        ).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(optionsList()).toHaveCount(0);
      },
    );
    await shot(page, "table-editor-board");
    // ----- W96: the board in every theme -----
    await themeChecks(page, "W96", who, "the board", "editor-board", {
      scope: '[data-slot="table-asset-view"]',
      headers:
        '[data-slot="table-board-lane-heading"], [data-slot="table-board-card-title"]',
      apart: [
        '[data-slot="table-tabs"]',
        '[data-slot="table-toolbar"]',
        '[data-slot="table-board"]',
        '[data-slot="table-footer"]',
      ],
    });

    // ----- W42: a card moved by arrow, then undone -----
    const openCard = laneOf("Open").locator("[data-card-id]").first();
    const cardId = await openCard.getAttribute("data-card-id");
    const cardIn = (value) =>
      laneOf(value).locator(`[data-card-id="${cardId}"]`);
    const serverStatus = async () =>
      (await rawRow(cardId))?.cells.status ?? null;
    await openCard.focus();
    await page.keyboard.press("ArrowRight");
    await verify(
      `W42 ${who}: Right moves the card to Doing and the focus stays on it`,
      async () => {
        await expect(cardIn("Doing")).toBeVisible({ timeout: 30000 });
        await expect(cardIn("Doing")).toBeFocused();
      },
    );
    await verify(`W42 ${who}: the server row holds Doing`, () =>
      expect
        .poll(serverStatus, { timeout: 30000, intervals: [300] })
        .toBe("Doing"),
    );
    await page.keyboard.press("ControlOrMeta+z");
    await verify(
      `W42 ${who}: Ctrl/Cmd+Z puts the card back in Open, on the server too`,
      async () => {
        await expect(cardIn("Open")).toBeVisible({ timeout: 30000 });
        await expect
          .poll(serverStatus, { timeout: 30000, intervals: [300] })
          .toBe("Open");
      },
    );

    // ----- W156: the same card dragged with the pointer to Doing, then undone -----
    // Dropped on the Doing lane's heading: a lane is as tall as its cards, so its middle can lie
    // below the screen.
    await cardIn("Open").dragTo(
      laneOf("Doing").locator('[data-slot="table-board-lane-heading"]'),
    );
    await verify(
      `W156 ${who}: dragging the card onto the Doing lane moves it there`,
      () => expect(cardIn("Doing")).toBeVisible({ timeout: 30000 }),
    );
    await verify(`W156 ${who}: the server row holds Doing after the drag`, () =>
      expect
        .poll(serverStatus, { timeout: 30000, intervals: [300] })
        .toBe("Doing"),
    );
    await cardIn("Doing").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await verify(
      `W156 ${who}: Ctrl/Cmd+Z puts the dragged card back in Open, on the server too`,
      async () => {
        await expect(cardIn("Open")).toBeVisible({ timeout: 30000 });
        await expect
          .poll(serverStatus, { timeout: 30000, intervals: [300] })
          .toBe("Open");
      },
    );

    // ----- W171: a lane's Add makes a card there; W172: the opened row's Delete removes it -----
    const lane171 = laneOf("Doing");
    await lane171.locator('[data-slot="table-board-add"]').click();
    const newCard = lane171.locator('[data-slot="table-board-add-name"]');
    await expect(newCard).toBeFocused();
    await newCard.fill("lane-added");
    await newCard.press("Enter");
    await expectRaw(
      `W171 ${who}: a name typed in Doing's Add makes a row with Status Doing (raw)`,
      async () => (await rawByName("lane-added"))?.cells.status ?? null,
      "Doing",
    );
    const id171 = (await rawByName("lane-added"))?.id;
    const card171 = lane171.locator(`[data-card-id="${id171}"]`);
    await verify(`W171 ${who}: its card stands in the Doing lane`, () =>
      expect(card171).toBeVisible({ timeout: 30000 }),
    );
    await newCard.press("Escape");
    await expect(newCard).toHaveCount(0);
    await card171.click();
    await expect(rowPanel).toBeVisible({ timeout: 30000 });
    await verify(
      `W172 ${who}: the opened row offers "${WORDS.deleteRows(1)}"; it closes the row, removes the card and says so`,
      async () => {
        await rowPanel
          .getByRole("button", { name: WORDS.deleteRows(1), exact: true })
          .click();
        await expect(rowPanel).toBeHidden();
        await expect(card171).toHaveCount(0, { timeout: 30000 });
        await expect(
          page
            .locator("[data-sonner-toast]")
            .filter({ hasText: WORDS.rowsDeleted(1) })
            .first(),
        ).toBeVisible({ timeout: 30000 });
      },
    );
    await expectRaw(
      `W172 ${who}: the row is gone on the server`,
      async () => (await rawRow(id171)) ?? null,
      null,
    );

    // ----- W43: rename from the tab, delete, Undo -----
    await tabNamed("Walk board").focus();
    await page.keyboard.press("F2");
    await expect(nameField).toBeVisible({ timeout: 30000 });
    await nameField.fill("Walk lanes");
    await nameField.press("Enter");
    await verify(
      `W43 ${who}: F2 renames the board to "Walk lanes"`,
      async () => {
        await expect(tabNamed("Walk lanes")).toBeVisible({ timeout: 30000 });
        await expect
          .poll(async () => /Walk lanes/.test(await headYaml()), {
            timeout: 30000,
            intervals: [300],
          })
          .toBe(true);
      },
    );
    await tabNamed("Walk lanes").click({ button: "right" });
    await page
      .getByRole("menuitem", { name: WORDS.deleteView, exact: true })
      .click();
    const deletedToast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: WORDS.deletedView("Walk lanes") });
    await verify(
      `W43 ${who}: Delete removes the tab with the toast "${WORDS.deletedView("Walk lanes")}"`,
      async () => {
        await expect(deletedToast.first()).toBeVisible({ timeout: 30000 });
        await expect(tabNamed("Walk lanes")).toHaveCount(0);
        await expect
          .poll(async () => boardView(await headYaml()), {
            timeout: 30000,
            intervals: [300],
          })
          .toBe(false);
      },
    );
    await deletedToast
      .first()
      .getByRole("button", { name: WORDS.undo, exact: true })
      .click();
    await verify(
      `W43 ${who}: Undo puts the board back with its id and definition`,
      async () => {
        await expect(tabNamed("Walk lanes")).toBeVisible({ timeout: 30000 });
        await expect
          .poll(
            async () => {
              const text = await headYaml();
              return (
                boardView(text) &&
                /Walk lanes/.test(text) &&
                /group: status/.test(text)
              );
            },
            { timeout: 30000, intervals: [300] },
          )
          .toBe(true);
      },
    );
    // The steps after work in the grid.
    await tabNamed("All tasks").click();
    await expect(page.locator('[data-slot="table-grid"]')).toBeVisible({
      timeout: 30000,
    });

    // ----- W70 to W75: columns moved and sized, the person's own; Escape from a column menu -----
    const onlyYouNow = page.locator('[data-slot="table-only-you"]');
    if (await onlyYouNow.count())
      await onlyYouNow.getByRole("button", { name: WORDS.backToSaved }).click();
    await expect(onlyYouNow).toHaveCount(0, { timeout: 30000 });
    /** The drawn columns, left to right (never the tick boxes). */
    const headerOrder = (at) =>
      at.evaluate(() =>
        [
          ...document.querySelectorAll(
            '[data-slot="table-grid"] thead th[data-column]',
          ),
        ]
          .map((th) => th.getAttribute("data-column"))
          .filter((key) => key !== "select"),
      );
    const headerAt = (at, label) =>
      at
        .locator('[data-slot="table-grid"] thead th')
        .filter({ hasText: new RegExp(`^${label}`) });
    const widthOf = async (at, label) =>
      Math.round((await headerAt(at, label).boundingBox())?.width ?? 0);
    /** Whether `a` is drawn right before `b`. */
    const adjacent = (order, a, b) => order.indexOf(a) === order.indexOf(b) - 1;
    const columnsAsAuthored = (text) =>
      text.indexOf("key: status") < text.indexOf("key: paid") &&
      !/width:/.test(text);
    // W70: a drag of the Paid header onto the left half of Status.
    const paidBox = await headerAt(page, "Paid").boundingBox();
    const statusBox = await headerAt(page, "Status").boundingBox();
    await page.mouse.move(paidBox.x + 16, paidBox.y + paidBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(statusBox.x + 8, statusBox.y + statusBox.height / 2, {
      steps: 12,
    });
    await page.mouse.up();
    await verify(
      `W70 ${who}: a drag of the Paid header puts Paid before Status; "${WORDS.onlyYou}" offers ${WORDS.saveForEveryone}, and the table text is unchanged until it is pressed`,
      async () => {
        await expect
          .poll(
            async () => adjacent(await headerOrder(page), "paid", "status"),
            {
              timeout: 30000,
              intervals: [300],
            },
          )
          .toBe(true);
        await expect(onlyYouNow).toContainText(WORDS.onlyYou);
        // Design A (DG-585): the column order is the table's, so an editor may save it for everyone.
        await expect(
          onlyYouNow.getByRole("button", {
            name: WORDS.saveForEveryone,
            exact: true,
          }),
        ).toBeVisible();
        expect(columnsAsAuthored(await headYaml())).toBe(true);
      },
    );
    // W71: the keyboard moves it back: Shift+Right on the focused Paid header.
    // The header cell itself is the grid's focus stop (`data-grid-header`).
    await headerAt(page, "Paid").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await verify(
      `W71 ${who}: Shift+Right on the Paid header moves it after Status and keeps the focus on it`,
      async () => {
        await expect
          .poll(
            async () => adjacent(await headerOrder(page), "status", "paid"),
            {
              timeout: 30000,
              intervals: [300],
            },
          )
          .toBe(true);
        expect(
          await page.evaluate(
            () =>
              document.activeElement
                ?.closest("th")
                ?.getAttribute("data-column") ?? null,
          ),
        ).toBe("paid");
      },
    );
    // W72: on the narrow Paid column (it starts just wide enough for its name and the menu button) the resize grip lies
    // over nothing of the header: not its text, its sort mark or its menu button.
    await headerAt(page, "Paid").hover();
    await verify(
      `W72 ${who}: the narrow Paid header's resize grip is at most 8 px and covers none of its text, sort mark or menu button`,
      async () => {
        const seen = await headerAt(page, "Paid").evaluate((th) => {
          const grip = th.querySelector(
            '[data-slot="data-table-resize-handle"]',
          );
          if (!grip) return { grip: false };
          const at = grip.getBoundingClientRect();
          // What a person reads or presses: text, the sort mark (an icon), the menu button.
          const covered = [...th.querySelectorAll("*")]
            .filter(
              (el) =>
                el.tagName.toLowerCase() === "svg" ||
                el.matches('[data-slot="data-table-column-menu-trigger"]') ||
                [...el.childNodes].some(
                  (n) => n.nodeType === 3 && n.textContent.trim() !== "",
                ),
            )
            .filter((el) => !grip.contains(el) && el.getClientRects().length)
            .filter((el) => el.getBoundingClientRect().right > at.left + 0.5)
            .map((el) => el.getAttribute("data-slot") ?? el.tagName);
          return {
            grip: true,
            width: Math.round(at.width),
            covered,
            menu: Boolean(
              th.querySelector('[data-slot="data-table-column-menu-trigger"]'),
            ),
          };
        });
        expect(seen.grip).toBe(true);
        expect(seen.menu).toBe(true);
        expect(seen.width).toBeLessThanOrEqual(8);
        expect(seen.covered).toEqual([]);
      },
    );
    // W73: the Paid column's edge dragged to about 140 px stays after a reload; nothing is written.
    const paidWide = await headerAt(page, "Paid").boundingBox();
    const gripX = paidWide.x + paidWide.width - 3;
    await page.mouse.move(gripX, paidWide.y + paidWide.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      gripX + (140 - paidWide.width),
      paidWide.y + paidWide.height / 2,
      { steps: 8 },
    );
    await page.mouse.up();
    const sized = await widthOf(page, "Paid");
    check(
      `W73 ${who}: the Paid column's edge sizes it to about 140 px`,
      Math.abs(sized - 140) <= 4,
      `${sized} px`,
    );
    await open();
    await verify(
      `W73 ${who}: reloaded, Paid is still ${sized} px, this browser keeps it for this view, and the table text has no width`,
      async () => {
        await expect
          .poll(() => widthOf(page, "Paid"), { timeout: 30000 })
          .toBe(sized);
        expect(
          await page.evaluate(
            (key) => localStorage.getItem(key) ?? "",
            `atlas.table-view.${tableId}.all`,
          ),
        ).toContain('"widths"');
        expect(columnsAsAuthored(await headYaml())).toBe(true);
      },
    );
    // W74: Escape from a column menu keeps the place: the header has the focus, the cell stays
    // selected and the grid does not scroll.
    await scrollGrid("top");
    const firstStatus = page.locator(
      '[data-slot="table-grid"] tbody tr[data-index="0"] td[data-column="status"]',
    );
    await firstStatus.click();
    const scrolled = () =>
      page.evaluate(() => {
        const box = [
          ...(document
            .querySelector('[data-slot="table-grid"]')
            ?.querySelectorAll("*") ?? []),
        ].find(
          (el) =>
            /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
            el.scrollHeight > el.clientHeight + 4,
        );
        return box ? [box.scrollTop, box.scrollLeft] : null;
      });
    const scrollBefore = await scrolled();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(page.getByRole("menu")).toBeVisible({ timeout: 30000 });
    await page.keyboard.press("Escape");
    await verify(
      `W74 ${who}: Escape closes the Status column menu; the focus is on the Status header, the cell stays selected and the grid did not scroll`,
      async () => {
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect
          .poll(
            () =>
              page.evaluate(
                () =>
                  document.activeElement
                    ?.closest("th")
                    ?.getAttribute("data-column") ?? null,
              ),
            { timeout: 10000, intervals: [100] },
          )
          .toBe("status");
        await expect(firstStatus).toHaveAttribute("aria-selected", "true");
        expect(await scrolled()).toEqual(scrollBefore);
      },
    );
    // W75: the second person sees the authored order and widths, and sizes a column for
    // themselves only.
    await reader.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await reader.reload({ waitUntil: "domcontentloaded" });
    await expect(
      reader.locator('[data-slot="table-asset-view"][data-state="ready"]'),
    ).toBeVisible({ timeout: 60000 });
    await verify(
      `W75 ${readerWho}: Paid is drawn at its start (101 px) after Status, not as ${who} sized it`,
      async () => {
        await expect.poll(() => widthOf(reader, "Paid")).toBe(101);
        // The authored order is the table text's: Owner, Due and Hours stand between Status and
        // Paid there, so Paid is after Status, not beside it as the editor drew it.
        const drawn = await headerOrder(reader);
        const authored = (parseYaml(await headYaml()).columns ?? []).map(
          (c) => c.key,
        );
        expect(drawn).toEqual(authored.filter((key) => drawn.includes(key)));
        expect(drawn.indexOf("status")).toBeGreaterThan(-1);
        expect(drawn.indexOf("paid")).toBeGreaterThan(drawn.indexOf("status"));
      },
    );
    const readerPaid = await headerAt(reader, "Paid").boundingBox();
    const readerGrip = readerPaid.x + readerPaid.width - 3;
    await reader.mouse.move(readerGrip, readerPaid.y + readerPaid.height / 2);
    await reader.mouse.down();
    await reader.mouse.move(
      readerGrip + 60,
      readerPaid.y + readerPaid.height / 2,
      { steps: 8 },
    );
    await reader.mouse.up();
    const readerOnlyYou = reader.locator('[data-slot="table-only-you"]');
    await verify(
      `W75 ${readerWho}: the reader sizes Paid wider for themselves ("${WORDS.onlyYou}", no ${WORDS.saveForEveryone}); the table text and ${who}'s width are unchanged`,
      async () => {
        await expect.poll(() => widthOf(reader, "Paid")).toBeGreaterThan(130);
        await expect(readerOnlyYou).toContainText(WORDS.onlyYou);
        await expect(
          reader.getByRole("button", {
            name: WORDS.saveForEveryone,
            exact: true,
          }),
        ).toHaveCount(0);
        expect(columnsAsAuthored(await headYaml())).toBe(true);
        expect(await widthOf(page, "Paid")).toBe(sized);
      },
    );
    // Both looks back to the saved view for the steps after.
    await readerOnlyYou
      .getByRole("button", { name: WORDS.backToSaved })
      .click();
    await onlyYouNow.getByRole("button", { name: WORDS.backToSaved }).click();
    await expect(onlyYouNow).toHaveCount(0, { timeout: 30000 });

    // ----- W76: the editor saves the column order and a width for everyone (design A) -----
    const beforeArrange = await headYaml();
    const paidAt = await headerAt(page, "Paid").boundingBox();
    const statusAt = await headerAt(page, "Status").boundingBox();
    await page.mouse.move(paidAt.x + 16, paidAt.y + paidAt.height / 2);
    await page.mouse.down();
    await page.mouse.move(statusAt.x + 8, statusAt.y + statusAt.height / 2, {
      steps: 12,
    });
    await page.mouse.up();
    await expect
      .poll(async () => adjacent(await headerOrder(page), "paid", "status"), {
        timeout: 30000,
        intervals: [300],
      })
      .toBe(true);
    const paidMoved = await headerAt(page, "Paid").boundingBox();
    const edgeX = paidMoved.x + paidMoved.width - 3;
    await page.mouse.move(edgeX, paidMoved.y + paidMoved.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      edgeX + (150 - paidMoved.width),
      paidMoved.y + paidMoved.height / 2,
      { steps: 8 },
    );
    await page.mouse.up();
    await expect
      .poll(() => widthOf(page, "Paid"), { timeout: 30000 })
      .toBeGreaterThan(130);
    const arrangedWidth = await widthOf(page, "Paid");
    await onlyYouNow
      .getByRole("button", { name: WORDS.saveForEveryone, exact: true })
      .click();
    await verify(
      `W76 ${who}: Save for everyone with Paid moved before Status and sized to ${arrangedWidth} px: "${WORDS.onlyYou}" goes, and the saved head lists paid before status with width ${arrangedWidth}`,
      async () => {
        await expect(onlyYouNow).toHaveCount(0, { timeout: 30000 });
        const saved = await headColumns();
        const keys = keysOf(saved);
        expect(keys.indexOf("paid")).toBe(keys.indexOf("status") - 1);
        expect(saved.find((c) => c.key === "paid")?.width).toBe(arrangedWidth);
        expect(await widthOf(page, "Paid")).toBe(arrangedWidth);
      },
    );
    await reader.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await reader.reload({ waitUntil: "domcontentloaded" });
    await expect(
      reader.locator('[data-slot="table-asset-view"][data-state="ready"]'),
    ).toBeVisible({ timeout: 60000 });
    await verify(
      `W76 ${readerWho}: reloaded, the second person sees Paid before Status at ${arrangedWidth} px, with no "${WORDS.onlyYou}"`,
      async () => {
        await expect
          .poll(() => widthOf(reader, "Paid"), { timeout: 30000 })
          .toBe(arrangedWidth);
        expect(adjacent(await headerOrder(reader), "paid", "status")).toBe(
          true,
        );
        await expect(readerOnlyYou).toHaveCount(0);
      },
    );
    // Put the table back as authored for the steps after: one revision with the text before W76.
    const arrangedHead = await api(
      admin,
      "GET",
      `/api/v1/documents/${tableId}`,
    );
    const putBackColumns = await api(
      admin,
      "POST",
      `/api/v1/documents/${tableId}/revisions`,
      {
        expectedRevisionId: arrangedHead.body?.headRevisionId,
        yaml: beforeArrange,
        schemaVersion: "1",
        summary: "The columns back as authored.",
      },
      { "If-Match": arrangedHead.etag },
    );
    check(
      `W76 ${who}: the columns are put back as authored for the steps after`,
      putBackColumns.status === 201 && columnsAsAuthored(await headYaml()),
      `${putBackColumns.status} ${putBackColumns.body?.code ?? ""}`,
    );
    await open();

    // ----- W16: the reader -----
    await reader.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await reader.reload({ waitUntil: "domcontentloaded" });
    const readerView = reader.locator(
      '[data-slot="table-asset-view"][data-state="ready"]',
    );
    await verify(
      `W16 ${readerWho}: every tool and no way to edit`,
      async () => {
        await expect(readerView).toHaveAttribute("data-can-edit", "false", {
          timeout: 60000,
        });
        for (const name of TOOLS)
          await expect(
            reader
              .locator('[data-slot="table-toolbar"]')
              .getByRole("button", { name, exact: true }),
          ).toBeVisible();
        await expect(reader.locator('[data-slot="table-new-row"]')).toHaveCount(
          0,
        );
        await expect(
          reader.locator('[data-slot="table-grid"] [role="checkbox"]'),
        ).toHaveCount(0);
        await expect(
          reader.locator('[data-slot*="fill-handle"], [data-fill-handle]'),
        ).toHaveCount(0);
      },
    );
    const readerCell = reader.locator('td[data-column="hours"]').first();
    await readerCell.click();
    await reader.keyboard.press("Enter");
    await readerCell.dblclick();
    await verify(
      `W16 ${readerWho}: Enter and a double click open no editor`,
      () =>
        expect(
          reader.locator('[data-slot="table-grid"] tbody input'),
        ).toHaveCount(0),
    );
    // ----- W165: the reader has no tick column and no delete entry -----
    await verify(
      `W165 ${readerWho}: no tick column, and a cell's menu has no delete entry`,
      async () => {
        await expect(
          reader.locator('[data-slot="table-grid"] [role="checkbox"]'),
        ).toHaveCount(0);
        await reader
          .locator('td[data-column="status"]')
          .first()
          .click({ button: "right" });
        await expect(reader.getByRole("menuitem").first()).toBeVisible();
        await expect(
          reader.getByRole("menuitem", { name: /^Delete/ }),
        ).toHaveCount(0);
        await reader.keyboard.press("Escape");
      },
    );
    const before = await rawRows();
    const known = before[0];
    const refused = [
      ["POST", { rows: [{ cells: { name: "not allowed" } }] }],
      [
        "PATCH",
        {
          rows: [
            { rowId: known.id, version: known.version, cells: { hours: 1 } },
          ],
        },
      ],
      ["DELETE", { rows: [{ rowId: known.id, version: known.version }] }],
    ];
    for (const [method, body] of refused) {
      const answer = await api(reader, method, rowsPath, body);
      record(
        `W16 ${readerWho}: ${method} on the rows is refused 403 forbidden`,
        answer.status === 403 && answer.body?.code === "forbidden",
        `${answer.status} ${answer.body?.code ?? ""}`,
      );
    }
    check(
      `W16 ${readerWho}: the server's rows are unchanged by the refused writes`,
      JSON.stringify(await rawRows()) === JSON.stringify(before),
    );

    // ----- W29: the reader sees the mark and has no column menu -----
    const readerHours = reader
      .locator('[data-slot="table-grid"] thead th')
      .filter({ hasText: /^Hours/ });
    await readerHours.hover();
    await verify(
      `W29 ${readerWho}: the eye icon shows on Hours and there is no column menu`,
      async () => {
        await expect(
          readerHours.getByRole("img", { name: WORDS.onlyForUs, exact: true }),
        ).toBeVisible();
        await expect(
          reader.locator('[data-slot="data-table-column-menu-trigger"]'),
        ).toHaveCount(0);
      },
    );

    await verify(
      `W50 ${readerWho}: no column options button, no Edit column, Add column after or Delete, and no column card`,
      async () => {
        await expect(
          reader.getByRole("button", { name: /^Column options/ }),
        ).toHaveCount(0);
        for (const name of [
          WORDS.editColumn,
          WORDS.addColumnAfter,
          WORDS.deleteColumn,
        ])
          await expect(
            reader.getByRole("menuitem", { name, exact: true }),
          ).toHaveCount(0);
        await expect(
          reader.locator(
            '[data-slot="table-column-card"], [data-slot="table-column-ask"]',
          ),
        ).toHaveCount(0);
      },
    );

    // ----- W145: the reader filters by a person the table shows, with no search -----
    const readerAsks = [];
    const onReaderAsk = (request) => {
      if (request.url().includes("/people?")) readerAsks.push(request.url());
    };
    reader.on("request", onReaderAsk);
    const readerMenu = reader.locator('[data-slot="table-filter-menu"]');
    const readerField = readerMenu.locator(
      'input[data-slot="table-filter-person"]',
    );
    const readerFooter = reader.locator('[data-slot="table-row-count"]');
    const readerOwnedCount = (await readAll(reader, ownerIs)).length;
    const readerTotal = (await readAll(reader)).length;
    await reader
      .locator('[data-slot="table-toolbar"]')
      .getByRole("button", { name: WORDS.filter, exact: true })
      .click();
    await readerMenu.getByRole("button", { name: WORDS.addCondition }).click();
    await readerMenu.getByRole("combobox", { name: WORDS.columnLabel }).click();
    await reader.getByRole("option", { name: "Owner", exact: true }).click();
    await readerField.click();
    await readerField.fill(readerWho.slice(0, 2));
    const readerSelf = reader
      .locator('[data-slot="table-filter-person-option"]')
      .filter({ visible: true })
      .filter({ hasText: readerName });
    await verify(
      `W145 ${readerWho}: the person field lists ${readerWho} by name, with no address`,
      async () => {
        await expect(readerSelf.first()).toBeVisible({ timeout: 15000 });
        await expect(readerSelf.first()).not.toContainText("@");
      },
    );
    await readerSelf.first().click();
    await closeFilterMenu(reader, readerMenu);
    await verify(
      `W145 ${readerWho}: chip "Owner is ${readerName}", footer ${readerOwnedCount} rows`,
      async () => {
        await expect(
          reader.locator('[data-slot="table-chip"]').getByRole("button", {
            name: `Owner is ${readerName}`,
            exact: true,
          }),
        ).toBeVisible();
        await expect(readerFooter).toHaveText(countLabel(readerOwnedCount), {
          timeout: 30000,
        });
      },
    );
    check(
      `W145 ${readerWho}: the reader's page never asked the people search`,
      readerAsks.length === 0,
      readerAsks.join(" "),
    );
    reader.off("request", onReaderAsk);
    await reader
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await verify(`W145 ${readerWho}: Remove filter brings every row back`, () =>
      expect(readerFooter).toHaveText(countLabel(readerTotal), {
        timeout: 30000,
      }),
    );

    // ----- W146: the reader picks "Me"; the server resolves "@me" to the reader -----
    const readerMeCount = (
      await readAll(
        reader,
        filterQuery([{ key: "owner", op: "is", value: "@me" }]),
      )
    ).length;
    check(
      `W146 ${readerWho}: the raw "@me" count equals the count of ${readerWho}'s id (${readerOwnedCount})`,
      readerOwnedCount >= 1 && readerMeCount === readerOwnedCount,
      `${readerMeCount}`,
    );
    await reader
      .locator('[data-slot="table-toolbar"]')
      .getByRole("button", { name: WORDS.filter, exact: true })
      .click();
    await readerMenu.getByRole("button", { name: WORDS.addCondition }).click();
    await readerMenu.getByRole("combobox", { name: WORDS.columnLabel }).click();
    await reader.getByRole("option", { name: "Owner", exact: true }).click();
    await readerField.click();
    const readerMe = reader
      .locator('[data-slot="table-filter-person-option"]')
      .filter({ visible: true })
      .filter({ has: reader.locator(`span[title="${WORDS.me}"]`) });
    await verify(`W146 ${readerWho}: "Me" heads the person list`, () =>
      expect(readerMe.first()).toBeVisible({ timeout: 15000 }),
    );
    await readerMe.first().click();
    await verify(`W146 ${readerWho}: the field shows "Me" after the pick`, () =>
      expect(readerField).toHaveValue(WORDS.me),
    );
    await closeFilterMenu(reader, readerMenu);
    await verify(
      `W146 ${readerWho}: chip "Owner is me", footer ${readerOwnedCount} rows`,
      async () => {
        await expect(
          reader.locator('[data-slot="table-chip"]').getByRole("button", {
            name: "Owner is me",
            exact: true,
          }),
        ).toBeVisible();
        await expect(readerFooter).toHaveText(countLabel(readerOwnedCount), {
          timeout: 30000,
        });
      },
    );
    await reader
      .locator('[data-slot="table-chip"]')
      .getByRole("button", { name: WORDS.removeFilter })
      .click();
    await verify(`W146 ${readerWho}: Remove filter brings every row back`, () =>
      expect(readerFooter).toHaveText(countLabel(readerTotal), {
        timeout: 30000,
      }),
    );

    // ----- W20: the reader opens a row and its changes, with no restore offer -----
    const readerPanel = reader.locator('[data-slot="table-row-panel"]');
    await reader
      .locator('[data-slot="table-grid"] tbody tr')
      .filter({
        has: reader.locator('td[data-column="name"]', { hasText: /^walk-7$/ }),
      })
      .locator('td[data-column="hours"]')
      .click();
    await reader.keyboard.press("Space");
    await verify(
      `W20 ${readerWho}: Space opens walk-7 with its changes and no restore offer`,
      async () => {
        await expect(
          readerPanel.locator('[data-slot="table-row-title"]'),
        ).toHaveText("walk-7");
        await expect(
          readerPanel.locator('[data-slot="table-row-change"]').first(),
        ).toBeVisible();
        await expect(
          reader.locator('[data-slot^="table-restore"]'),
        ).toHaveCount(0);
      },
    );
    await verify(
      `W80 ${readerWho}: the reader's opened row shows the values with no field`,
      async () => {
        await expect(
          readerPanel.locator('[data-slot="table-row-values"] dd').first(),
        ).toBeVisible();
        await expect(
          readerPanel.locator('[data-slot="table-row-field"]'),
        ).toHaveCount(0);
      },
    );
    const readerRestore = await api(
      reader,
      "POST",
      `/api/v1/tables/${tableId}/restore`,
      { scope: "row", rowId: known.id, seq: 1, dryRun: true },
    );
    record(
      `W20 ${readerWho}: a restore is refused 403 forbidden`,
      readerRestore.status === 403 && readerRestore.body?.code === "forbidden",
      `${readerRestore.status} ${readerRestore.body?.code ?? ""}`,
    );

    // ----- W23 and W24: on a phone the rows are a list, and one tap opens a row -----
    const wide = reader.viewportSize();
    await reader.setViewportSize({ width: 390, height: 844 });
    try {
      await reader.reload({ waitUntil: "domcontentloaded" });
      const rowList = reader.locator('[data-slot="table-row-list"]');
      const listRow = (name) =>
        rowList.locator("button[data-row-id]").filter({
          has: reader.locator('[data-slot="table-row-list-title"]', {
            hasText: new RegExp(`^${name}$`),
          }),
        });
      await verify(
        `W23 ${readerWho}: at phone width the rows are a list and the grid is gone`,
        async () => {
          await expect(rowList).toHaveAttribute("data-state", "ready", {
            timeout: 60000,
          });
          await expect(reader.locator('[data-slot="table-grid"]')).toHaveCount(
            0,
          );
          await expect(listRow("walk-7")).toHaveCount(1);
        },
      );
      const walk7 = await rawByName("walk-7");
      const status7 = walk7?.cells.status ?? "";
      await verify(
        `W23 ${readerWho}: walk-7 shows its name and the Status the server holds (${status7 || "none"})`,
        async () => {
          const values = listRow("walk-7").locator('[data-column="status"]');
          if (status7) await expect(values).toContainText(status7);
          else await expect(values).toHaveCount(0);
        },
      );
      const heights = await rowList
        .locator("button[data-row-id]")
        .evaluateAll((buttons) =>
          buttons
            .slice(0, 20)
            .map((b) => Math.round(b.getBoundingClientRect().height)),
        );
      check(
        `W23 ${readerWho}: every row in the list is at least 44 px high`,
        heights.length > 0 && heights.every((px) => px >= 44),
        heights.join(", "),
      );
      await shot(reader, "table-phone-list");
      // ----- W97: the phone list in every theme -----
      await themeChecks(
        reader,
        "W97",
        readerWho,
        "the phone list",
        "phone-list",
        {
          scope: '[data-slot="table-asset-view"]',
          headers: '[data-slot="table-row-list-title"]',
          apart: [
            '[data-slot="table-toolbar"]',
            '[data-slot="table-row-list"]',
            '[data-slot="table-footer"]',
          ],
        },
      );

      const phonePanel = reader.locator('[data-slot="table-row-panel"]');
      await listRow("walk-7").click();
      await verify(
        `W24 ${readerWho}: one tap opens walk-7 full width`,
        async () => {
          await expect(
            phonePanel.locator('[data-slot="table-row-title"]'),
          ).toHaveText("walk-7");
          // Edge to edge once it has slid in: the library's own 384 px limit left a strip of the
          // list beside it.
          await expect
            .poll(async () => {
              const box = await phonePanel.boundingBox();
              return box && [Math.round(box.x), Math.round(box.width)];
            })
            .toEqual([0, reader.viewportSize().width]);
        },
      );
      const targets = await phonePanel.evaluate((panel) =>
        [
          '[data-slot="sheet-close"]',
          '[data-slot="table-row-previous"]',
          '[data-slot="table-row-next"]',
        ].map((selector) => {
          const r = panel.querySelector(selector)?.getBoundingClientRect() ?? {
            width: 0,
            height: 0,
          };
          return [selector, Math.round(r.width), Math.round(r.height)];
        }),
      );
      check(
        `W24 ${readerWho}: Close, Previous row and Next row are 44 px targets`,
        targets.every(([, w, hgt]) => w >= 44 && hgt >= 44),
        JSON.stringify(targets),
      );
      await shot(reader, "table-phone-row");
      // ----- W98: the opened row on a phone in every theme -----
      await themeChecks(
        reader,
        "W98",
        readerWho,
        "the opened row on a phone",
        "phone-row",
        {
          scope: '[data-slot="table-row-panel"]',
          headers:
            '[data-slot="table-row-title"], [data-slot="table-row-values"] dt',
          apart: [
            '[data-slot="sheet-close"]',
            '[data-slot="table-row-previous"]',
            '[data-slot="table-row-next"]',
            '[data-slot="table-row-values"]',
          ],
        },
      );
      await phonePanel
        .getByRole("button", { name: WORDS.close, exact: true })
        .click();
      await verify(
        `W24 ${readerWho}: Close gives the focus back to walk-7 in the list`,
        async () => {
          await expect(phonePanel).toHaveCount(0);
          await expect(listRow("walk-7")).toBeFocused();
        },
      );
    } finally {
      if (wide) await reader.setViewportSize(wide);
    }

    // ----- W31–W33: a deleted row comes back from the Restore table window's Deleted rows -----
    //  W31 a row deleted by API is listed first under Deleted rows, with who deleted it; light
    //      and dark, each with a screenshot
    //  W32 its Restore lists the row coming back (the server's own dry run) and writes nothing
    //  W33 Restore brings it back: the server holds it, the grid draws it, the list no longer has it
    const thirteen = await rawByName("walk-13");
    const deletedAnswer = await api(admin, "DELETE", rowsPath, {
      rows: [{ rowId: thirteen.id, version: thirteen.version }],
    });
    check(
      `W31 ${who}: walk-13 is deleted by API`,
      deletedAnswer.status === 200 && !(await rawByName("walk-13")),
      `${deletedAnswer.status} ${deletedAnswer.body?.code ?? ""}`,
    );
    const deletedTab = restoreWindow.getByRole("tab", {
      name: "Deleted rows",
      exact: true,
    });
    const deletedItems = restoreWindow.locator(
      '[data-slot="table-deleted-row"]',
    );
    const openDeletedRows = async () => {
      await cell("walk-2", "hours").click();
      await page.keyboard.press("Space");
      await expect(rowTitle).toHaveText("walk-2");
      await rowPanel
        .getByRole("button", { name: WORDS.restoreTable, exact: true })
        .click();
      await deletedTab.click();
    };
    for (const [theme, label] of [
      [LIGHT, "light"],
      [DARK, "dark"],
    ]) {
      await page.evaluate(
        ([keys, value]) =>
          keys.forEach((key) => localStorage.setItem(key, value)),
        [THEME_KEYS, theme],
      );
      await open();
      await openDeletedRows();
      await verify(
        `W31 ${who} (${label}): Deleted rows lists walk-13 first, with who deleted it`,
        async () => {
          await expect(deletedItems.first()).toHaveAttribute(
            "data-row",
            thirteen.id,
            { timeout: 30000 },
          );
          await expect(deletedItems.first()).toContainText("walk-13");
          await expect(deletedItems.first()).toContainText(who);
          await expect(
            restoreWindow.locator('[data-slot="table-restore-moment"]'),
          ).toHaveCount(0);
        },
      );
      await shot(page, `table-editor-deleted-rows-${label}`);
      if (theme === LIGHT) {
        await restoreWindow
          .getByRole("button", { name: WORDS.cancel, exact: true })
          .click();
        await expect(restoreWindow).toBeHidden();
        await rowPanel
          .getByRole("button", { name: WORDS.close, exact: true })
          .click();
        await expect(rowPanel).toBeHidden();
      }
    }
    await deletedItems
      .first()
      .getByRole("button", { name: "Restore “walk-13”", exact: true })
      .click();
    const comesBack = restoreWindow.locator(
      '[data-slot="table-restore-list"] li',
    );
    await verify(
      `W32 ${who}: Restore lists walk-13 coming back before writing`,
      async () => {
        await expect(comesBack).toHaveCount(1, { timeout: 30000 });
        await expect(comesBack.first()).toHaveAttribute("data-action", "add");
        await expect(comesBack.first()).toHaveAttribute(
          "data-row",
          thirteen.id,
        );
        await expect(comesBack.first()).toContainText(
          /walk-13[\s\S]*Comes back/,
        );
      },
    );
    const deletedList = await api(admin, "GET", `${rowsPath}/deleted?limit=20`);
    const deletedSeq = deletedList.body?.rows?.find(
      (r) => r.rowId === thirteen.id,
    )?.seq;
    const deletedDry = await api(
      admin,
      "POST",
      `/api/v1/tables/${tableId}/restore`,
      {
        scope: "row",
        rowId: thirteen.id,
        seq: (deletedSeq ?? 0) - 1,
        dryRun: true,
      },
    );
    check(
      `W32 ${who}: the list on screen is the server's dry run for the delete (one row, added back)`,
      deletedList.status === 200 &&
        typeof deletedSeq === "number" &&
        deletedDry.status === 200 &&
        deletedDry.body.rows.length === 1 &&
        deletedDry.body.rows[0]?.action === "add" &&
        deletedDry.body.rows[0]?.rowId === thirteen.id,
      `deleted ${deletedList.status} seq ${deletedSeq}; dry ${deletedDry.status} ${deletedDry.body?.code ?? ""} rows ${deletedDry.body?.rows?.length} first ${deletedDry.body?.rows?.[0]?.action}`,
    );
    await shot(page, "table-editor-deleted-row-restore");
    check(
      `W32 ${who}: the list wrote nothing (walk-13 still deleted)`,
      !(await rawByName("walk-13")),
    );
    await restoreWindow
      .getByRole("button", { name: WORDS.restore, exact: true })
      .click();
    await expectRaw(
      `W33 ${who}: Restore brings walk-13 back on the server`,
      async () => (await rawByName("walk-13"))?.cells ?? null,
      thirteen.cells,
    );
    await verify(
      `W33 ${who}: the window closes and the grid draws walk-13`,
      async () => {
        await expect(restoreWindow).toBeHidden();
        await scrollGrid("top");
        await expect(cell("walk-13", "hours")).toHaveText(
          String(thirteen.cells.hours),
        );
      },
    );
    await rowPanel
      .getByRole("button", { name: WORDS.close, exact: true })
      .click();
    await expect(rowPanel).toBeHidden();
    await openDeletedRows();
    await verify(
      `W33 ${who}: Deleted rows no longer lists walk-13`,
      async () => {
        // Read first: an unread list would hold no walk-13 either.
        await expect(
          restoreWindow.getByRole("status").filter({ hasText: "Loading" }),
        ).toHaveCount(0, { timeout: 30000 });
        await expect(
          restoreWindow.locator(
            `[data-slot="table-deleted-row"][data-row="${thirteen.id}"]`,
          ),
        ).toHaveCount(0);
      },
    );
    await restoreWindow
      .getByRole("button", { name: WORDS.cancel, exact: true })
      .click();

    // ----- W130 to W139: rows moved in a small, plain list (DG-585, row move) -----
    // The grip shows only on a list of at most 80 rows, every one loaded, never sorted or grouped
    // (owner rule), so these steps use a table of their own with four rows, made here and moved to
    // Trash at the end. Nothing before or after depends on it.
    const orderTitle = `Walk order ${stamp}`;
    const orderMade = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body?.id,
      title: orderTitle,
      kind: "table",
      yaml: ORDER_TEXT(orderTitle),
      schemaVersion: "1",
      dependencySelections: [],
    });
    const orderId = orderMade.body?.id;
    try {
      const orderPath = `/api/v1/tables/${orderId}/rows`;
      const orderAdded = await api(admin, "POST", orderPath, {
        rows: ORDER_NAMES.map((name, i) => ({
          cells: { name, status: OPTIONS[i % OPTIONS.length] },
        })),
      });
      const orderAccess = await api(
        admin,
        "GET",
        `/api/v1/documents/${orderId}/access`,
      );
      const orderShared = await api(
        admin,
        "PUT",
        `/api/v1/documents/${orderId}/access`,
        {
          grants: [
            ...(orderAccess.body?.items ?? []).map((row) => ({
              principal: {
                type: row.principal.type,
                tenantId: row.principal.tenantId,
                objectId: row.principal.objectId,
              },
              role: row.role,
            })),
            { principal: second, role: "reader" },
          ],
        },
        { "If-Match": orderAccess.etag },
      );
      check(
        `Setup: ${who} saves "${orderTitle}" with ${ORDER_NAMES.length} rows and gives ${readerWho} read access`,
        orderMade.status === 201 &&
          orderAdded.status === 201 &&
          orderShared.status === 200,
        `${orderMade.status} ${orderAdded.status} ${orderShared.status}`,
      );
      /** The names in the table's own order, as the server holds it (no sort asked). */
      const rawOrder = async () => {
        const answer = await api(admin, "GET", `${orderPath}?limit=200`);
        return (answer.body?.rows ?? []).map((r) => r.cells.name);
      };
      /** The names in the order the grid draws them. */
      const shownOrder = (at) =>
        at.evaluate(() =>
          [
            ...document.querySelectorAll(
              '[data-slot="table-grid"] tbody td[data-column="name"]',
            ),
          ].map((td) => td.textContent.trim()),
        );
      const expectOrder = (name, expected) =>
        verify(name, () =>
          expect
            .poll(rawOrder, { timeout: 30000, intervals: [300] })
            .toEqual(expected),
        );
      const openOrder = async (at) => {
        await at.goto(`${origin}/#m/doc/${orderId}`, {
          waitUntil: "domcontentloaded",
        });
        await at.reload({ waitUntil: "domcontentloaded" });
        await expect(
          at.locator('[data-slot="table-asset-view"][data-state="ready"]'),
        ).toBeVisible({ timeout: 60000 });
        await expect(
          at.locator('[data-slot="table-grid"] tbody td[data-column="name"]'),
        ).toHaveCount(ORDER_NAMES.length, { timeout: 30000 });
      };
      const grips = (at) =>
        at.locator('[data-slot="data-table-row-drag-handle"]');
      const gripOf = (name) =>
        page.getByRole("button", { name: WORDS.moveRow(name), exact: true });
      const orderCell = (name) =>
        page.locator('[data-slot="table-grid"] tbody td[data-column="name"]', {
          hasText: new RegExp(`^${name}$`),
        });
      const orderOnlyYou = page.locator('[data-slot="table-only-you"]');
      const backToSavedView = async () => {
        await orderOnlyYou
          .getByRole("button", { name: WORDS.backToSaved })
          .click();
        await expect(orderOnlyYou).toHaveCount(0, { timeout: 30000 });
      };
      const [n1, n2, n3, n4] = ORDER_NAMES;

      await openOrder(page);
      // W130: the grip on every row of a plain list of four, named by the row.
      await verify(
        `W130 ${who}: each of the ${ORDER_NAMES.length} rows has a grip named "${WORDS.moveRow(n1)}" and so on`,
        async () => {
          await expect(grips(page)).toHaveCount(ORDER_NAMES.length);
          for (const name of ORDER_NAMES)
            await expect(gripOf(name)).toBeVisible();
        },
      );

      // W131, W132: Alt+Shift+Down on a cell moves its row one place, for everyone (raw order).
      await orderCell(n1).click();
      await page.keyboard.press("Alt+Shift+ArrowDown");
      await expectOrder(
        `W131 ${who}: Alt+Shift+Down on ${n1} moves it below ${n2}; the server's order reads it back`,
        [n2, n1, n3, n4],
      );
      await verify(
        `W132 ${who}: the move is said ("${WORDS.rowMoved(n1, 2, 4)}"), the grid draws the new order and the focus stays on ${n1}'s cell`,
        async () => {
          await expect(
            page.locator('[data-slot="table-row-moved"]'),
          ).toHaveText(WORDS.rowMoved(n1, 2, 4));
          await expect.poll(() => shownOrder(page)).toEqual([n2, n1, n3, n4]);
          expect(
            await page.evaluate(() =>
              document.activeElement?.closest("td")?.textContent.trim(),
            ),
          ).toBe(n1);
        },
      );

      // W133: a drag of n4's grip to the top.
      const fromBox = await gripOf(n4).boundingBox();
      const toBox = await gripOf(n2).boundingBox();
      await page.mouse.move(
        fromBox.x + fromBox.width / 2,
        fromBox.y + fromBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        toBox.x + toBox.width / 2,
        toBox.y + toBox.height / 2 - 4,
        { steps: 16 },
      );
      await page.mouse.up();
      await expectOrder(
        `W133 ${who}: a drag of ${n4}'s grip to the top puts it first; the server's order reads it back`,
        [n4, n2, n1, n3],
      );

      // W134: one undo puts the dragged row back; a second, the row moved by the keys.
      await page.keyboard.press("ControlOrMeta+z");
      await expectOrder(
        `W134 ${who}: Ctrl/Cmd+Z puts ${n4} back after ${n3}, on the server too`,
        [n2, n1, n3, n4],
      );
      await page.keyboard.press("ControlOrMeta+z");
      await expectOrder(
        `W134 ${who}: a second Ctrl/Cmd+Z puts ${n1} back first`,
        [n1, n2, n3, n4],
      );
      // Moved again, for the reload and the row's history.
      await orderCell(n3).click();
      await page.keyboard.press("Alt+Shift+ArrowUp");
      await expectOrder(`W135 ${who}: Alt+Shift+Up moves ${n3} above ${n2}`, [
        n1,
        n3,
        n2,
        n4,
      ]);

      // W135: a reload draws the order the server holds.
      await openOrder(page);
      await verify(
        `W135 ${who}: after a reload the grid draws ${n3} above ${n2}, as the server holds it`,
        () => expect.poll(() => shownOrder(page)).toEqual([n1, n3, n2, n4]),
      );

      // W136: sorted, no grip; the person's look goes back to the saved view after.
      await openOptions("sort");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Name/ })
        .click();
      await page.keyboard.press("Escape");
      await verify(
        `W136 ${who}: sorted by Name, no row has a grip`,
        async () => {
          await expect(
            page
              .locator('[data-slot="table-grid"] thead th')
              .filter({ hasText: /^Name/ }),
          ).toHaveAttribute("aria-sort", "ascending", { timeout: 30000 });
          await expect(grips(page)).toHaveCount(0);
        },
      );
      await backToSavedView();
      await expect(grips(page)).toHaveCount(ORDER_NAMES.length);

      // W137: grouped, no grip.
      await openOptions("group");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Status" })
        .click();
      await page.keyboard.press("Escape");
      await verify(
        `W137 ${who}: grouped by Status, no row has a grip`,
        async () => {
          await expect(
            page.locator('[data-slot="data-table-group-label"]').first(),
          ).toBeVisible({ timeout: 30000 });
          await expect(grips(page)).toHaveCount(0);
        },
      );
      await backToSavedView();
      await expect(grips(page)).toHaveCount(ORDER_NAMES.length);

      // W138: the reader sees the same order and no grip.
      await openOrder(reader);
      await verify(
        `W138 ${readerWho}: the reader sees the moved order and no grip, and Alt+Shift+Down moves nothing`,
        async () => {
          await expect(
            reader.locator(
              '[data-slot="table-asset-view"][data-state="ready"]',
            ),
          ).toHaveAttribute("data-can-edit", "false");
          await expect.poll(() => shownOrder(reader)).toEqual([n1, n3, n2, n4]);
          await expect(grips(reader)).toHaveCount(0);
          await reader
            .locator('[data-slot="table-grid"] tbody td[data-column="name"]', {
              hasText: new RegExp(`^${n1}$`),
            })
            .click();
          await reader.keyboard.press("Alt+Shift+ArrowDown");
          await reader.waitForTimeout(500);
          expect(await rawOrder()).toEqual([n1, n3, n2, n4]);
        },
      );

      // W139: the moved row's own changes say it moved, never the raw position.
      await orderCell(n3).click();
      await page.keyboard.press(" ");
      await verify(
        `W139 ${who}: ${n3}'s changes read "${WORDS.rowMovedChange}"`,
        async () => {
          const entries = page.locator("[data-slot='table-row-change']");
          await expect(entries.first()).toContainText(WORDS.rowMovedChange, {
            timeout: 30000,
          });
          await expect(
            page.locator("[data-slot='table-row-panel']"),
          ).not.toContainText("@position");
        },
      );
      await page.keyboard.press("Escape");
    } finally {
      if (orderId) {
        const current = await api(admin, "GET", `/api/v1/documents/${orderId}`);
        const removed = await api(
          admin,
          "DELETE",
          `/api/v1/documents/${orderId}`,
          undefined,
          { "If-Match": current.etag },
        );
        record(
          `Cleanup: ${who} moves "${orderTitle}" to Trash (204)`,
          removed.status === 204,
          `${removed.status}`,
        );
      }
    }
  } finally {
    await page.evaluate(
      ([keys, values]) =>
        keys.forEach((key, at) =>
          values[at] === null
            ? localStorage.removeItem(key)
            : localStorage.setItem(key, values[at]),
        ),
      [THEME_KEYS, keptTheme],
    );
    if (tableId) {
      const current = await api(admin, "GET", `/api/v1/documents/${tableId}`);
      const removed = await api(
        admin,
        "DELETE",
        `/api/v1/documents/${tableId}`,
        undefined,
        {
          "If-Match": current.etag,
        },
      );
      record(
        `Cleanup: ${who} moves "${title}" to Trash (204)`,
        removed.status === 204,
        `${removed.status}`,
      );
    }
  }
}
