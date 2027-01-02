// What a `git add` or `git commit` command would really stage, so guard-secrets judges files and
// not words. Until 2027-01-02 the guard searched the whole command text: a commit of seven safe
// files was refused because the same command also named a helper script under .local/, and the
// finished batches behind it waited 13 hours. A command this file cannot read with certainty
// (an unknown variable in the file list, xargs, a nested shell, an open quote) still falls back
// to the whole text, so the check is never weaker there.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SECRET = new RegExp(
  [
    String.raw`(^|[\s'"/=:])\.env(\.[\w.-]+)?(?![\w.-])`, // .env, .env.local, .env.production
    String.raw`\.(pem|key|p12|pfx|keystore|jks)(?![\w.-])`, // keys and certificates
    String.raw`\bid_(rsa|ed25519|ecdsa)\b`, // SSH keys
    String.raw`(^|[\s'"/=:])\.managed(\/|$|[\s'"])`, // private compiled managed engine
    String.raw`(^|[\s'"/=:])\.local(\/|$|[\s'"])`, // local evidence, may hold real diagrams
    String.raw`workspace\/_trash(\/|$|[\s'"])`, // recoverable deletions of real user diagrams
    String.raw`\bsettings\.local\.json\b`, // personal Claude Code overrides
  ].join("|"),
  "i",
);

const isSecret = (text) =>
  SECRET.test(text.replace(/\.env\.example(?![\w.-])/gi, "")); // templates are safe

/** Returned when the file list could not be read and the command text names a secret. */
export const WHOLE_COMMAND = "the command text";

const STAGES = /\bgit\b[^\n;|&]*?\b(add|commit|stage)\b/;
// A command these run is not visible here as a plain git command.
const INDIRECT = /^(xargs|parallel|find|bash|sh|zsh|eval)$/;
const SHELL_HEREDOC = /(^|[\s;|&(/])(bash|sh|zsh)(?=[\s<])[^\n;|&]*<</;
const SUBSTITUTED = new RegExp("(\\$\\(|`)[^]*" + STAGES.source);

/** Another program (sudo, env, nice, a substitution) that runs `git add` or `git commit`. */
function runsGitIndirectly(program, words) {
  if (INDIRECT.test(program) && STAGES.test(words.join(" "))) return true;
  if (words.some((word) => SUBSTITUTED.test(word))) return true;
  if (program === "git") return false;
  const at = words.findIndex((word) => /(^|[/`])git$/.test(word));
  return (
    at >= 0 && words.slice(at).some((word) => /^(add|stage|commit)$/.test(word))
  );
}
const SHELL_WORD =
  /^(then|do|else|elif|if|while|until|time|command|builtin|\{|!)$/;
const ASSIGNMENT = /^(\w+)=([\s\S]*)$/;
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree"]);
const COMMIT_VALUE_OPTIONS = new Set([
  "--message",
  "--file",
  "--author",
  "--date",
  "--template",
  "--trailer",
  "--fixup",
  "--squash",
  "--reuse-message",
  "--reedit-message",
  "--cleanup",
]);

/** A heredoc body is data, not commands. */
const withoutHeredocs = (command) =>
  command.replace(
    /<<-?\s*(["']?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)?[ \t]*\2[ \t]*(?=\n|\)|$)/g,
    "$3",
  );

/** Shell text as segments of words; null when a quote never closes. */
function segmentsOf(text) {
  const segments = [];
  let words = [];
  let word = null;
  let quote = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"') word += text[++i] ?? "";
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "\\") {
      if (text[++i] !== "\n") word = (word ?? "") + (text[i] ?? "");
    } else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (";|&\n()".includes(c)) endSegment();
    else if (/\s/.test(c)) endWord();
    else word = (word ?? "") + c;
  }
  endSegment();
  return quote ? null : segments;
}

/** The files named after `git add` or `git commit`; null when the list is not in the command. */
function namedFiles(sub, args) {
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") return files.concat(args.slice(i + 1));
    if (arg.startsWith("--pathspec-from-file")) return null;
    if (sub === "commit") {
      // --message "text", -am "text", -F file, -C commit: the value is no file to stage.
      if (COMMIT_VALUE_OPTIONS.has(arg) || /^-[a-zA-Z]*[mFCct]$/.test(arg)) {
        i++;
        continue;
      }
    }
    if (arg.startsWith("-")) continue;
    if (/^\d*[<>]/.test(arg)) {
      if (/^\d*[<>]+$/.test(arg)) i++;
      continue;
    }
    files.push(arg);
  }
  return files;
}

/** Names from a read-only Git listing; null when Git could not answer. */
function gitNames(cwd, args) {
  if (!fs.existsSync(cwd)) return []; // the command itself fails there
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      maxBuffer: 1 << 26,
    })
      .split("\0")
      .filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * The file (or WHOLE_COMMAND, when the file list cannot be read) for which staging must be
 * refused, or null.
 * @param {string} command the Bash command
 * @param {string} cwd where it runs
 */
export function stagedSecret(command, cwd) {
  if (!STAGES.test(command.replace(/\\\n/g, " "))) return null;
  const wholeText = () => (isSecret(command) ? WHOLE_COMMAND : null);
  const segments = SHELL_HEREDOC.test(command)
    ? null
    : segmentsOf(withoutHeredocs(command));
  if (!segments) return wholeText();

  const values = new Map(); // name -> every value it got, or null when one is unknown
  const expand = (word) => {
    let known = [word.replace(/^~(?=\/|$)/, os.homedir())];
    for (const [whole, a, b] of word.matchAll(/\$(?:\{(\w+)\}|(\w+))/g)) {
      const options = values.get(a ?? b);
      if (!options) return null;
      known = known.flatMap((text) =>
        options.map((value) => text.replace(whole, () => value)),
      );
    }
    return known.some((text) => /[$`]/.test(text)) ? null : known;
  };

  let dir = cwd;
  for (const all of segments) {
    let words = all;
    while (words.length && SHELL_WORD.test(words[0])) words = words.slice(1);
    if (/^(export|local|readonly|declare)$/.test(words[0] ?? ""))
      words = words.slice(1);
    while (words.length && ASSIGNMENT.test(words[0])) {
      const [, name, value] = words[0].match(ASSIGNMENT);
      const expanded = expand(value);
      if (!expanded) values.set(name, null);
      else if (values.get(name) !== null)
        values.set(name, [...(values.get(name) ?? []), ...expanded]);
      words = words.slice(1);
    }
    if (!words.length) continue;
    const program = path.basename(words[0]);
    if (program === "cd" || program === "pushd") {
      const to = expand(words[1] ?? "~")?.at(-1);
      dir = to && dir ? path.resolve(dir, to) : null;
      continue;
    }
    if (runsGitIndirectly(program, words)) {
      const found = wholeText();
      if (found) return found;
      continue;
    }
    if (program !== "git") continue;

    let at = 1;
    let gitDir = dir;
    for (; at < words.length && words[at].startsWith("-"); at++) {
      if (!GIT_VALUE_OPTIONS.has(words[at])) continue;
      const option = words[at];
      const value = expand(words[++at] ?? "")?.at(-1);
      if (option !== "-C") continue;
      const resolvable = value && (gitDir || path.isAbsolute(value));
      gitDir = resolvable ? path.resolve(gitDir ?? "/", value) : null;
    }
    const sub = words[at];
    if (!/^(add|stage|commit)$/.test(sub ?? "")) continue;

    const args = words.slice(at + 1);
    const named = namedFiles(sub, args);
    const files = named?.map(expand);
    if (!files || files.includes(null)) {
      const found = wholeText();
      if (found) return found;
    }
    for (const file of (files ?? []).filter(Boolean).flat())
      if (isSecret(file) || (gitDir && isSecret(path.resolve(gitDir, file))))
        return file;
    // What Git itself says would be saved: the index, or what the named paths pick up.
    const has = (pattern) => args.some((arg) => pattern.test(arg));
    const listing =
      sub === "commit"
        ? [
            "diff",
            has(/^(--all|-[a-zA-Z]*a[a-zA-Z]*)$/) ? "HEAD" : "--cached",
            "--name-only",
            "--diff-filter=ACMR",
          ]
        : [
            "ls-files",
            "--others",
            // --force also picks up what .gitignore holds back.
            ...(has(/^(--force|-[a-zA-Z]*f[a-zA-Z]*)$/)
              ? []
              : ["--exclude-standard"]),
          ];
    const paths = sub === "commit" ? [] : (files ?? []).filter(Boolean).flat();
    const names =
      gitDir && gitNames(gitDir, [...listing, "-z", "--", ...paths]);
    const found = names ? names.find(isSecret) : wholeText();
    if (found) return found;
  }
  return null;
}
