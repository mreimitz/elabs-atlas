/**
 * Atlas emails in the sign-in screen's design (owner decision 2026-10-11,
 * DG-133): the card on the dotted sheet with crop marks, the organization |
 * Atlas lockup, an eyebrow, a display headline, one green button and the green
 * blueprint panel ("One source, every view.").
 *
 * Light by default, dark when the mail program is dark:
 * - Apple Mail, iOS Mail and Outlook for Mac honour `prefers-color-scheme`;
 * - Outlook on the web and the new Outlook for Windows mark the elements
 *   they recolour with `data-ogsc` / `data-ogsb`, so the same dark palette
 *   is repeated under those selectors;
 * - classic Outlook for Windows and the Gmail apps invert colours themselves
 *   and leave images alone: the bright logo carries a white halo so its ring
 *   stays legible there.
 * Both palettes are the light and dark scheme theme tokens of the sign-in
 * screen.
 *
 * Email-safe: table layout, inline styles, no SVG and no web font, a
 * bulletproof button, and the dark-only images hidden from classic Outlook
 * (it ignores `display:none` on images). The four images travel with every
 * message as inline attachments (`cid:`), so nothing is fetched from Atlas
 * when the email is opened. Every value placed in the message is escaped;
 * the texts are fixed English.
 */
import {
  EMAIL_IMAGES,
  currentOrganization,
  productName,
  wording,
} from "./organization.mjs";
import { MAIL_HTML_MAX } from "./directory.mjs";
import {
  announcementPlainText,
  renderAnnouncementText,
} from "./announcement-text.mjs";

/** The light scheme. */
const L = {
  page: "#fafafa",
  dot: "#d9d9d9",
  card: "#ffffff",
  ink: "#404040",
  muted: "#606060",
  rule: "#ebebeb",
  ruleStrong: "#bfbfbf",
  green: "#01873d",
  onGreen: "#ffffff",
  onGreenSoft: "#d9ede2",
};

/** The dark scheme. */
const D = {
  page: "#262626",
  dot: "#3a3a3a",
  card: "#333333",
  ink: "#ffffff",
  muted: "#cecece",
  rule: "#4b4b4b",
  ruleStrong: "#707070",
  green: "#4ec574",
  link: "#71d190",
  onGreen: "#333333",
  onGreenSoft: "#37493d",
};

const FONT =
  "'Source Sans 3','Source Sans Pro','Segoe UI',-apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif";

/**
 * The inline images every Atlas email carries, in the shape directory.mjs
 * `sendMail` accepts as `attachments`.
 */
export const EMAIL_ATTACHMENTS = Object.freeze(
  Object.values(EMAIL_IMAGES).map(
    ({ name, contentId, contentBytes, contentType }) =>
      Object.freeze({ name, contentId, contentBytes, contentType }),
  ),
);

/**
 * The organization pack's email images (docs/organization-pack.md, `brand.email`): the logo
 * and the blueprint panel, each with an optional dark twin. A pack without them sends the
 * product name alone and a plain panel.
 */
const LOGO = EMAIL_IMAGES.logo;
const LOGO_DARK = EMAIL_IMAGES["logo-dark"] ?? LOGO;
const BLUEPRINT = EMAIL_IMAGES.blueprint;
const BLUEPRINT_DARK = EMAIL_IMAGES["blueprint-dark"] ?? BLUEPRINT;
const cid = (image) => `cid:${image.contentId}`;

const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );

/** A non-blank single line of at most `max` code points. */
function line(value, max, what) {
  if (
    typeof value !== "string" ||
    !value.isWellFormed() ||
    !value.trim() ||
    [...value].length > max ||
    [...value].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127)
  )
    throw new TypeError(`Invalid ${what}.`);
  return value;
}
/**
 * A folder name for the sharing email: folders may be named with up to 4096
 * code points, the email shows at most `max` (the rest becomes "…").
 */
function shortName(value, max) {
  if (typeof value !== "string") return value;
  const points = [...value];
  return points.length <= max ? value : `${points.slice(0, max - 1).join("")}…`;
}
/** The configured public origin (never a request header), as its home URL. */
function home(origin) {
  const url = new URL(origin);
  if (url.origin !== origin) throw new TypeError("Invalid origin.");
  return new URL("/", origin).href;
}

/** The dark palette, as rules for one selector prefix (empty for `prefers-color-scheme`). */
const darkRules = (p) => `
    ${p}.page{background-color:${D.page}!important;background-image:radial-gradient(${D.dot} 1px,transparent 1px)!important;}
    ${p}.card{background-color:${D.card}!important;border-color:${D.rule}!important;box-shadow:0 24px 48px -12px rgba(0,0,0,.5)!important;}
    ${p}.ink{color:${D.ink}!important;}
    ${p}.muted{color:${D.muted}!important;}
    ${p}.divider{background-color:${D.ruleStrong}!important;}
    ${p}.mark{border-color:${D.ruleStrong}!important;}
    ${p}.btn,${p}.btn-a{background-color:${D.green}!important;color:${D.onGreen}!important;}
    ${p}.panel{background-color:${D.green}!important;}
    ${p}.on-green{color:${D.onGreen}!important;}
    ${p}.on-green-soft{color:${D.onGreenSoft}!important;}
    ${p}.link{color:${D.link}!important;}
    ${p}.light-only{display:none!important;}
    ${p}.dark-only{display:block!important;max-height:none!important;overflow:visible!important;}`;

/** A button classic Outlook draws too (square there), rounded everywhere else. */
function button(href, label) {
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td class="btn" align="center" bgcolor="${L.green}" style="border-radius:6px;background-color:${L.green};">
            <a class="btn-a" href="${esc(href)}" target="_blank" style="display:block;padding:14px 24px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:600;color:${L.onGreen};text-decoration:none;border-radius:6px;background-color:${L.green};">${esc(label)}</a>
          </td>
        </tr>
      </table>`;
}

/** An image pair: the bright one for everyone, the dark one only where a dark rule shows it. */
function themedImage({ light, dark, width, height, alt, style }) {
  const size = height
    ? `width="${width}" height="${height}"`
    : `width="${width}"`;
  return `<img class="light-only" src="${esc(cid(light))}" ${size} alt="${esc(alt)}" style="display:block;border:0;${style}"><!--[if !mso]><!--><div class="dark-only" style="display:none;max-height:0;overflow:hidden;"><img src="${esc(cid(dark))}" ${size} alt="${esc(alt)}" style="display:block;border:0;${style}"></div><!--<![endif]-->`;
}

/** A 12 px crop mark: two hairlines meeting outside the card's corner, as on the sign-in screen. */
const mark = (sides) =>
  `<td class="mark" width="12" height="12" style="width:12px;height:12px;font-size:0;line-height:0;${sides
    .map((s) => `border-${s}:1px solid ${L.ruleStrong};`)
    .join("")}">&nbsp;</td>`;

function layout({
  subject,
  preheader,
  eyebrow,
  headline,
  bodyHtml,
  contentHtml,
  action,
  url,
  noticeHtml,
}) {
  return `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(subject)}</title>
<!--[if mso]><style>table,td,div,a,p,h1{font-family:'Segoe UI',Arial,sans-serif!important}</style><![endif]-->
<style>
  :root{color-scheme:light dark;supported-color-schemes:light dark;}
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;}
  @media (max-width:620px){
    .sheet{width:100%!important;}
    .pad{padding-left:24px!important;padding-right:24px!important;}
    .h1{font-size:32px!important;line-height:36px!important;letter-spacing:-.8px!important;}
    .panel-pad{padding:4px 24px 28px!important;}
    .mark{border:0!important;}
  }
  @media (prefers-color-scheme:dark){${darkRules("")}
  }${darkRules("[data-ogsc] ")}${darkRules("[data-ogsb] ")}
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:${L.page};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;opacity:0;">${esc(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${L.page}" style="background-color:${L.page};background-image:radial-gradient(${L.dot} 1px,transparent 1px);background-size:16px 16px;color:${L.ink};">
  <tr>
    <td align="center" style="padding:40px 12px;">
      <table role="presentation" class="sheet" width="624" cellpadding="0" cellspacing="0" border="0" style="width:624px;max-width:624px;">
        <tr>${mark(["top", "left"])}<td></td>${mark(["top", "right"])}</tr>
        <tr>
          <td width="12" style="font-size:0;">&nbsp;</td>
          <td>
            <table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${L.card}" style="background-color:${L.card};border:1px solid ${L.rule};border-radius:12px;box-shadow:0 24px 48px -12px rgba(0,0,0,.18);">
              <tr>
                <td class="pad" style="padding:40px 48px 0;">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                    <tr>
${
  LOGO
    ? `                      <td valign="middle" style="line-height:0;">${themedImage({ light: LOGO, dark: LOGO_DARK, width: 69, height: 30, alt: currentOrganization().name, style: "width:69px;height:30px;" })}</td>
                      <td valign="middle" style="padding:0 12px;"><div class="divider" style="width:1px;height:24px;background-color:${L.ruleStrong};font-size:0;line-height:0;">&nbsp;</div></td>
`
    : ""
}                      <td valign="middle" class="ink" style="font-family:${FONT};font-size:20px;line-height:26px;font-weight:600;color:${L.ink};">${escText(productName)}</td>
                    </tr>
                  </table>
                </td>
              </tr>
              <tr>
                <td class="pad" style="padding:48px 48px 0;">
                  <div class="muted" style="font-family:${FONT};font-size:12px;line-height:16px;font-weight:500;letter-spacing:.48px;text-transform:uppercase;color:${L.muted};">${esc(eyebrow)}</div>
                  <h1 class="h1 ink" style="margin:12px 0 0;font-family:${FONT};font-size:40px;line-height:44px;font-weight:600;letter-spacing:-1px;color:${L.ink};">${esc(headline)}</h1>
                  ${contentHtml === undefined ? `<p class="muted" style="margin:16px 0 0;font-family:${FONT};font-size:16px;line-height:24px;color:${L.muted};">${bodyHtml}</p>` : contentHtml}
                </td>
              </tr>
              <tr><td class="pad" style="padding:32px 48px 48px;">${button(url, action)}</td></tr>
              <tr>
                <td class="panel" bgcolor="${L.green}" style="background-color:${L.green};border-radius:0 0 11px 11px;">
                  ${BLUEPRINT ? themedImage({ light: BLUEPRINT, dark: BLUEPRINT_DARK, width: 600, alt: "", style: "width:100%;max-width:600px;height:auto;" }) : ""}
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td class="panel-pad" style="padding:4px 40px 36px;">
                        <p class="on-green" style="margin:0;font-family:${FONT};font-size:20px;line-height:26px;font-weight:600;color:${L.onGreen};">One source, every view.</p>
                        <p class="on-green-soft" style="margin:8px 0 0;font-family:${FONT};font-size:16px;line-height:24px;color:${L.onGreenSoft};">Write your architecture once in YAML, then read it as a technical map, a visual picture or a guided story.</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
          <td width="12" style="font-size:0;">&nbsp;</td>
        </tr>
        <tr>${mark(["bottom", "left"])}<td></td>${mark(["bottom", "right"])}</tr>
        <tr>
          <td></td>
          <td class="pad" style="padding:20px 4px 0;">
            <p class="muted" style="margin:0;font-family:${FONT};font-size:12px;line-height:18px;color:${L.muted};">${noticeHtml}</p>
          </td>
          <td></td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/** Text for an HTML text node: `'` and `"` stay as written there. */
const escText = (value) =>
  String(value).replace(
    /[&<>]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
  );
// The organization's name is read when a message is made: the start may
// override the pack's (DG-401 slice C1). Plain text, escaped where placed.
const account = () => `your ${currentOrganization().name} account`;
const signInNote = () =>
  `Atlas never asks for your password by email. Signing in always goes through Microsoft with ${escText(account())}.`;
/** What Atlas is, after "Atlas, " (`product.description`). */
const DESCRIPTION = wording(
  "product.description",
  "a workspace for architecture diagrams",
);

const strong = (text) =>
  `<strong class="ink" style="color:${L.ink};font-weight:600;">${esc(text)}</strong>`;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
const decodeEntity = (entity, name) =>
  name[0] === "#"
    ? String.fromCodePoint(
        name[1] === "x" || name[1] === "X"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10),
      )
    : (ENTITIES[name.toLowerCase()] ?? entity);
/**
 * DG-403 (contract E1): the plain-text form of a message this module
 * composed, for the mail port's `text` (a mail program without HTML shows
 * it; SMTP sends both forms). Same words and links as the HTML: the head,
 * comments (Outlook's conditional markup) and images are left out, a link
 * becomes "label: URL", every block ends a line.
 */
export function emailPlainText(html) {
  if (typeof html !== "string") throw new TypeError("Invalid message.");
  return (
    html
      .replace(/^[\s\S]*?<body[^>]*>/i, "")
      // The hidden preheader repeats the opening line for the inbox list.
      .replace(
        /<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;[^"]*">[^<]*<\/div>/,
        "",
      )
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(
        /<a\b[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
        (_, href, label) => {
          const words = label.replace(/<[^>]*>/g, "").trim();
          return words && words !== href ? `${words}: ${href}` : href;
        },
      )
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|h1|h2|h3|div|tr|li|table)>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity)
      .split("\n")
      .map((row) => row.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n\n")
  );
}

/**
 * One message: `{subject, html, attachments}` for directory.mjs `sendMail`.
 * The subject is one line: a CR or LF in it (never in Atlas's own text)
 * becomes a space, so no value can add a mail header.
 */
const message = (subject, parts) => {
  const oneLine = String(subject).replace(/[\r\n]+/g, " ");
  return {
    subject: oneLine,
    html: layout({ subject: oneLine, ...parts }),
    attachments: EMAIL_ATTACHMENTS,
  };
};

export const INVITE_EMAIL_SUBJECT = "You're invited to Atlas";

/**
 * The invitation (DG-130): `inviterName` is the administrator's display
 * name, `origin` the configured public origin.
 */
export function inviteEmail({ inviterName, origin }) {
  const inviter = line(inviterName, 256, "inviter name"),
    url = home(origin);
  return message(INVITE_EMAIL_SUBJECT, {
    preheader: `${inviter} invited you. Sign in with ${account()}; there is nothing to install.`,
    eyebrow: "Invitation",
    headline: INVITE_EMAIL_SUBJECT,
    bodyHtml: `${strong(inviter)} invited you to Atlas, ${escText(DESCRIPTION)}. Sign in with ${escText(account())}: there is no new password and nothing to install.`,
    action: `Sign in with ${account()}`,
    url,
    noticeHtml: `You are receiving this because ${esc(inviter)} invited you to Atlas. ${signInNote()}`,
  });
}

/**
 * DG-398: a link that carries a secret (an invitation or reset token) must
 * stay on the configured public origin; anything else is refused.
 */
function linkOn(origin, link) {
  home(origin);
  if (typeof link !== "string" || link.length > 2048)
    throw new TypeError("Invalid link.");
  const url = new URL(link);
  if (url.origin !== origin || url.username || url.password)
    throw new TypeError("Invalid link.");
  return url.href;
}

// DG-398: the password account's messages are not tied to Microsoft.
const PASSWORD_NOTE =
  "Atlas never asks for your password by email. Only open this link on the Atlas address you know.";

export const ACCOUNT_INVITE_EMAIL_SUBJECT = "You're invited to Atlas";

/**
 * DG-398 (contract E mail criterion 3): the invitation on a team sign-in
 * deployment. `link` (on `origin`) carries the invitation's secret token;
 * opening it lets the person choose a password. The token is never logged.
 */
export function accountInviteEmail({ inviterName, origin, link }) {
  const inviter = line(inviterName, 256, "inviter name"),
    url = linkOn(origin, link);
  return message(ACCOUNT_INVITE_EMAIL_SUBJECT, {
    preheader: `${inviter} invited you. Open the link to choose your password; there is nothing to install.`,
    eyebrow: "Invitation",
    headline: ACCOUNT_INVITE_EMAIL_SUBJECT,
    bodyHtml: `${strong(inviter)} invited you to Atlas, ${escText(DESCRIPTION)}. Open the invitation to choose your password: there is nothing to install. The link works once.`,
    action: "Accept the invitation",
    url,
    noticeHtml: `You are receiving this because ${esc(inviter)} invited you to Atlas. If you did not expect it, ignore this email. ${escText(PASSWORD_NOTE)}`,
  });
}

export const PASSWORD_RESET_EMAIL_SUBJECT = "Reset your Atlas password";

/**
 * DG-398 (owner decision 2026-11-30): the self-service password reset, from
 * the system sender. `link` (on `origin`) works once, for 30 minutes; the
 * reset signs the person out of Atlas in every browser (owner decision
 * 2026-11-30). It promises nothing about personal API keys.
 */
export function passwordResetEmail({ origin, link }) {
  const url = linkOn(origin, link);
  return message(PASSWORD_RESET_EMAIL_SUBJECT, {
    preheader:
      "Someone asked to reset your Atlas password. The link works once, for 30 minutes.",
    eyebrow: "Password",
    headline: PASSWORD_RESET_EMAIL_SUBJECT,
    bodyHtml: `Someone asked to reset the password of your Atlas account. Open the link to choose a new one; it works once, for 30 minutes, and signs you out of Atlas in every browser.`,
    action: "Choose a new password",
    url,
    noticeHtml: `If you did not ask for this, ignore this email: your password stays as it is. ${escText(PASSWORD_NOTE)}`,
  });
}

export const VERIFY_ADDRESS_EMAIL_SUBJECT =
  "Confirm your email address for Atlas";

/**
 * DG-398 (owner decision 2026-11-30): the address confirmation the engine
 * may ask for. Accepting an invitation already confirms the address, so no
 * Atlas flow sends this today; it exists so the engine's message goes
 * through the mail port and this design if it ever does.
 */
export function verifyAddressEmail({ origin, link }) {
  const url = linkOn(origin, link);
  return message(VERIFY_ADDRESS_EMAIL_SUBJECT, {
    preheader: "Confirm this address for your Atlas account.",
    eyebrow: "Email address",
    headline: VERIFY_ADDRESS_EMAIL_SUBJECT,
    bodyHtml: `Confirm that this address belongs to your Atlas account. The link works once.`,
    action: "Confirm the address",
    url,
    noticeHtml: `If you did not ask for this, ignore this email. ${escText(PASSWORD_NOTE)}`,
  });
}

/** Folder roles by their names in the sharing dialog (ROLE_LABELS). */
const ROLES = Object.freeze({
  reader: {
    label: "Reader",
    sentence: "As a Reader you can view its published diagrams.",
  },
  contributor: {
    label: "Contributor",
    sentence:
      "As a Contributor you can view its published diagrams and also create and edit drafts.",
  },
  "folder-owner": {
    label: "Co-owner",
    sentence:
      "As a Co-owner you can also create and edit drafts, manage sharing and approve publication.",
  },
});
/** Where the recipient finds the folder in Atlas's sidebar (areas.ts). */
const PLACES = Object.freeze({ shared: "Shared with me", public: "Public" });
// directory.mjs `sendMail` takes subjects of at most 255 code points.
const SUBJECT_MAX = 255;

/**
 * The sharing email (DG-133): `sharerName` is the display name of the person
 * who shared, `folderName` the folder's name, `role` the recipient's folder
 * role (`reader`, `contributor`, `folder-owner`), `place` where the folder
 * appears for them (`shared`: Shared with me; `public`: the Public area).
 */
export function shareEmail({ sharerName, folderName, role, place, origin }) {
  const sharer = line(sharerName, 256, "sharer name"),
    folder = line(shortName(folderName, 256), 256, "folder name"),
    url = home(origin);
  if (!Object.hasOwn(ROLES, role)) throw new TypeError("Invalid role.");
  if (!Object.hasOwn(PLACES, place)) throw new TypeError("Invalid place.");
  const { label, sentence } = ROLES[role],
    named = `${sharer} shared “${folder}” with you`,
    subject =
      [...named].length <= SUBJECT_MAX
        ? named
        : "A folder was shared with you in Atlas";
  return message(subject, {
    preheader: `You now have ${label} access to this folder in Atlas and everything in it.`,
    eyebrow: "Shared folder",
    headline: folder,
    bodyHtml: `${strong(sharer)} shared this Atlas folder with you, with everything in it. ${esc(sentence)} You will find it under ${strong(PLACES[place])}.`,
    action: "Open Atlas",
    url,
    noticeHtml: `You are receiving this because ${esc(sharer)} shared a folder with you in Atlas. ${signInNote()}`,
  });
}
/** DG-301: what a single shared asset is, in the sharing email. */
const ASSET_NOUNS = Object.freeze({
  diagram: "diagram",
  component: "component",
  document: "document",
  item: "item",
});
/** DG-301: the asset roles (ASSET_ROLES in policy.mjs), in the email. */
const ASSET_ROLES = Object.freeze({
  reader: {
    label: "Reader",
    sentence: "As a Reader you can open it and comment.",
  },
  contributor: {
    label: "Contributor",
    sentence: "As a Contributor you can open it, comment and edit it.",
  },
  "co-owner": {
    label: "Co-owner",
    sentence:
      "As a Co-owner you can also rename it, restore earlier versions and share it with others.",
  },
});
/**
 * The sharing email for one asset (DG-301): as `shareEmail`, but it names
 * the asset (`assetName`, a `noun` of ASSET_NOUNS) instead of a folder and
 * says it alone was shared. `role` is the asset role (`reader`,
 * `contributor`, `co-owner`); the asset appears under Shared with me.
 */
export function assetShareEmail({ sharerName, assetName, noun, role, origin }) {
  const sharer = line(sharerName, 256, "sharer name"),
    asset = line(shortName(assetName, 256), 256, "asset name"),
    url = home(origin);
  if (!Object.hasOwn(ASSET_ROLES, role)) throw new TypeError("Invalid role.");
  if (!Object.hasOwn(ASSET_NOUNS, noun)) throw new TypeError("Invalid kind.");
  const { label, sentence } = ASSET_ROLES[role],
    what = ASSET_NOUNS[noun],
    named = `${sharer} shared the ${what} “${asset}” with you`,
    subject =
      [...named].length <= SUBJECT_MAX
        ? named
        : `${/^[aeiou]/.test(what) ? "An" : "A"} ${what} was shared with you in Atlas`;
  return message(subject, {
    preheader: `You now have ${label} access to this ${what} in Atlas.`,
    eyebrow: `Shared ${what}`,
    headline: asset,
    bodyHtml: `${strong(sharer)} shared this Atlas ${esc(what)} with you; nothing else in its folder. ${esc(sentence)} You will find it under ${strong(PLACES.shared)}.`,
    action: "Open Atlas",
    url,
    noticeHtml: `You are receiving this because ${esc(sharer)} shared ${/^[aeiou]/.test(what) ? "an" : "a"} ${esc(what)} with you in Atlas. ${signInNote()}`,
  });
}

/**
 * DG-150: why a change email arrives and how to stop it, the same in both.
 * It is not tied to a sign-in provider: these come from the system sender.
 */
const CHANGE_EMAIL_NOTE =
  "You are receiving this because you chose email about changes to parts your documents use. To stop it, choose Never under Settings, Personal, Notifications in Atlas. Atlas never asks for your password by email.";
const count = (value, what) => {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new TypeError(`Invalid ${what}.`);
  return value;
};
const documentsWord = (n) =>
  n === 1 ? "one of your documents" : `${n} of your documents`;

export const PART_UPDATED_EMAIL_SUBJECT =
  "A part your documents use has a new version";
export const PART_WITHDRAWN_EMAIL_SUBJECT =
  "A part your documents use was withdrawn";

/**
 * DG-150 (lead decision 2026-12-19): one part change, for a person who chose
 * email for each change. `event` is `part-republished` (a new version was
 * approved) or `part-withdrawn` (it went to the trash); `documents` how many
 * of the recipient's documents use the part (at least 1). Counts and a link
 * to Atlas only: no part, document or person name, so the email shows
 * nothing the recipient could not read when it arrives.
 */
export function partChangeEmail({ event, documents, origin }) {
  const n = count(documents, "document count"),
    url = home(origin);
  const updated = event === "part-republished";
  if (!updated && event !== "part-withdrawn")
    throw new TypeError("Invalid event.");
  const subject = updated
    ? PART_UPDATED_EMAIL_SUBJECT
    : PART_WITHDRAWN_EMAIL_SUBJECT;
  const what = updated
    ? `A part used in ${documentsWord(n)} has a new version.`
    : `A part used in ${documentsWord(n)} was withdrawn: it went to the trash.`;
  return message(subject, {
    preheader: what,
    eyebrow: "Part change",
    headline: subject,
    bodyHtml: `${esc(what)} Your inbox in Atlas says which part and which documents, and what to check.`,
    action: "Open Atlas",
    url,
    noticeHtml: esc(CHANGE_EMAIL_NOTE),
  });
}

export const PART_CHANGE_DIGEST_SUBJECT = "Changes to parts your documents use";

/**
 * DG-150: the daily summary, for a person who chose one email a day:
 * `parts` parts changed since the last summary (new versions and
 * withdrawals), used in `documents` of the recipient's documents. Counts
 * and a link only, as `partChangeEmail`.
 */
export function partChangeDigestEmail({ parts, documents, origin }) {
  const p = count(parts, "part count"),
    n = count(documents, "document count"),
    url = home(origin);
  const what = `${p === 1 ? "One part" : `${p} parts`} used in ${documentsWord(n)} changed since your last summary.`;
  return message(PART_CHANGE_DIGEST_SUBJECT, {
    preheader: what,
    eyebrow: "Daily summary",
    headline: PART_CHANGE_DIGEST_SUBJECT,
    bodyHtml: `${esc(what)} Your inbox in Atlas says which parts and which documents, and what to check.`,
    action: "Open Atlas",
    url,
    noticeHtml: esc(CHANGE_EMAIL_NOTE),
  });
}

/** DG-309: the most fixed items one fix notice lists by title. */
export const FIX_NOTICE_TITLES = 30;
const RELEASE_VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;
/** A feedback title on one line: control characters become spaces. */
const flat = (value) =>
  [...String(value)]
    .map((ch) =>
      ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127 ? " " : ch,
    )
    .join("")
    .trim();

/**
 * The fix notice (DG-309): an administrator (`senderName`) tells a person
 * which of their feedback items release `version` fixed (`titles`, their
 * own submissions' titles, at least one). At most FIX_NOTICE_TITLES titles
 * are listed, the rest counted. The button opens that release's notes in
 * Atlas at the configured public origin.
 */
export function fixNoticeEmail({ senderName, version, titles, origin }) {
  const sender = line(senderName, 256, "sender name");
  if (typeof version !== "string" || !RELEASE_VERSION.test(version))
    throw new TypeError("Invalid version.");
  if (!Array.isArray(titles) || !titles.length)
    throw new TypeError("Invalid titles.");
  const shown = titles
    .slice(0, FIX_NOTICE_TITLES)
    .map((title) => shortName(flat(title), 200) || "Untitled feedback");
  const more = titles.length - shown.length;
  const url = `${home(origin)}#settings&release=${encodeURIComponent(version)}`;
  const subject = `Fixed in Atlas ${version}: your feedback`;
  const one = titles.length === 1;
  const list = [
    ...shown.map((title) => `&#8226;&nbsp;${strong(title)}`),
    ...(more > 0 ? [`and ${more} more`] : []),
  ].join("<br>");
  return message(subject, {
    preheader: `${one ? "Something you reported is" : `${titles.length} things you reported are`} fixed in Atlas ${version}.`,
    eyebrow: "Fixed from your feedback",
    headline: `Fixed in ${version}`,
    bodyHtml: `Thank you for your feedback. ${one ? "This is" : "These are"} fixed in Atlas ${esc(version)}:<br><br>${list}`,
    action: "See what's new",
    url,
    noticeHtml: `You are receiving this because you sent this feedback in Atlas and ${esc(sender)} let you know it is fixed. ${signInNote()}`,
  });
}

/** DG-312: the longest announcement subject, in code points. */
export const ANNOUNCEMENT_SUBJECT_MAX = 255;
/** DG-312: how a release change's type reads in the email (the About tab's words). */
const CHANGE_TYPES = Object.freeze({
  new: "New",
  improved: "Improved",
  fixed: "Fixed",
});
const gap = (index) => (index === 0 ? "0" : "16px");
const TEXT_STYLE = `font-family:${FONT};font-size:16px;line-height:24px;color:${L.ink};`;
/** The announcement text's elements, styled for the card. */
const TEXT_STYLES = Object.freeze({
  p: (index) => ` class="ink" style="margin:${gap(index)} 0 0;${TEXT_STYLE}"`,
  ul: (index) =>
    ` class="ink" style="margin:${gap(index)} 0 0;padding:0 0 0 24px;${TEXT_STYLE}"`,
  ol: (index) =>
    ` class="ink" style="margin:${gap(index)} 0 0;padding:0 0 0 24px;${TEXT_STYLE}"`,
  li: ` style="margin:4px 0 0;"`,
  a: ` class="link" target="_blank" style="color:${L.green};text-decoration:underline;"`,
});

/**
 * The release-notes part of an announcement: `release` is
 * `{version, date, paragraphs, changes:[{type, text}]}` (the About tab's
 * note, its paragraphs as the release notes document writes them).
 * `detail` "full" shows everything, "brief" the first paragraph and at most
 * 20 changes, each shortened, "titles" only the first paragraph; the
 * button opens the whole note in Atlas.
 */
function releaseSection(release, detail) {
  const text = (value) => esc(flat(value));
  const paragraphs = (
    detail === "full" ? release.paragraphs : release.paragraphs.slice(0, 1)
  )
    .map(
      (paragraph) =>
        `<p class="ink" style="margin:12px 0 0;${TEXT_STYLE}">${text(paragraph)}</p>`,
    )
    .join("");
  const shown =
    detail === "titles"
      ? []
      : detail === "brief"
        ? release.changes.slice(0, 20)
        : release.changes;
  const changes = shown
    .map(
      (change) =>
        `<li style="margin:4px 0 0;">${strong(CHANGE_TYPES[change.type] ?? "Changed")} ${text(detail === "brief" ? shortName(flat(change.text), 140) : change.text)}</li>`,
    )
    .join("");
  const rest = release.changes.length - shown.length;
  const more =
    rest > 0
      ? `<p class="muted" style="margin:12px 0 0;font-family:${FONT};font-size:14px;line-height:20px;color:${L.muted};">${shown.length ? `${rest} more` : rest} ${rest === 1 ? "change is" : "changes are"} listed in Atlas.</p>`
      : "";
  return `
                  <div class="divider" style="margin:32px 0 0;height:1px;background-color:${L.ruleStrong};font-size:0;line-height:0;">&nbsp;</div>
                  <h2 class="ink" style="margin:24px 0 0;font-family:${FONT};font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.4px;color:${L.ink};">What's new in ${esc(release.version)}</h2>${
                    release.date
                      ? `
                  <div class="muted" style="margin:4px 0 0;font-family:${FONT};font-size:14px;line-height:20px;color:${L.muted};">${esc(release.date)}</div>`
                      : ""
                  }
                  ${paragraphs}${changes ? `<ul class="ink" style="margin:12px 0 0;padding:0 0 0 24px;${TEXT_STYLE}">${changes}</ul>` : ""}${more}`;
}

/** A release for the announcement, checked: `{version, date, paragraphs, changes}`. */
function checkedRelease(release) {
  if (release === null || release === undefined) return null;
  if (
    typeof release !== "object" ||
    typeof release.version !== "string" ||
    !RELEASE_VERSION.test(release.version) ||
    (release.date !== undefined &&
      release.date !== null &&
      typeof release.date !== "string") ||
    !Array.isArray(release.paragraphs) ||
    release.paragraphs.some((p) => typeof p !== "string") ||
    !Array.isArray(release.changes) ||
    release.changes.some(
      (change) =>
        !change ||
        typeof change.text !== "string" ||
        typeof change.type !== "string",
    )
  )
    throw new TypeError("Invalid release.");
  return release;
}

/**
 * DG-312: the announcement an administrator (`senderName`) sends to every
 * Atlas user: `subject` (one line, at most ANNOUNCEMENT_SUBJECT_MAX code
 * points) is the headline, `text` (announcement-text.mjs) the body, and
 * `release` (or null) the notes of one release under "What's new in
 * <version>", with "See what's new" opening them in Atlas instead of "Open
 * Atlas". `test: true` prefixes the subject with "[Test] " (shortened
 * with "…" to ANNOUNCEMENT_SUBJECT_MAX). When the whole
 * notes would make the message larger than Microsoft Graph's body limit
 * (MAIL_HTML_MAX) they are shortened ("brief", then "titles"); when even
 * that is too large it throws a RangeError. `releaseDetail` in the result
 * tells which was used.
 */
export function announcementEmail({
  senderName,
  subject,
  text,
  release = null,
  origin,
  test = false,
}) {
  const sender = line(senderName, 256, "sender name");
  const headline = line(subject, ANNOUNCEMENT_SUBJECT_MAX, "subject");
  const notes = checkedRelease(release);
  if (typeof text !== "string" || !text.isWellFormed())
    throw new TypeError("Invalid text.");
  const body = renderAnnouncementText(text, TEXT_STYLES);
  if (!body) throw new TypeError("Invalid text.");
  const url = notes
    ? `${home(origin)}#settings&release=${encodeURIComponent(notes.version)}`
    : home(origin);
  // A test of a 255-point subject is shortened to fit the mail limit.
  const mailSubject = test
    ? shortName(`[Test] ${headline}`, ANNOUNCEMENT_SUBJECT_MAX)
    : headline;
  const preheader = shortName(announcementPlainText(text), 140);
  const build = (detail) => ({
    subject: mailSubject,
    html: layout({
      subject: mailSubject,
      preheader,
      eyebrow: "Announcement",
      headline,
      contentHtml: `<div style="margin:16px 0 0;">${body}</div>${notes ? releaseSection(notes, detail) : ""}`,
      action: notes ? "See what's new" : "Open Atlas",
      url,
      noticeHtml: `You are receiving this because you use Atlas. ${esc(sender)} sent this announcement. ${signInNote()}`,
    }),
    attachments: EMAIL_ATTACHMENTS,
    releaseDetail: notes ? detail : null,
  });
  for (const detail of notes ? ["full", "brief", "titles"] : ["full"]) {
    const email = build(detail);
    if (email.html.length <= MAIL_HTML_MAX) return email;
  }
  throw new RangeError("Announcement too long.");
}
