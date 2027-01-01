/**
 * DG-308 — the feedback strings, in one place (`conventions/i18n-strings`).
 */
import type { StatusTone } from "@elabs-ai/components-ui";
import type { FeedbackKind, FeedbackShape, FeedbackStatus } from "./client";

export const FEEDBACK_LABELS = {
  button: "Send feedback",
  sender: "Sends this feedback",
  capturing: "Capturing the screen…",
  captureFailed: "Atlas could not capture the screen",
  captureFailedDetail:
    "Try again; if the browser asks, allow sharing this tab.",
  title: "Send feedback",
  description:
    "Describe what happened or what you need. You can also mark the picture and comment on each mark.",
  picture: "The captured screen",
  tools: "Drawing tools",
  box: "Box",
  arrow: "Arrow",
  pen: "Pen",
  undo: "Undo",
  deleteSelected: "Delete selected mark",
  cancel: "Cancel",
  kind: "Type",
  kinds: { bug: "Bug", feature: "Feature request" } satisfies Record<
    FeedbackKind,
    string
  >,
  titleField: "Title",
  titlePlaceholder: "What happened, or what you would like",
  titleRequired: "Give your feedback a title.",
  descriptionField: "Description (optional)",
  descriptionPlaceholder:
    "What happened? What did you expect? Add steps to reproduce or explain your request.",
  descriptionCount: (count: number, max: number) =>
    `${count} / ${max} characters`,
  marks: "Marks",
  noMarks: "No marks yet. Draw on the picture to point at something.",
  markLimit: (max: number) => `At most ${max} marks.`,
  shapes: { box: "Box", arrow: "Arrow", pen: "Pen" } satisfies Record<
    FeedbackShape,
    string
  >,
  markComment: (n: number) => `Comment on mark ${n}`,
  markChip: (n: number, comment: string) =>
    comment ? `Mark ${n}: ${comment}` : `Mark ${n}, no comment yet`,
  edit: (n: number) => `Edit the comment on mark ${n}`,
  remove: (n: number) => `Remove mark ${n}`,
  noComment: "No comment yet",
  editShort: "Edit",
  removeShort: "Remove",
  send: "Send",
  sending: "Sending…",
  sendFailed: "Atlas could not send your feedback",
  sentFiled: (n: number | null) =>
    n === null ? "Feedback sent" : `Feedback sent as issue #${n}`,
  sentSaved: "Feedback saved",
  sentSavedDetail: "Saved; it will appear on GitHub shortly.",
  openIssue: "Open issue",
  discardTitle: "Discard this feedback?",
  discardDescription: "Your marks and text will be lost.",
  discard: "Discard",
  keep: "Keep editing",
  status: {
    saved: "Sent",
    filed: "Filed",
    failed: "Failed",
    closed: "Closed on GitHub",
  } satisfies Record<FeedbackStatus, string>,
} as const;

/** Each status's badge tone. */
export const FEEDBACK_STATUS_TONES = {
  saved: "info",
  filed: "success",
  failed: "destructive",
  closed: "neutral",
} as const satisfies Record<FeedbackStatus, StatusTone>;

/** The lists in Settings: My feedback (Personal) and Feedback (Administration). */
export const FEEDBACK_LIST_LABELS = {
  mine: "My feedback",
  mineDescription:
    "What you sent with the lightbulb beside the bell, and where it is on GitHub.",
  mineEmpty: "You have not sent any feedback yet.",
  loading: "Loading feedback…",
  retry: "Try again",
  screenshot: (title: string) => `Screenshot of “${title}”`,
  issue: (n: number) => `Issue #${n}`,
  adminSettings: "GitHub repository",
  adminSettingsDescription:
    "Each submission is saved in Atlas and filed here as one GitHub issue, with its screenshot.",
  repository: "Repository",
  repositoryPlaceholder: "your-team/atlas-feedback",
  repositoryHint: "Use owner/repository, without a URL.",
  token: "GitHub access token",
  tokenSet: (hint: string | null) =>
    hint ? `Token set (${hint})` : "Token set",
  tokenUnset: "No token set",
  tokenHint: "Stored encrypted, never shown again.",
  // The ? beside the token's label: what GitHub must grant (owner request 2026-11-05).
  tokenHelp: "Permissions the token needs",
  tokenPermissionsTitle: "Fine-grained personal access token",
  tokenPermissions: [
    ["Repository access", "Only this repository"],
    ["Issues", "Read and write"],
    ["Contents", "Read and write, for the screenshots"],
    ["Metadata", "Read-only, added by GitHub"],
  ] as const,
  replaceToken: "Replace",
  clearToken: "Clear",
  keepToken: "Keep the saved token",
  tokenCleared: "The token is removed when you save.",
  save: "Save settings",
  saving: "Saving…",
  saved: "Settings saved.",
  test: "Test connection",
  testing: "Testing…",
  testOk: "Atlas can file issues in this repository.",
  testProblem: (problem: string) => `The connection failed: ${problem}`,
  testRights: (issues: boolean, contents: boolean) =>
    `Issues: ${issues ? "can write" : "cannot write"}. Contents: ${contents ? "can write" : "cannot write"}.`,
  saveBeforeTest: "Save changes before testing.",
  sentBy: (when: string) => `Sent this feedback · ${when}`,
  updatedBy: (name: string, when: string) => `Changed by ${name}, ${when}`,
  updatedByCard: (when: string) => `Changed these settings, ${when}`,
  submissions: "Submissions",
  submissionsDescription:
    "Every feedback sent in this Atlas, newest first. Open one to read it in full.",
  submissionsEmpty: "No feedback has been sent yet.",
  lastError: (error: string) => `Last error: ${error}`,
  resend: "Resend",
  resending: "Sending…",
  resendOf: (title: string) => `Resend “${title}”`,
  resent: "Filed again.",
  resendFailed: "Atlas could not resend this feedback",
  // DG-309: a release fixed it.
  fixedIn: (version: string) => `Fixed in ${version}`,
  // The administrator's detail of one submission, opened from its row.
  open: (title: string) => `Open “${title}”`,
  detailDescription: "What the person sent, with the screenshot they marked.",
  comments: "Comments on the marks",
  noMarks: "No screenshot annotations.",
  description: "Description",
  noComment: "No comment",
  mark: (n: number, shape: string) => `Mark ${n} · ${shape}`,
  page: "Page",
  openScreenshot: "Open the screenshot full size",
  close: "Close",
} as const;
