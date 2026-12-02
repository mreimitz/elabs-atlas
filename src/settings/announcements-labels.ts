/**
 * DG-312 — the words of Settings → Administration → Announcements. React-free, so the tests
 * read the same sentences the tab shows.
 */
import type { AnnouncementStatus } from "./announcements-client";

const people = (n: number) =>
  `${n.toLocaleString("en")} ${n === 1 ? "person" : "people"}`;

export const ANNOUNCEMENT_LABELS = {
  composer: "New announcement",
  composerDescription:
    "An email to everyone who uses Atlas, sent from your mailbox. Each person receives it as a blind copy.",
  subject: "Subject",
  subjectHint: "One line, shown as the email's subject.",
  subjectRequired: "Enter a subject.",
  subjectTooLong: "Shorten the subject to 255 characters.",
  message: "Message",
  messageHint:
    "Separate paragraphs with an empty line. Use **bold**, *italic*, lines starting with “- ” or “1. ” for lists, and [text](https://…) for links.",
  messageRequired: "Enter a message.",
  messageTooLong: "Shorten the message to 10,000 characters.",
  includeNotes: "Include release notes",
  release: "Release",
  noReleases: "No release notes are available.",
  releaseOption: (version: string, title: string) =>
    title ? `${version} — ${title}` : version,
  preview: "Preview",
  previewDescription: "The email exactly as people will receive it.",
  previewFrame: "Email preview",
  previewEmpty: "Enter a subject and a message to see the email.",
  previewLoading: "Updating the preview…",
  previewBrief:
    "The release notes were shortened to fit the email: the long paragraphs are left out.",
  previewTitles:
    "The release notes were shortened to fit the email: only the titles of the changes are included.",
  test: "Send me a test",
  testing: "Sending…",
  testSent: "Test sent to you",
  testsRemaining: (n: number) =>
    `${n} ${n === 1 ? "test" : "tests"} left this hour`,
  testUncertain:
    "Atlas could not confirm the test was sent. Check your inbox before you try again.",
  testFailed: {
    unavailable: "Atlas could not send the test. Try again in a moment.",
    refused: "Microsoft refused to send the test.",
    "no-address": "Your account has no email address to send the test to.",
  },
  send: "Send to everyone…",
  sending: "Sending…",
  confirmTitle: "Send this announcement?",
  confirmDescription: (n: number) =>
    `Atlas will email ${people(n)} from your mailbox. This cannot be undone.`,
  confirmLabel: (n: number) => `Send to ${people(n)}`,
  untested: "You haven't sent yourself a test of this version.",
  cancel: "Cancel",
  sent: (n: number) => `Announcement sent to ${people(n)}`,
  sentWithFailures: "Some of the announcement could not be sent",
  sentWithFailuresDetail:
    "Retry its failed batches from the list of sent announcements.",
  sendFailed: "Atlas could not send the announcement",
  consent: "Microsoft will ask you to allow Atlas to send email for you",
  signIn: "Atlas needs you to sign in again before it can send email for you.",
  signInAgain: "Sign in again",
  emailUnavailable: "Email isn't available on this server.",
  emailUnavailableDetail:
    "You can write and preview an announcement and show it on Home, but Atlas cannot email it here.",
  history: "Sent announcements",
  historyDescription:
    "The last 50 announcements, newest first, with how many people received each.",
  historyEmpty: "No announcement has been sent yet.",
  loading: "Loading…",
  recipients: (n: number) => people(n),
  status: {
    sending: "Sending",
    sent: "Sent",
    "partly-failed": "Partly failed",
    failed: "Failed",
  } satisfies Record<AnnouncementStatus, string>,
  failed: (batches: number, n: number) =>
    `${batches} ${batches === 1 ? "batch" : "batches"} failed (${people(n)}).`,
  uncertain: (n: number) => `${people(n)} may not have received it`,
  failureReason: {
    unavailable: "Email was not available.",
    refused: "Microsoft refused the email.",
    "no-address": "Your account has no email address.",
    "consent-required": "Microsoft had not allowed Atlas to send for you yet.",
    "directory-sign-in-required": "Atlas needed you to sign in again.",
  },
  withNotes: (version: string) => `With the notes of ${version}`,
  retry: "Retry the failed batches",
  retryOf: (subject: string) => `Retry the failed batches of ${subject}`,
  retrying: "Retrying…",
  retried: "The failed batches were sent again",
  retryFailed: "Atlas could not retry the announcement",
  // DG-494: the Home line. The subject is the one sentence people see; nothing else is typed for it.
  homeSwitch: "Show on Home until",
  homeDate: "Last day on Home",
  homeHint:
    "The subject shows as one sentence on Home for everyone. Each person can dismiss it. It needs no email.",
  homeDateInvalid: "Choose a day from today to a year ahead.",
  homeSave: "Show on Home",
  homeSaving: "Saving…",
  homeAlso: (day: string) => `It also shows on Home until ${day}.`,
  homeSaved: (day: string) => `Showing on Home until ${day}`,
  homeSaveFailed: "Atlas could not show the announcement on Home",
} as const;

/** The badge tone of each status, as the feedback list colours its own. */
export const ANNOUNCEMENT_STATUS_TONES = {
  sending: "info",
  sent: "success",
  "partly-failed": "warning",
  failed: "destructive",
} as const satisfies Record<
  AnnouncementStatus,
  "info" | "success" | "warning" | "destructive"
>;

/**
 * The refusals only this tab produces, word for word as the server sends them
 * (server/managed/routes/announcements.mjs `ANNOUNCEMENT_REFUSALS`). The tab shows these
 * sentences as they come; any other refusal gets the shared administrator sentence.
 */
export const ANNOUNCEMENT_REFUSAL_SENTENCES: readonly string[] = [
  "This request key was already used for another announcement.",
  "This announcement was already sent in the last 24 hours. If some of it failed, retry its failed batches from the list of sent announcements.",
  "Only the person who sent this announcement can retry it, because it is sent from their mailbox.",
  "This email is too long to send. Shorten the message or leave out the release notes.",
  "Email isn't available on this server.",
];
