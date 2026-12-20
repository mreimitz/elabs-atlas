/**
 * Settings → About Atlas: the release notes (owner decision of 2026-10-14), newest first, in
 * plain language for the people who use Atlas. The history starts at the hosted go-live
 * (2026-10-11).
 *
 * `/release` drafts the entry for what it is about to publish, before the images are built, so
 * the entry inside those images has no `version` yet; once the release has its name, `/release`
 * records it here and that edit ships with the next release (`.claude/commands/release.md`). React-free, so the
 * order, shape and wording rules are unit-tested on their own (settings-ui.test.mjs).
 */

import { packText } from "../themes/base-theme-data.mjs";

export type ReleaseChangeType = "new" | "improved" | "fixed";

export interface ReleaseChange {
  type: ReleaseChangeType;
  text: string;
}

/**
 * One piece of user feedback this release fixed (DG-309). `feedbackId` is the submission's
 * Atlas id (in its GitHub issue as `<!-- atlas-feedback:<id> -->`); the first start of the
 * release marks it fixed and tells its sender. `issue` is the GitHub issue number, kept for
 * the record only. The About tab shows the title alone.
 */
export interface FixedFeedback {
  feedbackId: string;
  issue?: number;
  kind: "bug" | "feature";
  title: string;
}

export interface ReleaseNote {
  /** The release day, `YYYY-MM-DD` (UTC). */
  date: string;
  /** The release name (`ATLAS_RELEASE_VERSION`), once the release is published. */
  version?: string;
  title: string;
  summary?: string;
  /** A change everyone should know about, shown as a callout above the list. */
  important?: { title: string; detail: string };
  changes: ReleaseChange[];
  /** DG-309: the feedback this release fixed, proposed by `/release`; at most 1000. */
  fixedFeedback?: FixedFeedback[];
}

/**
 * The release history in the core's words. A pack adds whole entries of its own and words some
 * texts itself (`product.releaseNotes`: `entries`, and `texts` by release version and field;
 * docs/organization-pack.md, Wording): `RELEASE_NOTES` is this list with the pack's entries
 * merged in (`withPackReleaseEntries`) and those texts in place.
 */
const BASE_RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    date: "2026-12-20",
    title: "A quieter sign-in page",
    changes: [
      {
        type: "improved",
        text: "Where Google or a passkey is the normal way to sign in, the owner’s email and password sign-in now stays folded away behind a small Owner sign-in link below those buttons. Choosing the link opens the form and puts the cursor in the email field. After a wrong password the form stays open with its message.",
      },
    ],
  },
  {
    date: "2026-12-08",
    version: "1.261208.154055",
    title: "Whiteboards and charts",
    changes: [
      {
        type: "new",
        text: "How to build opens on a new account’s first workspace visit. Browse finished Atlas examples and copy the prompts into a connected AI agent. Open the guide any time from the sidebar above Reviews & Trash.",
      },
      {
        type: "new",
        text: "The Create window is new: choose what to make and how to start, and see a live picture of the result in its design before you create it.",
      },
      {
        type: "new",
        text: "Create a whiteboard, blank or from a starter, and edit it in the browser: sticky notes, text, shapes, connectors and named frames, with undo and redo. Changes save by themselves. On a phone, whiteboards are read-only.",
      },
      {
        type: "new",
        text: "Put charts, diagrams, documents, stories, single scenes and images on a whiteboard. Drag them from the Explorer, choose Add Atlas asset, or paste Atlas links and image files. Each tile shows the latest or the approved version. Readers without access see a placeholder without a name.",
      },
      {
        type: "new",
        text: "Arrange a whiteboard exactly: objects snap to the grid, to each other and to guides, sizes and positions can be typed, and a selection can be tidied with a preview. Lines are clean or sketched, and solid, dashed or dotted.",
      },
      {
        type: "new",
        text: "Draw on a whiteboard with a fine pen, marker or highlighter, and erase whole strokes. Turn on Smart assist and rest at the end of a stroke to make it a clean line, arrow or shape; one undo brings your stroke back. A whiteboard takes up to 300 strokes.",
      },
      {
        type: "new",
        text: "Create a chart from a starter, pasted data, or a CSV or Excel file, then edit it on its own page. Set what each column is used for and calculate new columns. A chart can combine several drawings, key figures and text, and the editor lists what is still missing.",
      },
      {
        type: "new",
        text: "Edit a chart on the chart itself: click a series, an axis or the headline to change it. Add reference lines, ranges and notes, drag them into place, and set the period shown with the bar under the chart. Notes are for line charts.",
      },
      {
        type: "new",
        text: "Tell a chart step by step: each step chooses the series, the period, the focus and the notes. Readers click through the steps on the chart’s page and in documents, and a story can have a chart as a scene.",
      },
      {
        type: "new",
        text: "Place a saved chart in a document, on a story slide or on a whiteboard, or make a chart that belongs to one of them. Such a chart is read, published and trashed together with its parent, and can move to the library later.",
      },
      {
        type: "new",
        text: "Export a chart as PNG, SVG, PDF, CSV data or one interactive page that works offline. Readers can also see a chart’s numbers as a table.",
      },
      {
        type: "new",
        text: "AI assistants connected to Atlas can create, edit and manage whiteboards and charts, draw on a whiteboard, mark a chart, and place charts in documents, stories and whiteboards. Allow the new Whiteboards and Charts groups on a personal API key to use them.",
      },
      {
        type: "new",
        text: "Design owners of a section can edit its themes, story designs and document designs through a connected AI assistant. A person approves the proposal in Atlas; an assistant can no longer approve it.",
      },
      {
        type: "new",
        text: "Basic document designs can also set the weight and colour of contents rows, draw a light aside with a border, print a fixed line on the cover, and place the cover title.",
      },
      {
        type: "improved",
        text: "Reviews and Trash are one page with two tabs, opened from one entry in the sidebar.",
      },
      {
        type: "improved",
        text: "Existing charts look slightly different: series names in a description take the colour of their series, and line charts now draw grid and axis title settings they ignored before.",
      },
      {
        type: "improved",
        text: "In a document's Web view, every figure, table, diagram and column section now lines up with the text, and body text is a little smaller. Diagrams appear without a grey card; open one to see it large.",
      },
      {
        type: "fixed",
        text: "A story’s PDF now draws the charts and diagrams placed on its slides. Before, it showed only their captions.",
      },
      {
        type: "fixed",
        text: "Stacked area charts in documents now match their value axis, and area charts set to percent show shares. Existing documents are corrected without an edit.",
      },
      {
        type: "fixed",
        text: "Stacked bar charts show their full height instead of being cut off at the top.",
      },
      {
        type: "fixed",
        text: "Pictures attached to a document now appear in bands, cover pictures, quotes and image blocks for every reader.",
      },
      {
        type: "fixed",
        text: "A design that has been released many times can be proposed and approved again, up to 32 releases in a row.",
      },
    ],
  },
  {
    date: "2026-12-06",
    version: "1.261206.75929",
    title: "A calmer document reader and finer print control",
    changes: [
      {
        type: "improved",
        text: "The Web view of a document centres its text at a comfortable reading width, while wide figures and tables still use the extra room.",
      },
      {
        type: "improved",
        text: "Contents and Comments share one panel on the right in the Web view and in Pages. In a narrow window the panel opens over the document instead of squeezing the text.",
      },
      {
        type: "new",
        text: "A footer under the document shows how far through it you have read.",
      },
      {
        type: "new",
        text: "Basic document designs can set the size and spacing of lists, headings, leads, sidebars and the table of contents in print, and choose list marker shapes and colours.",
      },
      {
        type: "new",
        text: "Place a table of contents anywhere in a document. Pages and PDF fill in its entries and page numbers.",
      },
      {
        type: "fixed",
        text: "Library folders open faster in large libraries.",
      },
    ],
  },
  {
    date: "2026-12-04",
    version: "1.261204.85322",
    title: "Faithful document and story designs",
    changes: [
      {
        type: "new",
        text: "Create a separate document design without replacing an existing design. The new Basic A4 layout supports documents that start directly with their content.",
      },
      {
        type: "improved",
        text: "Document designs can set page margins, typography and artwork for specific pages, and use the colours, fonts and artwork of their selected theme.",
      },
      {
        type: "fixed",
        text: "Stories and their PDF exports now draw artwork from the story design's selected theme, including uploaded pictures.",
      },
      {
        type: "improved",
        text: "Story designs can set their PDF page size and choose whether exports include scene bookmarks.",
      },
      {
        type: "new",
        text: "Inter v3 (3.19) is available as an additional font for matching existing brand templates. Existing designs keep their current font.",
      },
    ],
  },
  {
    date: "2026-11-07",
    version: "1.261107.185743",
    title: "Public loads again",
    changes: [
      {
        type: "fixed",
        text: "The Public section loads again right away, and Atlas is as fast as before. Since the last release, a one-time background job ran while Public was loading and slowed down everything else.",
      },
    ],
  },
  {
    date: "2026-11-07",
    version: "1.261107.173410",
    title: "Tags, link previews and a new Publish to Public",
    important: {
      title: "What you publish to Public stays yours",
      detail:
        "When an owner approves your request, you now own the Public copy, not the person who approved it. Copies approved earlier have been handed back to the people who asked for them.",
    },
    changes: [
      {
        type: "new",
        text: "Give any folder, document, diagram, image, product or project tags. Atlas suggests tags already in use, shows them in the details panel and on Explorer cards, and you can filter the Explorer and search by tag.",
      },
      {
        type: "new",
        text: "Links to Atlas pages show a preview inside the page, and links to Atlas's earlier address open in Atlas.",
      },
      {
        type: "new",
        text: "Publishing to Public goes step by step: choose where in a searchable folder tree, choose who can see a folder (everyone, or only people you pick), then review.",
      },
      {
        type: "improved",
        text: "Links to sites that refuse a preview show a card with the site's title, summary and picture, and a button to open it in a new tab.",
      },
      {
        type: "improved",
        text: "Before a folder goes to Public, Atlas shows it as a tree and marks each file new, updated or unchanged. A file that cannot go says why and opens with one click, and you can publish the rest without it.",
      },
      {
        type: "improved",
        text: "Picking a reference shows the same folders as the side bar, and a product can be what a diagram element stands for.",
      },
      {
        type: "improved",
        text: "A shared folder in the side bar fits on one line again, with its owner's picture at the end; point at the picture to see who shared it.",
      },
      {
        type: "fixed",
        text: "Saving a product and its documentation in Public publishes both, so project icons show on the Projects board again.",
      },
      {
        type: "fixed",
        text: "A hidden Public folder's Access dialog keeps the readers you add.",
      },
    ],
    fixedFeedback: [
      {
        feedbackId: "9b634e75-2113-4ef1-8c3e-690da57009b1",
        issue: 26,
        kind: "bug",
        title: "Shared folders in the side bar took two lines each",
      },
    ],
  },
  {
    date: "2026-11-06",
    version: "1.261106.82040",
    title:
      "Public without a publish step, a Trash for folders and your feedback fixed",
    important: {
      title: "Saving in Public now publishes",
      detail:
        "Public has no separate publish step any more. When an owner saves in Public, everyone sees the change. Anyone else works on a copy in Personal and suggests it back; an owner approves it.",
    },
    changes: [
      {
        type: "new",
        text: "Deleting a folder moves it to the Trash with everything in it. Restoring it brings all of it back where it was.",
      },
      {
        type: "new",
        text: "AI assistants can upload pictures and read and fill in product facts and the catalog.",
      },
      {
        type: "improved",
        text: "Documents in Edit show their title, subtitle and description lines, and you can change them there.",
      },
      {
        type: "improved",
        text: "The figure dialog shows a live preview, and alignment buttons appear only when a figure is narrower than the text.",
      },
      {
        type: "improved",
        text: "The Web view keeps a readable width on a wide screen.",
      },
      {
        type: "improved",
        text: "Collapse all and Expand all now live in View options.",
      },
      {
        type: "improved",
        text: "The folder tree sorts names the way people read them: Item 2 comes before Item 10.",
      },
      {
        type: "improved",
        text: "Two lines with the same label share it only where they run together.",
      },
      {
        type: "improved",
        text: "Sending feedback shows your comments beside the picture.",
      },
      {
        type: "fixed",
        text: "Project and product logos show for everyone who can read the page.",
      },
      {
        type: "fixed",
        text: "Using the contents panel no longer resets the page zoom.",
      },
      {
        type: "fixed",
        text: "The change notification closes, and reviewed changes no longer come back.",
      },
      {
        type: "fixed",
        text: "On a phone, Escape in the toolbar's More menu closes one menu at a time instead of leaving Edit.",
      },
      {
        type: "fixed",
        text: "The Form and Source switch shows on a project page in Edit.",
      },
    ],
    fixedFeedback: [
      {
        feedbackId: "2b225ccd-6a69-4a36-9559-2ad57ea4fc67",
        issue: 13,
        kind: "bug",
        title: "Two lines could not have the same label",
      },
      {
        feedbackId: "1a40092a-48b1-4471-a998-24957ae01f66",
        issue: 15,
        kind: "bug",
        title: "Using the contents panel changed the page zoom back to default",
      },
      {
        feedbackId: "58bf1291-b839-46f8-905c-566b0cfab372",
        issue: 16,
        kind: "bug",
        title: "Deleting a folder did not work",
      },
      {
        feedbackId: "ab581ea9-01ae-49d8-b5a5-33ff12d189a0",
        issue: 17,
        kind: "bug",
        title: "Expand and collapse",
      },
      {
        feedbackId: "87fd10f3-36a2-41be-bec8-bd350f4befd7",
        issue: 18,
        kind: "bug",
        title: "Sorting in the folder tree",
      },
      {
        feedbackId: "1b9efc94-43bd-4f14-be20-95cfeea89799",
        issue: 19,
        kind: "bug",
        title: "Change notification",
      },
      {
        feedbackId: "a95947f6-226e-4f0f-ae75-4faf5ce65a2b",
        issue: 20,
        kind: "bug",
        title: "Figure editing in Edit mode",
      },
      {
        feedbackId: "2642da23-8cb9-4627-b72c-9cb56c8e2609",
        issue: 21,
        kind: "bug",
        title: "Missing text in the document Edit mode",
      },
      {
        feedbackId: "c7060a01-bc2b-4f79-8440-a8039d68e0b4",
        issue: 22,
        kind: "bug",
        title: "Web layout too wide",
      },
      {
        feedbackId: "5974e234-86a8-4cb7-900b-b33668526921",
        issue: 23,
        kind: "bug",
        title: "Project icons",
      },
      {
        feedbackId: "f69e1e06-29ba-42cd-ae29-f5e530880757",
        issue: 24,
        kind: "bug",
        title: "Read labels button",
      },
    ],
  },
  {
    date: "2026-11-03",
    version: "1.261103.140001",
    title: "Products, a new folder layout and announcements",
    important: {
      title: "Atlas has a new address and a new folder layout",
      detail:
        "Atlas runs at a new address. Update your bookmarks and the Atlas address in your AI assistant. Public now has one Assets section, and the Catalog has its own place beside Public.",
    },
    changes: [
      {
        type: "new",
        text: "Products: every product gets a page that reads like a document, with its logo, its documentation, illustration and presentation, and where it is used.",
      },
      {
        type: "new",
        text: "Project pages read like a document, with the facts in a margin.",
      },
      {
        type: "new",
        text: "Personal is yours to arrange: any kind of file in any folder. Shared with me is your own tree.",
      },
      {
        type: "new",
        text: "Share a single diagram or document, and hand over a shared item to another owner.",
      },
      {
        type: "new",
        text: "Send feedback from the lightbulb. When it is fixed, Atlas tells you.",
      },
      {
        type: "new",
        text: "Administrators can email an announcement to everyone, with a test to themselves first.",
      },
      {
        type: "new",
        text: "Galleries in documents. Click any picture to open it in a viewer.",
      },
      {
        type: "new",
        text: "Edit a diagram's parts in one dialog, and edit one section of a document in the source editor.",
      },
      {
        type: "new",
        text: "Side notes and footnotes, and a customer story document kind.",
      },
      {
        type: "new",
        text: "Links to Atlas items open in Atlas tabs, with a preview on hover.",
      },
      {
        type: "improved",
        text: "Tabs switch instantly; the toolbar and library are tidier.",
      },
      {
        type: "improved",
        text: "Comments show in every view, and a comment on a chart stays on that chart.",
      },
      {
        type: "improved",
        text: "Pictures appear in Markdown and PDF exports.",
      },
      {
        type: "improved",
        text: "AI assistants get answers faster and time out less often.",
      },
      {
        type: "fixed",
        text: "When your session ends, signing in brings you back to your document.",
      },
      {
        type: "fixed",
        text: "A design change by an administrator reaches open pages within seconds.",
      },
      {
        type: "fixed",
        text: "Atlas waits and tries again instead of failing when it is busy.",
      },
    ],
  },
  {
    date: "2026-10-28",
    version: "1.261028.202823",
    title: "A wider Web view for documents",
    changes: [
      {
        type: "improved",
        text: "Documents in Web view use much more of the screen. Text, columns, charts and coloured bands now share one column with the same left and right edges, and it grows with your window.",
      },
      {
        type: "fixed",
        text: "Text pulled in from another document no longer appears squeezed into a narrow column.",
      },
      {
        type: "fixed",
        text: "A stray green line no longer shows in the right margin where included text has a page break.",
      },
    ],
  },
  {
    date: "2026-10-28",
    version: "1.261028.182509",
    title: "Comments, projects and one editor at a time",
    important: {
      title: "Only one person edits at a time",
      detail:
        "When someone is editing a diagram or document, others see who it is and can ask to take over. If the editor is idle for two minutes, someone else can take over. Changes from anyone else, including AI assistants, wait until then.",
    },
    changes: [
      {
        type: "new",
        text: "Comment on diagrams and documents: pin a comment to a part, reply in place, mention colleagues, and filter or search the comment panel.",
      },
      {
        type: "new",
        text: "In a document, right-click a word to comment on it or suggest a change. The author accepts or rejects each suggestion.",
      },
      {
        type: "new",
        text: "Your inbox tells you about comments, replies, reviews and requests to take over. Watch or mute any item from its menu.",
      },
      {
        type: "new",
        text: "The Projects board: follow a project, see its people and releases, and move it between stages.",
      },
      {
        type: "new",
        text: "History is now a timeline of releases. Compare any two versions, and review proposals in one Reviews window.",
      },
      {
        type: "new",
        text: "Documents open in a Web view with a section menu, hero banners with pictures, figures you can enlarge, and metrics and FAQ blocks.",
      },
      {
        type: "new",
        text: "Import Markdown files and whole folders.",
      },
      {
        type: "new",
        text: "Browse icons when you add a catalog part, and upload icons or make folders in the Public Catalog.",
      },
      {
        type: "new",
        text: "Type @ in the editor to link a diagram, a document or a person.",
      },
      {
        type: "new",
        text: "Diagrams can show a chosen level of detail, stages across the top and bars that cross a group, and you can mark the parts that matter most.",
      },
      {
        type: "improved",
        text: "Flows are calm, thin gray lines. Moving flows can pulse or run, at three speeds.",
      },
      {
        type: "improved",
        text: "The document editor has toolbars next to the text, a menu on each block, highlighting, search and replace, and a new chart editor.",
      },
      {
        type: "improved",
        text: "Search lives in the command palette, finds comments too, and stays fast in large workspaces.",
      },
      {
        type: "improved",
        text: "Every person is shown with their picture.",
      },
      {
        type: "improved",
        text: "Atlas warns you before a move or narrower access would lock people out of a diagram.",
      },
      {
        type: "improved",
        text: "Create offers a blank start, a template or an example for every kind.",
      },
      {
        type: "improved",
        text: "Escape always backs out one step.",
      },
      {
        type: "improved",
        text: "Administrators see usage statistics, and downloads of a diagram are recorded.",
      },
    ],
  },
  {
    date: "2026-10-22",
    version: "1.261022.205215",
    title: "Faster documents and owner pictures on cards",
    changes: [
      {
        type: "improved",
        text: "Documents and diagrams open noticeably faster, especially documents with several embedded diagrams.",
      },
      {
        type: "improved",
        text: "Atlas checks your company sign-in in the background, so pages no longer pause now and then while it asks Microsoft.",
      },
      {
        type: "improved",
        text: "An open document checks for changes less often once nobody has changed it for a minute, and right away when you come back to its tab. This keeps Atlas responsive for everyone.",
      },
      {
        type: "improved",
        text: "Opening a large folder tree no longer slows down the document you are opening.",
      },
      {
        type: "new",
        text: "Cards on Home and in the explorer show the owner's picture and name, with the item's status on the cover and all its actions in one \"…\" menu.",
      },
    ],
  },
  {
    date: "2026-10-21",
    version: "1.261021.184733",
    title: "Clearer documents and more reliable publishing",
    changes: [
      {
        type: "improved",
        text: "Headings in a document now step down clearly in size, with more space above a heading than below it, so a document's structure is easy to follow. The editor shows the same sizes.",
      },
      {
        type: "improved",
        text: 'When you read a document, a page break now shows as a green line with space above and below, so a new section is easy to see. While editing, it is still marked "Page break".',
      },
      {
        type: "fixed",
        text: "Choosing a chapter on a document's contents page now goes to that chapter's page instead of opening Home.",
      },
      {
        type: "fixed",
        text: "Long lines in a code block now wrap instead of running off the page, in the preview, on the pages and in the PDF.",
      },
      {
        type: "fixed",
        text: 'Publishing a folder no longer fails with "service unavailable" because of items saved before an icon update. If an item uses an icon Atlas no longer has, the message now says so.',
      },
      {
        type: "fixed",
        text: 'AI assistants connected to Atlas no longer run into "too many requests" errors after a slow request.',
      },
    ],
  },
  {
    date: "2026-10-20",
    version: "1.261020.232533",
    title: "Resizable charts and more control over page layout",
    changes: [
      {
        type: "new",
        text: "Charts in a document can be resized: drag their right or bottom edge, or set width, height and position in the chart editor.",
      },
      {
        type: "new",
        text: "An empty line you leave in the editor now shows as space on the page, in the preview and in the PDF.",
      },
      {
        type: "new",
        text: "An included document has a switch to choose whether it starts on a new page or flows on after the text before it.",
      },
      {
        type: "improved",
        text: "In Edit mode, the editor marks where empty lines and line breaks sit, so you can find and delete them. Reading view shows no marks.",
      },
      {
        type: "improved",
        text: "A zone's header badge is now text you choose; it is off unless you turn it on.",
      },
      {
        type: "fixed",
        text: "Design pictures drawn inside a coloured band can now be moved and removed with Edit artwork.",
      },
      {
        type: "fixed",
        text: "A personal API key keeps working however long ago you last signed in.",
      },
    ],
  },
  {
    date: "2026-10-20",
    version: "1.261020.200852",
    title: "Contents panel and chapters from other documents",
    changes: [
      {
        type: "new",
        text: "While reading a document, a contents panel beside the page lists its chapters and sections. Click one to jump there; the part you are reading stays marked as you scroll. You can hide the panel, and Atlas remembers that.",
      },
      {
        type: "improved",
        text: "A whole document referenced inside another one now reads as a chapter of it: it starts on a new page under its own title, which you can rename or hide, and its headings fit in below the surrounding heading. Its cover, contents page and closing page are left out.",
      },
      {
        type: "fixed",
        text: "The Insert menu in the document editor no longer runs off the bottom of a small window; it scrolls instead.",
      },
      {
        type: "fixed",
        text: "Selecting a piece of document artwork in the Explorer shows its picture controls again (Replace picture, Undo, Restore original) for administrators.",
      },
    ],
  },
  {
    date: "2026-10-20",
    version: "1.261020.152438",
    title: "Documents, illustrations and folder publishing",
    summary: "Atlas now holds written documents next to your diagrams.",
    changes: [
      {
        type: "new",
        text: "Write documents in Atlas: solution designs, reference architectures, product descriptions, research and whitepapers, starting from templates. Embed diagrams, story steps, catalog cards and parts of other documents; they stay up to date.",
      },
      {
        type: "new",
        text: "Export a document as a branded PDF with cover, table of contents and page numbers, or as Markdown with its pictures.",
      },
      {
        type: "new",
        text: "Documents hold pictures, charts, data tables, callouts, quotes, step lists and brand artwork. Each document keeps its pictures in its own Media folder.",
      },
      {
        type: "new",
        text: "A paged view shows a document's pages as the PDF will print them, with zoom.",
      },
      {
        type: "new",
        text: "Public and Personal each have a Documents section; new documents land there.",
      },
      {
        type: "new",
        text: "Publish a whole folder with its documents, diagrams and pictures to Public in one step. Owners publish directly; others send a request that the folder's owners or an administrator approve.",
      },
      {
        type: "new",
        text: "Illustrations: flat or isometric pictures in the brand colours, with parts that react on hover and stories that walk through them. Architecture and marketecture diagrams can show an illustration instead of an icon.",
      },
      {
        type: "new",
        text: "A picture can become a reusable item that several documents share.",
      },
      {
        type: "new",
        text: "Diagrams, documents and pictures show where they are used, and document owners get a note in Atlas when a part they use changes.",
      },
      {
        type: "new",
        text: "AI assistants connected through MCP can read, write and check documents and create them from templates.",
      },
      {
        type: "improved",
        text: "A diagram element can open the document section that explains it.",
      },
    ],
  },
  {
    date: "2026-10-14",
    version: "1.261014.134039",
    title: "Tidier diagrams",
    changes: [
      {
        type: "improved",
        text: "Architecture diagrams are laid out more compactly: boxes close up where there is room, so large drawings need less scrolling.",
      },
      {
        type: "improved",
        text: "Connections take tidier routes with fewer bends.",
      },
      {
        type: "fixed",
        text: "Story markers no longer sit on a box's border, a zone's frame or the line they point to; they move to a clear spot beside it.",
      },
    ],
  },
  {
    date: "2026-10-14",
    version: "1.261014.85245",
    title: "AI assistants build diagrams more reliably",
    changes: [
      {
        type: "fixed",
        text: "AI assistants connected through MCP can save diagrams that use the connectivity and capability parts of the catalog.",
      },
      {
        type: "improved",
        text: "When a save is refused, the message names the part that caused it and why.",
      },
      {
        type: "new",
        text: "Assistants can check a diagram exactly as a save would without saving it, and they get links that open what they made in Atlas.",
      },
      {
        type: "new",
        text: "Assistants without a browser can ask for a simple sketch of a diagram's layout and a short list of the components available to reuse.",
      },
      {
        type: "fixed",
        text: "Tabs with published diagrams stay open for readers when Atlas reloads.",
      },
    ],
  },
  {
    date: "2026-10-12",
    version: "1.261012.90132",
    title: "Sign-in for every colleague, and faster lists",
    important: {
      title: "Signing in no longer needs administrator approval",
      detail:
        "Atlas now asks only for your basic profile when you sign in. Searching for colleagues by name uses a separate permission; where it is missing, sign-in still works and Atlas says that search is unavailable.",
    },
    changes: [
      {
        type: "improved",
        text: "Folder and document lists load faster, also in folders with many items.",
      },
      {
        type: "fixed",
        text: "Public › Catalog shows its folders instead of the catalog's internal files.",
      },
    ],
  },
  {
    date: "2026-10-12",
    version: "1.261012.72233",
    title: "Import, co-owners and sharing emails",
    changes: [
      {
        type: "new",
        text: "Import YAML… in every folder you can create in. Atlas checks the references first, lets you review any that are broken, and links files that you import together.",
      },
      {
        type: "new",
        text: "One Access dialog to find people, add them and remove them.",
      },
      {
        type: "new",
        text: "Public folders can have co-owners, who manage and approve the diagrams in that folder.",
      },
      {
        type: "new",
        text: "People get an email when a share adds them.",
      },
      {
        type: "new",
        text: "Catalog parts live in folders like diagrams: draft your own in Personal › Catalog and propose them to Public › Catalog.",
      },
      {
        type: "improved",
        text: "Comparing two versions shows them side by side.",
      },
      {
        type: "improved",
        text: "Home shows the newest Public diagrams first.",
      },
    ],
  },
  {
    date: "2026-10-11",
    version: "1.261011.191518",
    title: "Invitations by email",
    changes: [
      {
        type: "new",
        text: "Administrators can send an invitation email straight from Atlas, from their own mailbox.",
      },
      {
        type: "improved",
        text: "Pages answer faster: Atlas checks your directory membership at most every ten minutes instead of on every request.",
      },
      {
        type: "fixed",
        text: "A document you move shows once in the sidebar, not twice.",
      },
      {
        type: "fixed",
        text: "Folders that an assistant creates outside Personal get the right owners.",
      },
    ],
  },
  {
    date: "2026-10-11",
    version: "1.0.0",
    title: "Atlas is live",
    summary:
      "Atlas now runs as one hosted service. Sign in with your organization account; your diagrams keep their full history, are shared through folders and reach Public after a review.",
    important: {
      title: "The hosted Atlas replaces the local version",
      detail:
        "The file-based version that ran on your own computer is being retired. Create and keep your diagrams here.",
    },
    changes: [
      { type: "new", text: "Sign in with your organization account." },
      {
        type: "new",
        text: "Personal, Shared with me and Public areas, with access set per folder.",
      },
      {
        type: "new",
        text: "Publishing through review: propose a change, and an approver accepts it into Public.",
      },
      {
        type: "new",
        text: "Every diagram keeps its versions, which you can compare and restore.",
      },
      {
        type: "new",
        text: "Personal API keys let an AI assistant work in Atlas as you, through MCP.",
      },
    ],
  },
];

/** `notes` with the texts `table` words (release version → field → text) in their place. */
export function withPackReleaseTexts(
  notes: readonly ReleaseNote[],
  table: Readonly<Record<string, Readonly<Record<string, string>>>>,
): readonly ReleaseNote[] {
  return notes.map((note) => {
    const own = note.version ? table[note.version] : undefined;
    if (!own) return note;
    const text = (field: string, base: string): string =>
      (Object.prototype.hasOwnProperty.call(own, field)
        ? own[field]
        : undefined) ?? base;
    return {
      ...note,
      title: text("title", note.title),
      ...(note.summary === undefined
        ? {}
        : { summary: text("summary", note.summary) }),
      ...(note.important === undefined
        ? {}
        : {
            important: {
              title: text("important.title", note.important.title),
              detail: text("important.detail", note.important.detail),
            },
          }),
      changes: note.changes.map((change, index) => ({
        ...change,
        text: text(`changes.${index}`, change.text),
      })),
    };
  });
}

/** Release names compared part by part as numbers (`1.261119.223246` after `1.261119.90148`). */
function compareVersions(a: string, b: string): number {
  const [x, y] = [a.split("."), b.split(".")];
  for (let at = 0; at < Math.max(x.length, y.length); at += 1) {
    const [p, q] = [Number(x[at] ?? 0), Number(y[at] ?? 0)];
    if (Number.isNaN(p) || Number.isNaN(q))
      return (x[at] ?? "").localeCompare(y[at] ?? "");
    if (p !== q) return p - q;
  }
  return 0;
}

/**
 * Release entries newest first. An entry still waiting for its release name is the next,
 * unreleased release, so it comes before every named entry whatever its `date` (a fork merging
 * upstream while upstream's draft is open keeps that draft on top); named entries follow by the
 * later `date`, then the later release name.
 */
export function newerReleaseFirst(a: ReleaseNote, b: ReleaseNote): number {
  if (!a.version || !b.version) return a.version ? 1 : b.version ? -1 : 0;
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return compareVersions(b.version, a.version);
}

/**
 * DG-460: `notes` with a pack's own release entries merged in, newest first
 * (`newerReleaseFirst`). A pack entry replaces the core entry of the same `version`, and an
 * entry without a version the core's draft. Without pack entries, `notes` as they are.
 */
export function withPackReleaseEntries(
  notes: readonly ReleaseNote[],
  entries: readonly ReleaseNote[],
): readonly ReleaseNote[] {
  if (entries.length === 0) return notes;
  const own = new Set(entries.map((entry) => entry.version ?? ""));
  return [
    ...entries,
    ...notes.filter((note) => !own.has(note.version ?? "")),
  ].sort(newerReleaseFirst);
}

export const RELEASE_NOTES: readonly ReleaseNote[] = withPackReleaseTexts(
  withPackReleaseEntries(BASE_RELEASE_NOTES, packText.releaseEntries ?? []),
  packText.releaseNotes,
);

/** `1.<yymmdd>.<hhmmss>`: the date name a release carries (its build name, `ATLAS_BUILD`). */
const RELEASE_NAME = /^1\.(\d{1,6})\.(\d{1,6})$/;

/**
 * When a release went live, read from its name: `1.<yymmdd>.<hhmmss>` in UTC, each part
 * without its leading zeros (`1.261014.85245` is 2026-10-14 08:52:45 UTC). `null` for any
 * other name (`1.0.0`, `dev` from `pnpm dev`), since only these names carry their time.
 */
export function releaseTime(version: string | null | undefined): Date | null {
  const match = version ? RELEASE_NAME.exec(version) : null;
  if (!match?.[1] || !match[2]) return null;
  const digits = match[1].padStart(6, "0") + match[2].padStart(6, "0");
  const [yy, mo, dd, hh, mi, ss] = [0, 2, 4, 6, 8, 10].map((at) =>
    Number(digits.slice(at, at + 2)),
  ) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(2000 + yy, mo - 1, dd, hh, mi, ss));
  // Reject what `Date.UTC` would roll over (month 13, 25 o'clock).
  return date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === dd &&
    date.getUTCHours() === hh &&
    date.getUTCMinutes() === mi &&
    date.getUTCSeconds() === ss
    ? date
    : null;
}

/**
 * The entry for the release this server runs: the one carrying its name, else the newest
 * entry when it has no name yet (drafted for this release before it ran). -1 for a
 * development build, or when the notes have no entry for this release.
 */
export function currentNoteIndex(
  notes: readonly ReleaseNote[],
  version: string | null,
): number {
  if (!version) return -1;
  const named = notes.findIndex((note) => note.version === version);
  if (named !== -1) return named;
  return notes[0] && !notes[0].version ? 0 : -1;
}

/**
 * DG-389 (contract A2): `GET /api/version`'s `release`, the semantic version, the build (the
 * date name `1.<yymmdd>.<hhmmss>`, UTC) and the commit; `null` where the server was given none.
 */
export interface ReleaseName {
  version: string | null;
  build: string | null;
  commit: string | null;
}

/** What `GET /api/version` says about the running release; `null` where the server was given none. */
export interface RunningRelease {
  /** `releaseVersion`, the deploy-time name announcements and feedback key on. */
  version: string | null;
  commit: string | null;
  /** DG-389: the release's semantic version, build and commit (absent from older fixtures). */
  release?: ReleaseName;
}

/** The server's own rule for release metadata (`server/managed/config.mjs`). */
const RELEASE_METADATA = /^[a-zA-Z0-9._+-]{1,128}$/;

/** A release metadata value: the name, `null`, or `undefined` when it is neither. */
function metadataField(
  body: Record<string, unknown>,
  name: string,
): string | null | undefined {
  const item = body[name];
  if (item === null) return null;
  return typeof item === "string" && RELEASE_METADATA.test(item)
    ? item
    : undefined;
}

/** `GET /api/version`'s `release`, or all null when it is missing or not well formed. */
function parseReleaseName(raw: unknown): ReleaseName {
  const none = { version: null, build: null, commit: null };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return none;
  const fields = raw as Record<string, unknown>;
  const version = metadataField(fields, "version");
  const build = metadataField(fields, "build");
  const commit = metadataField(fields, "commit");
  return version === undefined || build === undefined || commit === undefined
    ? none
    : { version, build, commit };
}

/**
 * `GET /api/version`'s body as a `RunningRelease`, or `null` when it is not one. A `release`
 * that is missing (a server older than contract 1.22.0, during a rollout) or not well formed
 * names none, and never costs the release name announcements and feedback key on.
 */
export function parseVersionResponse(value: unknown): RunningRelease | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const version = metadataField(body, "releaseVersion");
  const commit = metadataField(body, "releaseCommit");
  if (body.version !== 1 || version === undefined || commit === undefined)
    return null;
  return { version, commit, release: parseReleaseName(body.release) };
}
